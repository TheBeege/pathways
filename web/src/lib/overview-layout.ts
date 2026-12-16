/**
 * Layout for the overview map (/map): one box per group, pathways on a grid inside each box,
 * and links bundled between boxes.
 *
 * Drawing every shared-metabolite link between 130 pathways makes a hairball that no layout can
 * untangle: almost every pathway shares something with many others. So the map draws one line per
 * pair of boxes (the strongest few per box), places the boxes to keep those lines from crossing,
 * and leaves pathway-to-pathway links for when a reader points at a pathway.
 */

export interface LayoutNode {
  id: string;
}
export interface LayoutEdge {
  source: string;
  target: string;
  shared: number;
}

export interface Bundle {
  /** group ids, a < b */
  a: string;
  b: string;
  /** pathway pairs that share metabolites across the two groups */
  pairs: number;
  /** summed shared metabolites over those pairs */
  shared: number;
}

export interface Box {
  id: string;
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface OverviewLayout {
  positions: Map<string, { x: number; y: number }>;
  boxes: Map<string, Box>;
  /** The bundles drawn by default. */
  bundles: Bundle[];
  /** Crossings between the drawn bundles, for tests and tuning. */
  crossings: number;
}

const CELL_W = 150;
const CELL_H = 110;
const GAP = 140;
const MAX_W = 2100;
/** Bundles drawn per box: its strongest links. */
const PER_BOX = 2;

/** Every pair of groups whose pathways share metabolites. */
export function bundleEdges<N extends LayoutNode>(nodes: N[], edges: LayoutEdge[], groupKey: (n: N) => string): Bundle[] {
  const groupOf = new Map(nodes.map((n) => [n.id, groupKey(n)]));
  const out = new Map<string, Bundle>();
  for (const e of edges) {
    const ga = groupOf.get(e.source);
    const gb = groupOf.get(e.target);
    if (!ga || !gb || ga === gb) continue;
    const [a, b] = ga < gb ? [ga, gb] : [gb, ga];
    const key = `${a}|${b}`;
    const cur = out.get(key) ?? { a, b, pairs: 0, shared: 0 };
    cur.pairs += 1;
    cur.shared += e.shared;
    out.set(key, cur);
  }
  return [...out.values()].sort((x, y) => y.pairs - x.pairs || y.shared - x.shared || (x.a + x.b).localeCompare(y.a + y.b));
}

/** The strongest few bundles of each box, so every box keeps at least one line. */
export function mainBundles(bundles: Bundle[], perBox = PER_BOX): Bundle[] {
  const count = new Map<string, number>();
  const keep: Bundle[] = [];
  for (const b of bundles) {
    const ca = count.get(b.a) ?? 0;
    const cb = count.get(b.b) ?? 0;
    if (ca < perBox || cb < perBox) {
      keep.push(b);
      count.set(b.a, ca + 1);
      count.set(b.b, cb + 1);
    }
  }
  return keep;
}

type Pt = { x: number; y: number };

function segmentsCross(p1: Pt, p2: Pt, p3: Pt, p4: Pt): boolean {
  const d = (a: Pt, b: Pt, c: Pt) => (b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x);
  const d1 = d(p3, p4, p1);
  const d2 = d(p3, p4, p2);
  const d3 = d(p1, p2, p3);
  const d4 = d(p1, p2, p4);
  return d1 * d2 < 0 && d3 * d4 < 0;
}

/** Does the segment pass through the box (shrunk a little so touching corners don't count)? */
function segmentHitsBox(p: Pt, q: Pt, b: Box): boolean {
  const m = 10;
  const x0 = b.x + m;
  const y0 = b.y + m;
  const x1 = b.x + b.w - m;
  const y1 = b.y + b.h - m;
  if (x1 <= x0 || y1 <= y0) return false;
  // Liang–Barsky clip.
  let t0 = 0;
  let t1 = 1;
  const dx = q.x - p.x;
  const dy = q.y - p.y;
  for (const [pk, qk] of [
    [-dx, p.x - x0],
    [dx, x1 - p.x],
    [-dy, p.y - y0],
    [dy, y1 - p.y],
  ]) {
    if (pk === 0) {
      if (qk < 0) return false;
      continue;
    }
    const t = qk / pk;
    if (pk < 0) t0 = Math.max(t0, t);
    else t1 = Math.min(t1, t);
    if (t0 > t1) return false;
  }
  return true;
}

const centre = (b: Box): Pt => ({ x: b.x + b.w / 2, y: b.y + b.h / 2 });

/** Crossings between drawn bundles, plus bundles that run through a third box. */
export function bundleCost(boxes: Map<string, Box>, bundles: Bundle[]): { crossings: number; throughBoxes: number; length: number } {
  let crossings = 0;
  let throughBoxes = 0;
  let length = 0;
  const segs = bundles.map((b) => ({ b, p: centre(boxes.get(b.a)!), q: centre(boxes.get(b.b)!) }));
  for (let i = 0; i < segs.length; i++) {
    const s = segs[i];
    length += Math.hypot(s.q.x - s.p.x, s.q.y - s.p.y) * Math.log2(1 + s.b.shared);
    for (let j = i + 1; j < segs.length; j++) {
      const t = segs[j];
      if (s.b.a === t.b.a || s.b.a === t.b.b || s.b.b === t.b.a || s.b.b === t.b.b) continue;
      if (segmentsCross(s.p, s.q, t.p, t.q)) crossings++;
    }
    for (const [id, box] of boxes) {
      if (id === s.b.a || id === s.b.b) continue;
      if (segmentHitsBox(s.p, s.q, box)) throughBoxes++;
    }
  }
  return { crossings, throughBoxes, length };
}

interface Block {
  id: string;
  ids: string[];
  cols: number;
  gridW: number;
  w: number;
  h: number;
}

/** Pack blocks into rows in the given order, centring each row. */
function pack(blocks: Block[]): Map<string, Box> {
  const rows: Block[][] = [];
  let row: Block[] = [];
  let x = 0;
  for (const b of blocks) {
    if (row.length && x + b.w > MAX_W) {
      rows.push(row);
      row = [];
      x = 0;
    }
    row.push(b);
    x += b.w + GAP;
  }
  if (row.length) rows.push(row);
  const width = Math.max(...rows.map((r) => r.reduce((a, b) => a + b.w, 0) + GAP * (r.length - 1)));
  const boxes = new Map<string, Box>();
  let y = 0;
  for (const r of rows) {
    const rw = r.reduce((a, b) => a + b.w, 0) + GAP * (r.length - 1);
    const rh = Math.max(...r.map((b) => b.h));
    let bx = (width - rw) / 2;
    for (const b of r) {
      boxes.set(b.id, { id: b.id, x: bx, y: y + (rh - b.h) / 2, w: b.w, h: b.h });
      bx += b.w + GAP;
    }
    y += rh + GAP;
  }
  return boxes;
}

const score = (c: { crossings: number; throughBoxes: number; length: number }) => c.crossings * 1e6 + c.throughBoxes * 4e5 + c.length;

/**
 * Lay out the overview. Deterministic: same input, same picture.
 */
export function overviewLayout<N extends LayoutNode>(
  nodes: N[],
  edges: LayoutEdge[],
  groupKey: (n: N) => string,
  /** Width the box's title needs; a box is at least that wide so titles never overlap. */
  titleWidth: (groupId: string) => number = () => 0,
): OverviewLayout {
  const weight = new Map<string, Map<string, number>>();
  for (const e of edges) {
    for (const [a, b] of [
      [e.source, e.target],
      [e.target, e.source],
    ]) {
      const m = weight.get(a) ?? new Map<string, number>();
      m.set(b, (m.get(b) ?? 0) + e.shared);
      weight.set(a, m);
    }
  }
  const groups = new Map<string, N[]>();
  for (const n of [...nodes].sort((a, b) => a.id.localeCompare(b.id))) {
    const list = groups.get(groupKey(n)) ?? [];
    list.push(n);
    groups.set(groupKey(n), list);
  }

  // Inside a box: greedy chain so strongly linked pathways sit next to each other.
  const order = (list: N[]) => {
    const left = new Set(list.map((n) => n.id));
    const out: string[] = [];
    const total = (id: string) => [...(weight.get(id) ?? new Map<string, number>()).entries()].filter(([k]) => left.has(k)).reduce((a, [, w]) => a + w, 0);
    while (left.size) {
      let best = "";
      let bestScore = -1;
      for (const id of left) {
        const w = out.length ? out.slice(-4).reduce((a, o) => a + (weight.get(id)?.get(o) ?? 0), 0) : total(id);
        if (w > bestScore) {
          best = id;
          bestScore = w;
        }
      }
      out.push(best);
      left.delete(best);
    }
    return out;
  };

  const blocks: Block[] = [...groups.entries()]
    .map(([id, list]) => {
      const cols = Math.max(1, Math.ceil(Math.sqrt(list.length * 1.5)));
      const rows = Math.ceil(list.length / cols);
      const gridW = cols * CELL_W;
      return { id, ids: order(list), cols, gridW, w: Math.max(gridW, titleWidth(id)), h: rows * CELL_H };
    })
    .sort((a, b) => b.ids.length - a.ids.length || a.id.localeCompare(b.id));

  const bundles = mainBundles(bundleEdges(nodes, edges, groupKey));

  // Place boxes: start biggest first, then improve by swapping pairs while it helps.
  let best = blocks;
  let bestBoxes = pack(best);
  let bestScore = score(bundleCost(bestBoxes, bundles));
  for (let pass = 0; pass < 8; pass++) {
    let improved = false;
    for (let i = 0; i < best.length; i++) {
      for (let j = i + 1; j < best.length; j++) {
        const trial = [...best];
        [trial[i], trial[j]] = [trial[j], trial[i]];
        const boxes = pack(trial);
        const s = score(bundleCost(boxes, bundles));
        if (s < bestScore - 1e-6) {
          best = trial;
          bestBoxes = boxes;
          bestScore = s;
          improved = true;
        }
      }
    }
    if (!improved) break;
  }

  // Pathways inside each box. Snake the rows so consecutive pathways stay adjacent.
  const positions = new Map<string, { x: number; y: number }>();
  for (const b of best) {
    const box = bestBoxes.get(b.id)!;
    b.ids.forEach((id, i) => {
      const r = Math.floor(i / b.cols);
      const c = r % 2 === 0 ? i % b.cols : b.cols - 1 - (i % b.cols);
      positions.set(id, { x: box.x + (b.w - b.gridW) / 2 + c * CELL_W + CELL_W / 2, y: box.y + r * CELL_H + CELL_H / 2 });
    });
  }
  return { positions, boxes: bestBoxes, bundles, crossings: bundleCost(bestBoxes, bundles).crossings };
}

/** A bundle's route: an orthogonal polyline from box a's edge to box b's edge. */
export interface Route {
  bundle: Bundle;
  points: Pt[];
}

const CELL = 20;
const BEND = 10;
const CROSS = 12;
const OVERLAP = 60;
/** Half the width kept free for a box's title. */
const TITLE_HALF = 130;
const DIRS = [
  { dx: 1, dy: 0 },
  { dx: 0, dy: 1 },
  { dx: -1, dy: 0 },
  { dx: 0, dy: -1 },
];

/** Tiny binary heap keyed by number. */
class Heap {
  private k: number[] = [];
  private v: number[] = [];
  get size() {
    return this.k.length;
  }
  push(key: number, val: number) {
    const k = this.k;
    const v = this.v;
    k.push(key);
    v.push(val);
    let i = k.length - 1;
    while (i > 0) {
      const p = (i - 1) >> 1;
      if (k[p] <= k[i]) break;
      [k[p], k[i]] = [k[i], k[p]];
      [v[p], v[i]] = [v[i], v[p]];
      i = p;
    }
  }
  pop(): number {
    const k = this.k;
    const v = this.v;
    const top = v[0];
    const lk = k.pop()!;
    const lv = v.pop()!;
    if (k.length) {
      k[0] = lk;
      v[0] = lv;
      let i = 0;
      for (;;) {
        const l = 2 * i + 1;
        const r = l + 1;
        let m = i;
        if (l < k.length && k[l] < k[m]) m = l;
        if (r < k.length && k[r] < k[m]) m = r;
        if (m === i) break;
        [k[m], k[i]] = [k[i], k[m]];
        [v[m], v[i]] = [v[i], v[m]];
        i = m;
      }
    }
    return top;
  }
}

/**
 * Route bundles as right-angle lines through the gaps between boxes (a maze router on a 20px
 * grid): never through a box, few bends, and later lines pay to cross or run along earlier ones,
 * so they spread into parallel tracks instead of piling up. Strongest bundles are routed first and
 * get the straightest paths.
 */
export function routeBundles(boxes: Map<string, Box>, bundles: Bundle[], titleHalf: (id: string) => number = () => TITLE_HALF): Route[] {
  const all = [...boxes.values()];
  const minX = Math.min(...all.map((b) => b.x)) - 3 * CELL;
  const minY = Math.min(...all.map((b) => b.y)) - 3 * CELL;
  const maxX = Math.max(...all.map((b) => b.x + b.w)) + 3 * CELL;
  const maxY = Math.max(...all.map((b) => b.y + b.h)) + 3 * CELL;
  const W = Math.ceil((maxX - minX) / CELL) + 1;
  const H = Math.ceil((maxY - minY) / CELL) + 1;
  const owner = new Int16Array(W * H).fill(-1);
  const ids = all.map((b) => b.id);
  // A box blocks its cells plus a one-cell margin, so lines keep clear of labels and dots.
  all.forEach((b, bi) => {
    const x0 = Math.floor((b.x - minX) / CELL) - 1;
    const x1 = Math.ceil((b.x + b.w - minX) / CELL) + 1;
    const y0 = Math.floor((b.y - minY) / CELL) - 1;
    const y1 = Math.ceil((b.y + b.h - minY) / CELL) + 1;
    for (let y = Math.max(0, y0); y <= Math.min(H - 1, y1); y++) for (let x = Math.max(0, x0); x <= Math.min(W - 1, x1); x++) owner[y * W + x] = bi;
  });
  // Each box's title sits centred above it: no line may run through it.
  all.forEach((b, bi) => {
    const cx = (b.x + b.w / 2 - minX) / CELL;
    const half = titleHalf(b.id) / CELL;
    const top = Math.floor((b.y - minY) / CELL);
    for (let y = Math.max(0, top - 3); y < top; y++)
      for (let x = Math.max(0, Math.floor(cx - half)); x <= Math.min(W - 1, Math.ceil(cx + half)); x++) if (owner[y * W + x] === -1) owner[y * W + x] = bi;
  });
  const usedH = new Uint8Array(W * H);
  const usedV = new Uint8Array(W * H);
  const toPt = (c: number): Pt => ({ x: minX + (c % W) * CELL, y: minY + Math.floor(c / W) * CELL });

  /** Free cells next to a box's blocked area, with the direction pointing away from the box. */
  const ring = (bi: number) => {
    const out: { cell: number; dir: number }[] = [];
    for (let c = 0; c < W * H; c++) {
      if (owner[c] !== -1) continue;
      const x = c % W;
      const y = Math.floor(c / W);
      for (let d = 0; d < 4; d++) {
        const nx = x - DIRS[d].dx;
        const ny = y - DIRS[d].dy;
        if (nx < 0 || ny < 0 || nx >= W || ny >= H) continue;
        if (owner[ny * W + nx] !== bi) continue;
        // Only where the line would meet the box itself, not its margin.
        const pt = toPt(c);
        const b = all[bi];
        const inX = pt.x >= b.x + CELL / 2 && pt.x <= b.x + b.w - CELL / 2;
        const inY = pt.y >= b.y + CELL / 2 && pt.y <= b.y + b.h - CELL / 2;
        // Keep clear of the box's title, centred above it.
        if (d === 3 && Math.abs(pt.x - (b.x + b.w / 2)) < Math.min(b.w / 2 - CELL, titleHalf(b.id))) continue;
        if (d % 2 === 1 ? inX : inY) out.push({ cell: c, dir: d });
      }
    }
    return out;
  };

  const routes: Route[] = [];
  const order = [...bundles].sort((x, y) => y.pairs - x.pairs || y.shared - x.shared);
  for (const bundle of order) {
    const ai = ids.indexOf(bundle.a);
    const bi = ids.indexOf(bundle.b);
    const starts = ring(ai);
    const goals = new Map<number, number>();
    for (const g of ring(bi)) goals.set(g.cell, g.dir);
    const target = boxes.get(bundle.b)!;
    const tx0 = (target.x - minX) / CELL;
    const tx1 = (target.x + target.w - minX) / CELL;
    const ty0 = (target.y - minY) / CELL;
    const ty1 = (target.y + target.h - minY) / CELL;
    const h = (c: number) => {
      const x = c % W;
      const y = Math.floor(c / W);
      return Math.max(0, tx0 - x - 2, x - tx1 - 2) + Math.max(0, ty0 - y - 2, y - ty1 - 2);
    };
    const N = W * H * 4;
    const dist = new Float64Array(N).fill(Infinity);
    const prev = new Int32Array(N).fill(-1);
    const heap = new Heap();
    for (const s of starts) {
      const st = s.cell * 4 + s.dir;
      dist[st] = 0;
      heap.push(h(s.cell), st);
    }
    let end = -1;
    while (heap.size) {
      const st = heap.pop();
      const c = st >> 2;
      const d = st & 3;
      if (goals.has(c)) {
        // Arrive heading into the box: an outward ring direction reversed.
        if ((goals.get(c)! + 2) % 4 === d) {
          end = st;
          break;
        }
      }
      const x = c % W;
      const y = Math.floor(c / W);
      for (let nd = 0; nd < 4; nd++) {
        if (nd === (d + 2) % 4) continue;
        const nx = x + DIRS[nd].dx;
        const ny = y + DIRS[nd].dy;
        if (nx < 0 || ny < 0 || nx >= W || ny >= H) continue;
        const nc = ny * W + nx;
        if (owner[nc] !== -1) continue;
        const horiz = nd % 2 === 0;
        let cost = 1 + (nd !== d ? BEND : 0);
        cost += (horiz ? usedH[nc] : usedV[nc]) * OVERLAP + (horiz ? usedV[nc] : usedH[nc]) * CROSS;
        const ns = nc * 4 + nd;
        const nd2 = dist[st] + cost;
        if (nd2 < dist[ns]) {
          dist[ns] = nd2;
          prev[ns] = st;
          heap.push(nd2 + h(nc), ns);
        }
      }
    }
    if (end < 0) continue;
    const cells: number[] = [];
    const dirs: number[] = [];
    for (let s = end; s !== -1; s = prev[s]) {
      cells.push(s >> 2);
      dirs.push(s & 3);
    }
    cells.reverse();
    dirs.reverse();
    for (let i = 0; i < cells.length; i++) {
      const horiz = dirs[i] % 2 === 0;
      (horiz ? usedH : usedV)[cells[i]] = 1;
      if (i + 1 < cells.length && dirs[i + 1] !== dirs[i]) (horiz ? usedV : usedH)[cells[i]] = 1;
    }
    // Corners only, plus the two ends extended onto the box edges.
    const pts: Pt[] = [];
    const first = toPt(cells[0]);
    const a = boxes.get(bundle.a)!;
    const d0 = dirs[0];
    pts.push(edgePoint(first, a, d0));
    pts.push(first);
    for (let i = 1; i < cells.length; i++) if (dirs[i] !== dirs[i - 1]) pts.push(toPt(cells[i - 1]));
    const last = toPt(cells[cells.length - 1]);
    pts.push(last);
    pts.push(edgePoint(last, target, (dirs[dirs.length - 1] + 2) % 4));
    routes.push({ bundle, points: dedupe(pts) });
  }
  return routes;
}

/** Point on the box's edge straight back from p against direction d (d points away from the box). */
function edgePoint(p: Pt, b: Box, d: number): Pt {
  switch (d) {
    case 0:
      return { x: b.x + b.w, y: p.y };
    case 1:
      return { x: p.x, y: b.y + b.h };
    case 2:
      return { x: b.x, y: p.y };
    default:
      return { x: p.x, y: b.y };
  }
}

function dedupe(pts: Pt[]): Pt[] {
  const out: Pt[] = [];
  for (const p of pts) {
    const q = out[out.length - 1];
    if (q && q.x === p.x && q.y === p.y) continue;
    out.push(p);
  }
  // Drop middle points that sit on a straight run.
  return out.filter((p, i) => {
    if (i === 0 || i === out.length - 1) return true;
    const a = out[i - 1];
    const c = out[i + 1];
    return !((a.x === p.x && p.x === c.x) || (a.y === p.y && p.y === c.y));
  });
}

/** Crossings between routed polylines (for tests). */
export function routeCrossings(routes: Route[]): number {
  const segs: { r: number; p: Pt; q: Pt }[] = [];
  routes.forEach((r, i) => {
    for (let k = 0; k + 1 < r.points.length; k++) segs.push({ r: i, p: r.points[k], q: r.points[k + 1] });
  });
  let n = 0;
  for (let i = 0; i < segs.length; i++)
    for (let j = i + 1; j < segs.length; j++) {
      if (segs[i].r === segs[j].r) continue;
      if (segmentsCross(segs[i].p, segs[i].q, segs[j].p, segs[j].q)) n++;
    }
  return n;
}
