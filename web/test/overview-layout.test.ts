/** Overview map layout: bundled group links routed at right angles, few crossings, never through a box. */
import assert from "node:assert/strict";
import { after, describe, test } from "node:test";
import { getOverview } from "@/lib/data";
import { closeDb } from "@/lib/db";
import { groupOf, type GroupingId } from "@/lib/grouping";
import { overviewLayout, routeBundles, routeCrossings, type Box } from "@/lib/overview-layout";

function inside(p: { x: number; y: number }, b: Box) {
  return p.x > b.x + 1 && p.x < b.x + b.w - 1 && p.y > b.y + 1 && p.y < b.y + b.h - 1;
}

after(async () => {
  await closeDb();
});

describe("overview layout", () => {
  test("a tiny graph: one line per pair of groups, straight across", () => {
    const nodes = ["a1", "a2", "b1", "c1"].map((id) => ({ id, g: id[0] }));
    const edges = [
      { source: "a1", target: "b1", shared: 3 },
      { source: "a2", target: "b1", shared: 1 },
      { source: "a1", target: "a2", shared: 5 },
      { source: "b1", target: "c1", shared: 2 },
    ];
    const l = overviewLayout(nodes, edges, (n) => n.g);
    assert.equal(l.bundles.length, 2);
    const ab = l.bundles.find((b) => b.a === "a" && b.b === "b")!;
    assert.equal(ab.pairs, 2);
    assert.equal(ab.shared, 4);
    const routes = routeBundles(l.boxes, l.bundles);
    assert.equal(routes.length, 2);
    assert.equal(routeCrossings(routes), 0);
    // Deterministic.
    assert.deepEqual([...overviewLayout(nodes, edges, (n) => n.g).positions], [...l.positions]);
  });

  test("real data: every bundle routed at right angles, few crossings, none through a box", async () => {
    const { nodes, edges } = await getOverview();
    for (const g of ["class", "process", "compartment", "network"] as GroupingId[]) {
      const l = overviewLayout(nodes, edges, (n) => groupOf(n, g).id);
      const routes = routeBundles(l.boxes, l.bundles);
      assert.equal(routes.length, l.bundles.length, `${g}: all bundles routed`);
      assert.ok(routeCrossings(routes) <= 6, `${g}: ${routeCrossings(routes)} crossings`);
      for (const r of routes) {
        for (let i = 0; i + 1 < r.points.length; i++) {
          const [p, q] = [r.points[i], r.points[i + 1]];
          assert.ok(p.x === q.x || p.y === q.y, `${g}: segment is not horizontal or vertical`);
          const mid = { x: (p.x + q.x) / 2, y: (p.y + q.y) / 2 };
          for (const b of l.boxes.values()) assert.ok(!inside(mid, b), `${g}: a line runs through ${b.id}`);
        }
      }
    }
  });

  test("shared-metabolite groups: a handful of named groups, none tiny", async () => {
    const { nodes } = await getOverview();
    const sizes = new Map<string, number>();
    for (const n of nodes) {
      const g = groupOf(n, "network").name;
      sizes.set(g, (sizes.get(g) ?? 0) + 1);
    }
    assert.ok(sizes.size >= 4 && sizes.size <= 14, `${sizes.size} groups`);
    for (const [name, size] of sizes) if (name !== "Loosely connected") assert.ok(size >= 5, `${name} has ${size}`);
  });
});
