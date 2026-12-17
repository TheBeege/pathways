/** The forecast game: odds, settlement from the curation record, and the rules against farming. */
import assert from "node:assert/strict";
import { after, before, describe, test } from "node:test";
import { castVote, createSubmission, curatorDecide, revertSubmission } from "@/lib/curation";
import { closeDb, query, queryOne } from "@/lib/db";
import {
  MAX_STAKE,
  STARTING_POINTS,
  chanceFor,
  forecastInfo,
  forecasters,
  forecastsFor,
  net,
  placeForecast,
  purseOf,
  winnings,
} from "@/lib/forecasts";
import { predictionsForReaction } from "@/lib/predictions";
import { anyGene, cleanup, freeOrphanReaction, makeUser } from "./helpers";

const SEED = "forecast test seed";
let reaction = "";
let gene = "";
let otherGene = "";
let symbol = "";

async function predict(rid: string, geneId: string, score: number): Promise<number> {
  const g = await queryOne<{ symbol: string | null }>(`SELECT symbol FROM gene WHERE id = $1`, [geneId]);
  const row = await queryOne<{ id: number }>(
    `INSERT INTO prediction (method, gap_type, reaction_id, suggests, value, gene_id, label, why, score)
     VALUES ('reaction_similarity', 'orphan_reaction', $1, 'enzyme', $2, $3, $4, $5, $6) RETURNING id::int AS id`,
    [rid, g?.symbol ?? geneId, geneId, `Enzyme ${g?.symbol ?? geneId}`, SEED, score],
  );
  return row!.id;
}

before(async () => {
  reaction = await freeOrphanReaction();
  gene = await anyGene();
  do otherGene = await anyGene();
  while (otherGene === gene);
  symbol = (await queryOne<{ symbol: string }>(`SELECT coalesce(symbol, id) AS symbol FROM gene WHERE id = $1`, [gene]))!.symbol;
  assert.ok(symbol);
});

after(async () => {
  await query(`DELETE FROM forecast WHERE user_id LIKE 'test:%'`);
  await query(`DELETE FROM prediction WHERE why = $1`, [SEED]);
  await cleanup();
  await closeDb();
});

describe("odds", () => {
  const bench = [
    { metric: "hit_rate", value: 0.69 },
    { metric: "top_hit_rate", value: 0.53 },
  ];
  test("the first guess gets the first-guess hit rate, the next two share the rest, the tail the floor", () => {
    assert.equal(chanceFor(1, bench), 0.53);
    assert.equal(chanceFor(2, bench), 0.08);
    assert.equal(chanceFor(3, bench), 0.08);
    assert.equal(chanceFor(7, bench), 0.05);
  });
  test("no benchmark still gives odds inside the bounds", () => {
    const c = chanceFor(1, []);
    assert.ok(c >= 0.05 && c <= 0.9);
    assert.equal(chanceFor(1, [{ metric: "top_hit_rate", value: 0.99 }]), 0.9);
  });
  test("fair odds: backing the likely side pays little, the unlikely side a lot", () => {
    assert.equal(winnings(10, "right", 0.5), 10);
    assert.equal(winnings(10, "right", 0.2), 40);
    assert.equal(winnings(10, "wrong", 0.2), 3);
    assert.equal(winnings(1, "wrong", 0.05), 1);
    assert.equal(net({ state: "wrong", side: "right", stake: 7, chance: 0.5 }), -7);
    assert.equal(net({ state: "open", side: "right", stake: 7, chance: 0.5 }), 0);
    assert.equal(net({ state: "void", side: "wrong", stake: 7, chance: 0.5 }), 0);
  });
  test("a purse holds back open stakes and adds settled results", () => {
    const p = purseOf([
      { state: "open", stake: 5, net: 0 },
      { state: "right", stake: 10, net: 30 },
      { state: "wrong", stake: 4, net: -4 },
    ]);
    assert.deepEqual(p, { available: STARTING_POINTS + 26 - 5, staked: 5, net: 26 });
  });
});

describe("playing", () => {
  test("a matching accepted contribution settles right; the curator can't have a stake", async () => {
    const pid = await predict(reaction, gene, 0.95);
    const player = await makeUser("member", "Player");
    const doubter = await makeUser("member", "Doubter");
    const curator = await makeUser("curator", "Curator");
    const filer = await makeUser("member", "Filer");

    await placeForecast(player, pid, "right", 10);
    await placeForecast(doubter, pid, "wrong", 5);
    const otherPid = await predict(reaction, otherGene, 0.5);
    await placeForecast(curator, otherPid, "wrong", 1);
    await assert.rejects(placeForecast(player, pid, "wrong", 1), /already made a forecast/);
    await assert.rejects(placeForecast(filer, pid, "right", MAX_STAKE + 1), /between 1 and/);

    const info = (await forecastInfo(await predictionsForReaction(reaction), player))[pid];
    assert.equal(info.right, 1);
    assert.equal(info.wrong, 1);
    assert.equal(info.mine?.side, "right");
    assert.equal(info.closed, null);

    const sub = await createSubmission(filer, { gapType: "orphan_reaction", reactionId: reaction, geneId: gene, note: SEED });
    // Filed: forecasting closes, and the players can't help decide it.
    await assert.rejects(placeForecast(filer, pid, "right", 1), /already filed this answer/);
    await assert.rejects(castVote(player, sub, 1), /forecast on this gap/);
    // Forecasting on the gap's other predictions closes too.
    await assert.rejects(placeForecast(filer, otherPid, "wrong", 1), /already filed or accepted/);
    // A curator who forecast another prediction on the same gap has a stake in it too.
    await assert.rejects(curatorDecide(curator, sub, "accepted"), /forecast on this gap/);
    const neutral = await makeUser("curator", "Neutral");
    await curatorDecide(neutral, sub, "accepted");

    const [mine] = await forecastsFor(player.id);
    assert.equal(mine.state, "right");
    assert.equal(mine.net, winnings(10, "right", mine.chance));
    const [theirs] = await forecastsFor(doubter.id);
    assert.equal(theirs.state, "right");
    assert.equal(theirs.net, -5);
    assert.equal(purseOf(await forecastsFor(doubter.id)).available, STARTING_POINTS - 5);

    // The game board, not the credit board.
    const board = await forecasters();
    assert.ok(board.find((r) => r.id === player.id && r.net > 0 && r.right === 1));

    // A revert flips the outcome, and someone with a stake can't be the one to revert.
    await assert.rejects(revertSubmission(Object.assign(player, { role: "curator" as const }), sub), /forecast on this gap/);
    await revertSubmission(neutral, sub);
    const [after] = await forecastsFor(player.id);
    assert.equal(after.state, "wrong");
    assert.equal(after.net, -10);
    assert.ok((await forecastsFor(doubter.id))[0].net > 0);
  });

  test("your own rejected contribution doesn't settle your own forecast against it", async () => {
    const rid = await freeOrphanReaction();
    const pid = await predict(rid, gene, 0.9);
    const saboteur = await makeUser("member", "Saboteur");
    const neutral = await makeUser("curator", "Neutral");
    await placeForecast(saboteur, pid, "wrong", 20);
    const sub = await createSubmission(saboteur, { gapType: "orphan_reaction", reactionId: rid, geneId: gene, note: SEED });
    await curatorDecide(neutral, sub, "rejected");
    assert.equal((await forecastsFor(saboteur.id))[0].state, "open");
  });

  test("a different answer accepted settles wrong; a vanished prediction is called off", async () => {
    const rid = await freeOrphanReaction();
    const pid = await predict(rid, gene, 0.9);
    const backer = await makeUser("member", "Backer");
    const filer = await makeUser("member", "Filer");
    const neutral = await makeUser("curator", "Neutral");
    await placeForecast(backer, pid, "right", 8);
    const sub = await createSubmission(filer, { gapType: "orphan_reaction", reactionId: rid, geneId: otherGene, note: SEED });
    await curatorDecide(neutral, sub, "accepted");
    assert.equal((await forecastsFor(backer.id))[0].state, "wrong");

    const rid2 = await freeOrphanReaction();
    const pid2 = await predict(rid2, gene, 0.9);
    const other = await makeUser("member", "Other");
    await placeForecast(other, pid2, "right", 3);
    assert.equal(purseOf(await forecastsFor(other.id)).available, STARTING_POINTS - 3);
    await query(`DELETE FROM prediction WHERE id = $1`, [pid2]);
    const [called] = await forecastsFor(other.id);
    assert.equal(called.state, "void");
    assert.equal(purseOf([called]).available, STARTING_POINTS);
  });

  test("stakes can't exceed the purse", async () => {
    const rich = await makeUser("member", "Spender");
    for (let i = 0; i < 5; i++) {
      await placeForecast(rich, await predict(await freeOrphanReaction(), gene, 0.9), "right", 20);
    }
    await assert.rejects(placeForecast(rich, await predict(await freeOrphanReaction(), gene, 0.9), "right", 1), /0 game points free/);
  });
});
