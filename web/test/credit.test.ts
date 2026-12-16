/** Credit: points come only from outcomes, and follow reverts and bans. */
import assert from "node:assert/strict";
import { after, describe, test } from "node:test";
import { breakdown, creditEvents, leaderboard, milestones, periodStart } from "@/lib/credit";
import { castVote, createSubmission, curatorDecide, flagSubmission, resolveFlag, revertSubmission, setRole } from "@/lib/curation";
import { closeDb, queryOne } from "@/lib/db";
import { CREDIT_ACTIVITIES, pointsForGap, TRUSTED_AFTER } from "@/lib/domain";
import { anyGene, cleanup, freeOrphanReaction, giveAcceptedHistory, makeUser } from "./helpers";

after(async () => {
  await cleanup();
  await closeDb();
});

const total = async (userId: string) => (await creditEvents({ userId })).reduce((s, e) => s + e.points, 0);
const rank = async (userId: string) => (await leaderboard({ limit: 10000 })).find((r) => r.id === userId);

async function enzymeSubmission(author: Awaited<ReturnType<typeof makeUser>>) {
  return createSubmission(author, {
    gapType: "orphan_reaction",
    reactionId: await freeOrphanReaction(),
    geneId: await anyGene(),
    citation: "PMID:23456789",
  });
}

describe("credit", () => {
  test("each kind of accepted gap is worth what the guide says", () => {
    assert.equal(pointsForGap("orphan_reaction"), CREDIT_ACTIVITIES.enzyme_assigned.points);
    assert.equal(pointsForGap("unmapped_reaction"), CREDIT_ACTIVITIES.chemistry_mapped.points);
    assert.equal(pointsForGap("dead_end_metabolite"), CREDIT_ACTIVITIES.dead_end_explained.points);
    assert.equal(pointsForGap("unsupported_reaction"), CREDIT_ACTIVITIES.citation_added.points);
  });

  test("submitting and voting earn nothing until there is an outcome", async () => {
    const author = await makeUser();
    const voter = await makeUser();
    const id = await enzymeSubmission(author);
    await castVote(voter, id, 1);
    assert.equal(await total(author.id), 0);
    assert.equal(await total(voter.id), 0);
    assert.equal(await rank(author.id), undefined);
  });

  test("acceptance pays the author, and confirmed reviewers", async () => {
    const author = await makeUser();
    const [a, b, c] = [await makeUser(), await makeUser(), await makeUser()];
    const id = await enzymeSubmission(author);
    await castVote(a, id, 1);
    await castVote(b, id, 1);
    await castVote(c, id, 1);
    assert.equal(await total(author.id), CREDIT_ACTIVITIES.enzyme_assigned.points);
    for (const v of [a, b, c]) assert.equal(await total(v.id), CREDIT_ACTIVITIES.review_confirmed.points);
    const row = await rank(author.id);
    assert.equal(row?.points, CREDIT_ACTIVITIES.enzyme_assigned.points);
    assert.equal(row?.accepted, 1);
    assert.deepEqual(breakdown(await creditEvents({ userId: author.id })), [
      { activity: "enzyme_assigned", count: 1, points: CREDIT_ACTIVITIES.enzyme_assigned.points },
    ]);
  });

  test("a vote against accepted work earns nothing; a vote against rejected work does", async () => {
    const curator = await makeUser("curator");
    const wrong = await makeUser();
    const right = await makeUser();
    const accepted = await enzymeSubmission(await makeUser());
    await castVote(wrong, accepted, -1);
    await curatorDecide(curator, accepted, "accepted");
    assert.equal(await total(wrong.id), 0);

    const rejected = await enzymeSubmission(await makeUser());
    await castVote(right, rejected, -1);
    await curatorDecide(curator, rejected, "rejected");
    assert.equal(await total(right.id), CREDIT_ACTIVITIES.review_confirmed.points);
  });

  test("a revert takes the points back, and credits those who voted against", async () => {
    const curator = await makeUser("curator");
    const author = await makeUser();
    const doubter = await makeUser();
    const id = await enzymeSubmission(author);
    await castVote(doubter, id, -1);
    await curatorDecide(curator, id, "accepted");
    assert.equal(await total(author.id), CREDIT_ACTIVITIES.enzyme_assigned.points);
    await revertSubmission(curator, id, "wrong gene");
    assert.equal(await total(author.id), 0);
    assert.equal(await total(doubter.id), CREDIT_ACTIVITIES.review_confirmed.points);
  });

  test("an upheld flag earns the flagger points; a dismissed one doesn't", async () => {
    const curator = await makeUser("curator");
    const upheld = await makeUser();
    const dismissed = await makeUser();
    const a = await enzymeSubmission(await makeUser());
    await curatorDecide(curator, a, "accepted");
    await flagSubmission(upheld, a, "Wrong organism in the paper");
    const fa = await queryOne(`SELECT id::int AS id FROM flag WHERE submission_id = $1`, [a]);
    await resolveFlag(curator, fa!.id, "upheld");
    assert.equal(await total(upheld.id), CREDIT_ACTIVITIES.flag_upheld.points);

    const b = await enzymeSubmission(await makeUser());
    await curatorDecide(curator, b, "accepted");
    await flagSubmission(dismissed, b, "I don't think this is right");
    const fb = await queryOne(`SELECT id::int AS id FROM flag WHERE submission_id = $1`, [b]);
    await resolveFlag(curator, fb!.id, "dismissed");
    assert.equal(await total(dismissed.id), 0);
  });

  test("banned accounts drop off the leaderboard but keep their record", async () => {
    const admin = await makeUser("admin");
    const author = await makeUser();
    await curatorDecide(await makeUser("curator"), await enzymeSubmission(author), "accepted");
    assert.ok(await rank(author.id));
    await setRole(admin, author.id, "banned");
    assert.equal(await rank(author.id), undefined);
    assert.equal(await total(author.id), CREDIT_ACTIVITIES.enzyme_assigned.points);
  });

  test("milestones follow accepted work", async () => {
    const user = await makeUser();
    let m = await milestones(user.id, await creditEvents({ userId: user.id }));
    assert.ok(m.every((x) => !x.earned));
    await giveAcceptedHistory(user, TRUSTED_AFTER);
    m = await milestones(user.id, await creditEvents({ userId: user.id }));
    const earned = new Set(m.filter((x) => x.earned).map((x) => x.id));
    assert.ok(earned.has("first"));
    assert.ok(earned.has("trusted"));
    assert.ok(!earned.has("enzyme-finder")); // the history is citations, not enzymes
    for (const x of m) assert.equal(x.earned, x.at !== null, `${x.id}: earned and date disagree`);
  });

  test("periods start where they say", () => {
    const now = new Date("2026-12-16T12:00:00Z");
    assert.equal(periodStart("all", now), null);
    assert.equal(periodStart("30d", now)?.slice(0, 10), "2026-11-16");
    assert.equal(periodStart("year", now), "2026-01-01T00:00:00.000Z");
  });
});
