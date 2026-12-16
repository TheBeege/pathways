/** Vote thresholds, vote weights and who may moderate. */
import assert from "node:assert/strict";
import { after, describe, test } from "node:test";
import {
  CurationError,
  castVote,
  createSubmission,
  curatorDecide,
  flagSubmission,
  resolveFlag,
  revertSubmission,
  setRole,
  voteWeight,
} from "@/lib/curation";
import { closeDb, query, queryOne } from "@/lib/db";
import { ACCEPT_SCORE, REJECT_SCORE, TRUSTED_AFTER, VOTE_WEIGHT } from "@/lib/domain";
import { anyGene, cleanup, freeOrphanReaction, giveAcceptedHistory, makeUser, status } from "./helpers";

after(async () => {
  await cleanup();
  await closeDb();
});

async function enzymeSubmission(by?: Awaited<ReturnType<typeof makeUser>>): Promise<number> {
  const author = by ?? (await makeUser("member", "Author"));
  return createSubmission(author, {
    gapType: "orphan_reaction",
    reactionId: await freeOrphanReaction(),
    geneId: await anyGene(),
    citation: "PMID:12345678",
  });
}

describe("vote thresholds", () => {
  test("the thresholds are what the guide promises", () => {
    assert.equal(ACCEPT_SCORE, 3);
    assert.equal(REJECT_SCORE, -3);
    assert.deepEqual(VOTE_WEIGHT, { member: 1, trusted: 2, curator: 3 });
  });

  test("three member approvals accept; two do not", async () => {
    const id = await enzymeSubmission();
    assert.equal(await castVote(await makeUser(), id, 1), "open");
    assert.equal(await castVote(await makeUser(), id, 1), "open");
    assert.equal(await castVote(await makeUser(), id, 1), "accepted");
    assert.equal(await status(id), "accepted");
    // Accepting applied it: the reaction now has a community enzyme claim.
    const claim = await queryOne(`SELECT 1 FROM claim WHERE submission_id = $1 AND status = 'accepted'`, [id]);
    assert.ok(claim);
  });

  test("three member votes against reject", async () => {
    const id = await enzymeSubmission();
    await castVote(await makeUser(), id, -1);
    await castVote(await makeUser(), id, -1);
    assert.equal(await castVote(await makeUser(), id, -1), "rejected");
    assert.equal(await queryOne(`SELECT 1 FROM claim WHERE submission_id = $1`, [id]), null);
  });

  test("one curator approval is enough on its own", async () => {
    const id = await enzymeSubmission();
    assert.equal(await castVote(await makeUser("curator"), id, 1), "accepted");
  });

  test("a trusted member counts double", async () => {
    const trusted = await makeUser();
    await giveAcceptedHistory(trusted, TRUSTED_AFTER);
    assert.equal(await voteWeight(query, trusted), VOTE_WEIGHT.trusted);
    const almost = await makeUser();
    await giveAcceptedHistory(almost, TRUSTED_AFTER - 1);
    assert.equal(await voteWeight(query, almost), VOTE_WEIGHT.member);

    const id = await enzymeSubmission();
    assert.equal(await castVote(trusted, id, 1), "open"); // 2
    assert.equal(await castVote(await makeUser(), id, 1), "accepted"); // 3
  });

  test("opposing votes cancel out", async () => {
    const id = await enzymeSubmission();
    await castVote(await makeUser(), id, 1);
    await castVote(await makeUser(), id, 1);
    await castVote(await makeUser(), id, -1);
    assert.equal(await castVote(await makeUser(), id, 1), "open"); // 1 + 1 - 1 + 1 = 2
    assert.equal(await castVote(await makeUser(), id, 1), "accepted");
  });

  test("changing your vote replaces it instead of adding to it", async () => {
    const id = await enzymeSubmission();
    const voter = await makeUser();
    await castVote(voter, id, 1);
    await castVote(voter, id, 1);
    await castVote(voter, id, -1);
    const votes = await query(`SELECT value FROM vote WHERE submission_id = $1`, [id]);
    assert.deepEqual(votes.map((v) => v.value), [-1]);
    await castVote(await makeUser(), id, 1);
    assert.equal(await castVote(await makeUser(), id, 1), "open"); // -1 + 1 + 1 = 1
  });

  test("authors can't review their own submission", async () => {
    const author = await makeUser();
    const id = await enzymeSubmission(author);
    await assert.rejects(castVote(author, id, 1), CurationError);
  });

  test("votes on a closed submission change nothing", async () => {
    const id = await enzymeSubmission();
    await castVote(await makeUser("curator"), id, 1);
    assert.equal(await castVote(await makeUser(), id, -1), "accepted");
    assert.equal(await queryOne(`SELECT count(*)::int AS n FROM vote WHERE submission_id = $1`, [id]).then((r) => r!.n), 1);
  });
});

describe("banned accounts", () => {
  test("can't submit, vote or flag", async () => {
    const banned = await makeUser("banned");
    await assert.rejects(
      createSubmission(banned, { gapType: "orphan_reaction", reactionId: await freeOrphanReaction(), geneId: await anyGene() }),
      /can't contribute/,
    );
    const id = await enzymeSubmission();
    await assert.rejects(castVote(banned, id, 1), /can't contribute/);
    await assert.rejects(flagSubmission(banned, id, "This looks wrong to me"), /can't contribute/);
    assert.equal(await queryOne(`SELECT 1 FROM vote WHERE user_id = $1`, [banned.id]), null);
    assert.equal(await queryOne(`SELECT 1 FROM flag WHERE user_id = $1`, [banned.id]), null);
  });

  test("a ban by an admin takes effect, and a later sign-in can't lift it", async () => {
    const admin = await makeUser("admin");
    const member = await makeUser();
    await setRole(admin, member.id, "banned");
    const row = await queryOne(`SELECT role FROM app_user WHERE id = $1`, [member.id]);
    assert.equal(row!.role, "banned");
    // signIn's upsert keeps 'banned' even if a role is offered (e.g. demo curator).
    await query(
      `INSERT INTO app_user (id, name, role) VALUES ($1, $2, COALESCE($3, 'member'))
       ON CONFLICT (id) DO UPDATE SET name = excluded.name,
         role = CASE WHEN $3::text IS NOT NULL AND app_user.role <> 'banned' THEN $3 ELSE app_user.role END`,
      [member.id, member.name, "curator"],
    );
    assert.equal((await queryOne(`SELECT role FROM app_user WHERE id = $1`, [member.id]))!.role, "banned");
  });
});

describe("moderation is for curators", () => {
  for (const role of ["member", "banned"] as const) {
    test(`a ${role} can't accept, reject, revert or resolve flags`, async () => {
      const user = await makeUser(role);
      const open = await enzymeSubmission();
      await assert.rejects(curatorDecide(user, open, "accepted"), /Only curators/);
      await assert.rejects(curatorDecide(user, open, "rejected"), /Only curators/);
      assert.equal(await status(open), "open");

      const done = await enzymeSubmission();
      await curatorDecide(await makeUser("curator"), done, "accepted");
      await assert.rejects(revertSubmission(user, done), /Only curators/);
      assert.equal(await status(done), "accepted");

      await flagSubmission(await makeUser(), done, "The paper is about mouse liver");
      const flag = await queryOne<{ id: number }>(`SELECT id::int AS id FROM flag WHERE submission_id = $1`, [done]);
      await assert.rejects(resolveFlag(user, flag!.id, "upheld"), /Only curators/);
      assert.equal(await status(done), "accepted");
    });
  }

  test("trusted members still can't moderate", async () => {
    const trusted = await makeUser();
    await giveAcceptedHistory(trusted, TRUSTED_AFTER + 2);
    await assert.rejects(curatorDecide(trusted, await enzymeSubmission(), "accepted"), /Only curators/);
  });

  test("curators can, and a revert reopens the gap", async () => {
    const curator = await makeUser("curator");
    const id = await enzymeSubmission();
    await curatorDecide(curator, id, "accepted");
    const { reaction_id } = (await queryOne(`SELECT reaction_id FROM submission WHERE id = $1`, [id]))!;
    const gapOpen = async () =>
      !!(await queryOne(`SELECT 1 FROM gap WHERE gap_type = 'orphan_reaction' AND reaction_id = $1`, [reaction_id]));
    assert.equal(await gapOpen(), false);
    await revertSubmission(curator, id, "wrong isoform");
    assert.equal(await status(id), "reverted");
    assert.equal(await queryOne(`SELECT 1 FROM claim WHERE submission_id = $1`, [id]), null);
    const log = await query(`SELECT action FROM moderation_log WHERE submission_id = $1 ORDER BY id`, [id]);
    assert.deepEqual(log.map((l) => l.action), ["accept", "revert"]);
    assert.equal(await gapOpen(), true);
  });

  test("only admins change roles, and not their own", async () => {
    const target = await makeUser();
    for (const role of ["member", "curator", "banned"] as const) {
      await assert.rejects(setRole(await makeUser(role), target.id, "curator"), /Only admins/);
    }
    assert.equal((await queryOne(`SELECT role FROM app_user WHERE id = $1`, [target.id]))!.role, "member");
    const admin = await makeUser("admin");
    await assert.rejects(setRole(admin, admin.id, "member"), /your own role/);
  });
});
