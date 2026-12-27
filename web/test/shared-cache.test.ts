/** Cached reads: rows survive the shared cache unchanged, and the version they hang on moves with the data. */
import assert from "node:assert/strict";
import { after, test } from "node:test";
import { closeDb, forgetCachedReads, query, refreshGapView, transaction, writeStamp } from "@/lib/db";
import { pack, unpack } from "@/lib/shared-cache";

after(closeDb);

test("rows come back from the shared cache as they went in, dates included", () => {
  const rows = [{ id: "a", at: new Date("2026-12-27T10:00:00Z"), list: ["x", "é"], none: null, n: 1.5, nested: { at: new Date(0) } }];
  assert.deepEqual(unpack(pack(rows)), rows);
});

/** The version as a new server instance would read it. */
async function freshStamp(): Promise<string> {
  forgetCachedReads();
  return writeStamp();
}

test("the version changes with imported or curated data, and only then", async () => {
  const before = await freshStamp();
  assert.match(before, /^v/);
  assert.equal(await freshStamp(), before);

  // A person's activity that no cached read shows.
  await query(`INSERT INTO app_user (id, name) VALUES ('test:stamp', 'Stamp')`);
  assert.equal(await freshStamp(), before);
  await query(`DELETE FROM app_user WHERE id = 'test:stamp'`);

  const settled = await freshStamp();
  await transaction((q) => q(`UPDATE molecule SET name = name WHERE id = (SELECT min(id) FROM molecule)`));
  const changed = await freshStamp();
  assert.notEqual(changed, settled);

  await assert.rejects(
    transaction(async (q) => {
      await q(`UPDATE molecule SET name = name WHERE id = (SELECT min(id) FROM molecule)`);
      throw new Error("undo");
    }),
  );
  assert.equal(await freshStamp(), changed);

  await refreshGapView();
  assert.notEqual(await freshStamp(), changed);
});
