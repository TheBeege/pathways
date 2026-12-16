/** Community edits to imported fields are remembered for Sync data, and curators settle sync conflicts. */
import assert from "node:assert/strict";
import { after, describe, test } from "node:test";
import { createSubmission, CurationError, curatorDecide, revertSubmission } from "@/lib/curation";
import { closeDb, query, queryOne } from "@/lib/db";
import { freshnessOf, listConflicts, resolveConflict } from "@/lib/data-status";
import { cleanup, makeUser } from "./helpers";

const restore: { id: string; rhea: string | null; ec: string[] }[] = [];

after(async () => {
  for (const r of restore) await query(`UPDATE reaction SET rhea_id = $2, ec_codes = $3 WHERE id = $1`, [r.id, r.rhea, r.ec]);
  await query(`DELETE FROM data_conflict WHERE entity_id = ANY($1)`, [restore.map((r) => r.id)]);
  await query(`DELETE FROM community_override WHERE reaction_id = ANY($1)`, [restore.map((r) => r.id)]);
  await cleanup();
  await closeDb();
});

/** An unsupported reaction with no Rhea id that nobody has contributed to yet. */
async function reactionWithoutRhea(): Promise<string> {
  const row = await queryOne<{ id: string; ec_codes: string[] }>(
    `SELECT r.id, r.ec_codes FROM gap g JOIN reaction r ON r.id = g.reaction_id
      WHERE g.gap_type = 'unsupported_reaction' AND r.rhea_id IS NULL
        AND NOT EXISTS (SELECT 1 FROM submission s WHERE s.reaction_id = r.id)
        AND NOT EXISTS (SELECT 1 FROM community_override o WHERE o.reaction_id = r.id)
      ORDER BY random() LIMIT 1`,
  );
  assert.ok(row, "no free unsupported reaction without a Rhea id");
  restore.push({ id: row.id, rhea: null, ec: row.ec_codes });
  return row.id;
}

describe("freshness", () => {
  test("compares loaded and upstream releases", () => {
    assert.equal(freshnessOf("reactome", "95", "95"), "current");
    assert.equal(freshnessOf("reactome", "94", "95"), "newer");
    assert.equal(freshnessOf("human-gem", "2.2.0", "v2.2.0"), "current");
    assert.equal(freshnessOf("human-gem", "2.2.0", "v2.3.0"), "pinned");
    assert.equal(freshnessOf("hpa", null, "2026-12-01"), "unknown");
    assert.equal(freshnessOf("europepmc", null, null), "live");
  });
});

describe("community edits to imported fields", () => {
  test("an accepted Rhea id is remembered with the upstream value it replaced, and a revert forgets it", async () => {
    const reactionId = await reactionWithoutRhea();
    const author = await makeUser("member", "Author");
    const curator = await makeUser("curator", "Curator");
    const id = await createSubmission(author, {
      gapType: "unsupported_reaction",
      reactionId,
      note: "This is RHEA:10001 and EC 9.9.9.9",
    });
    await curatorDecide(curator, id, "accepted");
    const rows = await query(
      `SELECT field, value, base FROM community_override WHERE submission_id = $1 ORDER BY field`,
      [id],
    );
    assert.deepEqual(
      rows.map((r) => [r.field, r.value]),
      [
        ["ec_codes", "9.9.9.9"],
        ["rhea_id", "RHEA:10001"],
      ],
    );
    assert.equal(rows[1].base, null);
    const ecBase = rows[0].base as string[];
    assert.ok(Array.isArray(ecBase) && !ecBase.includes("9.9.9.9"));

    await revertSubmission(curator, id);
    const left = await queryOne<{ n: number }>(`SELECT count(*)::int AS n FROM community_override WHERE submission_id = $1`, [id]);
    assert.equal(left!.n, 0);
  });
});

describe("sync conflicts", () => {
  async function conflict(reactionId: string): Promise<number> {
    const o = await queryOne<{ id: number }>(
      `INSERT INTO community_override (reaction_id, field, value, base, status)
       VALUES ($1, 'rhea_id', 'RHEA:10001', 'null'::jsonb, 'conflict') RETURNING id::int AS id`,
      [reactionId],
    );
    await query(`UPDATE reaction SET rhea_id = 'RHEA:20002' WHERE id = $1`, [reactionId]);
    const c = await queryOne<{ id: number }>(
      `INSERT INTO data_conflict (kind, entity_kind, entity_id, source_id, source_version, override_id, detail)
       VALUES ('edit_vs_upstream', 'reaction', $1, 'human-gem', '9.9.9', $2,
               '{"field": "rhea_id", "community": "RHEA:10001", "upstream_before": null, "upstream_now": "RHEA:20002"}')
       RETURNING id::int AS id`,
      [reactionId, o!.id],
    );
    return c!.id;
  }

  test("only curators settle them", async () => {
    const id = await conflict(await reactionWithoutRhea());
    const member = await makeUser("member");
    await assert.rejects(resolveConflict(member, id, "kept_community"), CurationError);
    assert.ok((await listConflicts("open")).some((c) => c.id === id));
  });

  test("keeping the community value puts it back and makes it stick against upstream's new value", async () => {
    const reactionId = await reactionWithoutRhea();
    const id = await conflict(reactionId);
    await resolveConflict(await makeUser("curator"), id, "kept_community", "Rhea curators agree");
    const r = await queryOne<{ rhea_id: string }>(`SELECT rhea_id FROM reaction WHERE id = $1`, [reactionId]);
    assert.equal(r!.rhea_id, "RHEA:10001");
    const o = await queryOne<{ status: string; base: unknown }>(
      `SELECT status, base FROM community_override WHERE reaction_id = $1`,
      [reactionId],
    );
    assert.deepEqual(o, { status: "active", base: "RHEA:20002" });
    const settled = (await listConflicts("closed")).find((c) => c.id === id);
    assert.equal(settled?.status, "kept_community");
    await assert.rejects(resolveConflict(await makeUser("curator"), id, "took_upstream"), /already settled/);
  });

  test("taking upstream's value retires the community edit", async () => {
    const reactionId = await reactionWithoutRhea();
    const id = await conflict(reactionId);
    await resolveConflict(await makeUser("curator"), id, "took_upstream");
    const r = await queryOne<{ rhea_id: string }>(`SELECT rhea_id FROM reaction WHERE id = $1`, [reactionId]);
    assert.equal(r!.rhea_id, "RHEA:20002");
    const o = await queryOne<{ status: string }>(`SELECT status FROM community_override WHERE reaction_id = $1`, [reactionId]);
    assert.equal(o!.status, "superseded");
  });
});
