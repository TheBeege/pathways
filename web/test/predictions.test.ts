/** Predictions: reads, filters and the promise that they stay apart from claims. */
import assert from "node:assert/strict";
import { after, before, describe, test } from "node:test";
import { closeDb, query, queryOne } from "@/lib/db";
import {
  METHODS,
  confidenceWord,
  countByMethod,
  listBenchmarks,
  listPredictions,
  predictionsForReaction,
} from "@/lib/predictions";

let reactionId = "";
let otherId = "";

async function seed(): Promise<void> {
  const rows = await query<{ reaction_id: string }>(
    `SELECT reaction_id FROM gap WHERE gap_type = 'unsupported_reaction'
        AND reaction_id NOT IN (SELECT reaction_id FROM prediction WHERE reaction_id IS NOT NULL)
      ORDER BY reaction_id LIMIT 2`,
  );
  [reactionId, otherId] = rows.map((r) => r.reaction_id);
  const add = (rid: string, value: string, score: number) =>
    query(
      `INSERT INTO prediction (method, gap_type, reaction_id, suggests, value, label, why, score)
       VALUES ('citation_hint', 'unsupported_reaction', $1, 'citation', $2, $3, 'test seed', $4)`,
      [rid, value, `PubMed ${value}`, score],
    );
  await add(reactionId, "900001", 0.95);
  await add(reactionId, "900002", 0.55);
  await add(otherId, "900003", 0.85);
  await query(
    `INSERT INTO prediction_benchmark (method, metric, value, sample, detail)
     VALUES ('citation_hint', 'hit_rate', 0.62, 400, 'test seed')
     ON CONFLICT (method, metric) DO UPDATE SET value = 0.62, sample = 400, detail = 'test seed'`,
  );
}

before(seed);

after(async () => {
  await query(`DELETE FROM prediction WHERE why = 'test seed'`);
  await query(`DELETE FROM prediction_benchmark WHERE detail = 'test seed'`);
  await closeDb();
});

describe("predictions", () => {
  test("every stored method is documented for the site", async () => {
    const methods = await query<{ method: string }>(`SELECT DISTINCT method FROM prediction`);
    for (const { method } of methods) assert.ok(METHODS[method], `${method} has no entry in METHODS`);
  });

  test("a reaction's predictions come back strongest first, with names filled in", async () => {
    const rows = await predictionsForReaction(reactionId);
    assert.deepEqual(
      rows.map((p) => p.value),
      ["900001", "900002"],
    );
    assert.equal(rows[0].reaction_id, reactionId);
    assert.ok(rows[0].reaction_name);
    assert.equal(confidenceWord(rows[0].score), "Strong");
    assert.equal(confidenceWord(rows[1].score), "Weak");
  });

  test("the list filters by method and gap type and counts the total", async () => {
    const all = await listPredictions({ method: "citation_hint", limit: 200 });
    assert.ok(all.total >= 3);
    assert.ok(all.rows.every((p) => p.method === "citation_hint"));
    const none = await listPredictions({ gapType: "orphan_reaction", method: "citation_hint" });
    assert.equal(none.rows.filter((p) => p.why === "test seed").length, 0);
  });

  test("counts report suggestions and the gaps they sit on", async () => {
    const counts = await countByMethod();
    assert.ok(counts.citation_hint.total >= 3);
    assert.ok(counts.citation_hint.gaps >= 2);
    assert.ok(counts.citation_hint.gaps <= counts.citation_hint.total);
  });

  test("accuracy numbers are readable with their sample size", async () => {
    const hit = (await listBenchmarks()).find((b) => b.metric === "hit_rate" && b.detail === "test seed");
    assert.equal(hit?.value, 0.62);
    assert.equal(hit?.sample, 400);
  });

  test("a prediction is not evidence: it makes no claim and leaves the gap open", async () => {
    const claims = await queryOne<{ n: number }>(
      `SELECT count(*)::int AS n FROM claim c JOIN evidence e ON e.claim_id = c.id
       WHERE c.reaction_id = $1 AND e.ref IN ('900001', '900002')`,
      [reactionId],
    );
    assert.equal(claims?.n, 0);
    const stillAGap = await queryOne<{ n: number }>(
      `SELECT count(*)::int AS n FROM gap WHERE reaction_id = $1 AND gap_type = 'unsupported_reaction'`,
      [reactionId],
    );
    assert.equal(stillAGap?.n, 1);
  });
});
