/** "Humans lack this enzyme": only a curator's review makes it a Human-GEM issue. */
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { closeDb, query } from "@/lib/db";
import { dismissGap, getReactionQuality, restoreGap } from "@/lib/quality";
import { getUpstreamStatus, upstreamDraft } from "@/lib/upstream";
import { cleanup, freeOrphanReaction, makeUser } from "./helpers";

// Human-GEM 2.2.0 dropped the last reactions this check caught, so the finding here is made up.
const DETAIL = "Test seed: CMAHP is a pseudogene in humans.";
let reactionId = "";

const draft = async () =>
  upstreamDraft(
    { id: reactionId, name: "test reaction", reversible: false, participants: [], gene_rule: null },
    await getReactionQuality(reactionId),
    await getUpstreamStatus(reactionId),
    `https://example.org/reactions/${reactionId}`,
  );

before(async () => {
  reactionId = await freeOrphanReaction();
  await query(`INSERT INTO human_absence (reaction_id, kind, symbol, detail) VALUES ($1, 'pseudogene', 'CMAHP', $2)`, [
    reactionId,
    DETAIL,
  ]);
});

after(async () => {
  await query(`DELETE FROM human_absence WHERE detail = $1`, [DETAIL]);
  await cleanup();
  await closeDb();
});

test("a reaction humans can't run offers a Human-GEM issue only after a curator reviews it", async () => {
  assert.equal((await getReactionQuality(reactionId)).absence?.detail, DETAIL);
  const unreviewed = await draft();
  assert.equal(unreviewed.issue, null);
  assert.match(unreviewed.waiting.join(), /needs a curator to review it/);

  const close = { gapType: "orphan_reaction", reactionId, reason: "not_in_humans", note: "Checked: humans only have the pseudogene." } as const;
  await assert.rejects(dismissGap(await makeUser("member"), close), /Only curators/);
  const curator = await makeUser("curator", "Cora");
  await dismissGap(curator, close);

  const reviewed = await draft();
  const url = new URL(reviewed.issue!);
  assert.equal(url.origin + url.pathname, "https://github.com/SysBioChalmers/Human-GEM/issues/new");
  assert.ok(url.searchParams.get("title")!.includes(reactionId));
  const body = url.searchParams.get("body")!;
  assert.ok(body.includes("### Proposed change"));
  assert.ok(body.includes(`Reviewed on Pathways** by curator ${curator.name}`));
  assert.deepEqual(reviewed.waiting, []);

  // Reopening the gap takes the draft away again.
  const [dismissal] = (await getReactionQuality(reactionId)).dismissals;
  await restoreGap(curator, dismissal.id);
  assert.equal((await draft()).issue, null);
});
