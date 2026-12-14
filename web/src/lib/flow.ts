/**
 * The flow map: which metabolic pathways feed which. Pathway A feeds pathway B when A makes a
 * metabolite that B uses. Cofactors and hub metabolites are left out, and only each pathway's
 * strongest links are kept, so the picture stays readable. Laid out in layers with ELK, which
 * keeps edge crossings low and routes lines around the boxes.
 */
import ELK, { type ElkExtendedEdge, type ElkNode } from "elkjs/lib/elk.bundled.js";
import { query } from "./db";
import { isCurrency } from "./domain";
import { listPathways } from "./data";
import { flowLabel, FLOW_CHAR_W } from "./flow-label";
import { groupOf } from "./grouping";

export interface FlowNode {
  id: string;
  name: string;
  reactions: number;
  gapReactions: number;
  group: string;
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface FlowEdge {
  id: string;
  source: string;
  target: string;
  weight: number;
  examples: string[];
  /** Orthogonal route as a list of points. */
  points: { x: number; y: number }[];
}

export interface Flow {
  nodes: FlowNode[];
  edges: FlowEdge[];
  width: number;
  height: number;
}

export type FlowDetail = "backbone" | "more";

/** Molecules in more than this many pathways are hubs (water-like) and say little about flow. */
const HUB = 30;

interface RawEdge {
  source: string;
  target: string;
  weight: number;
  examples: string[];
}

export async function flowEdges(detail: FlowDetail, opts: { k?: number; strict?: boolean } = {}): Promise<{ edges: RawEdge[]; pathways: Awaited<ReturnType<typeof listPathways>> }> {
  const pathways = (await listPathways()).filter((p) => p.kind === "metabolic");
  const ids = new Set(pathways.map((p) => p.id));
  // For each pathway and molecule: does it make it, use it, or both (reversible)?
  const rows = (await query(
    `SELECT pr.pathway_id, rp.molecule_id, m.name,
            bool_or(rp.stoichiometry > 0 AND NOT r.reversible) AS makes,
            bool_or(rp.stoichiometry < 0 AND NOT r.reversible) AS uses,
            bool_or(r.reversible) AS either
       FROM pathway_reaction pr
       JOIN reaction r ON r.id = pr.reaction_id
       JOIN reaction_participant rp ON rp.reaction_id = r.id
       JOIN molecule m ON m.id = rp.molecule_id
      GROUP BY pr.pathway_id, rp.molecule_id, m.name`,
  )) as { pathway_id: string; molecule_id: string; name: string; makes: boolean; uses: boolean; either: boolean }[];

  const byMol = new Map<string, { name: string; rows: typeof rows }>();
  for (const r of rows) {
    if (!ids.has(r.pathway_id) || isCurrency(r.name)) continue;
    const e = byMol.get(r.molecule_id) ?? { name: r.name, rows: [] };
    e.rows.push(r);
    byMol.set(r.molecule_id, e);
  }

  // Directed weight: an irreversible make → use counts 1; anything through reversible steps counts less.
  const w = new Map<string, RawEdge>();
  for (const { name, rows: rs } of byMol.values()) {
    if (rs.length < 2 || rs.length > HUB) continue;
    // Metabolites shared by many pathways (pyruvate, acetyl-CoA) still count, but less each.
    const spread = Math.min(1, 4 / rs.length);
    for (const a of rs) {
      for (const b of rs) {
        if (a.pathway_id === b.pathway_id) continue;
        const aMakes = a.makes ? 1 : a.either ? 0.4 : 0;
        const bUses = b.uses ? 1 : b.either ? 0.4 : 0;
        const s = aMakes * bUses * spread;
        if (s <= 0) continue;
        const key = `${a.pathway_id}>${b.pathway_id}`;
        const e = w.get(key) ?? { source: a.pathway_id, target: b.pathway_id, weight: 0, examples: [] };
        e.weight += s;
        if (s >= 0.3) e.examples.push(name);
        w.set(key, e);
      }
    }
  }

  // Name the most specific shared metabolites first.
  for (const e of w.values()) e.examples = e.examples.slice(0, 4);

  // One arrow per pair, pointing the way more flows.
  const net: RawEdge[] = [];
  for (const e of w.values()) {
    const back = w.get(`${e.target}>${e.source}`);
    if (back && (back.weight > e.weight || (back.weight === e.weight && e.source > e.target))) continue;
    const weight = e.weight - (back?.weight ?? 0) * 0.5;
    if (weight >= 0.6) net.push({ ...e, weight });
  }

  // Keep each pathway's strongest inputs and outputs.
  const k = opts.k ?? (detail === "more" ? 4 : 3);
  const keep = new Set<RawEdge>();
  const outs = new Map<string, RawEdge[]>();
  const ins = new Map<string, RawEdge[]>();
  for (const e of net) {
    outs.set(e.source, [...(outs.get(e.source) ?? []), e]);
    ins.set(e.target, [...(ins.get(e.target) ?? []), e]);
  }
  for (const list of [...outs.values(), ...ins.values()]) {
    list.sort((a, b) => b.weight - a.weight);
    for (const e of list.slice(0, k)) keep.add(e);
  }
  // An edge must be among the top for at least one end; for the backbone, both ends must agree
  // unless that would leave a pathway unconnected.
  let edges = [...keep];
  if (opts.strict ?? true) {
    const topOut = new Map([...outs].map(([id, l]) => [id, new Set(l.slice(0, k))]));
    const topIn = new Map([...ins].map(([id, l]) => [id, new Set(l.slice(0, k))]));
    const strict = edges.filter((e) => topOut.get(e.source)?.has(e) && topIn.get(e.target)?.has(e));
    const covered = new Set(strict.flatMap((e) => [e.source, e.target]));
    const extra = edges
      .filter((e) => !strict.includes(e))
      .sort((a, b) => b.weight - a.weight)
      .filter((e) => {
        if (covered.has(e.source) && covered.has(e.target)) return false;
        covered.add(e.source);
        covered.add(e.target);
        return true;
      });
    edges = [...strict, ...extra];
  }
  return { edges, pathways };
}

const cache = new Map<string, { at: number; flow: Promise<Flow> }>();
const TTL = 10 * 60 * 1000;

export function getFlow(detail: FlowDetail = "backbone"): Promise<Flow> {
  const hit = cache.get(detail);
  if (hit && Date.now() - hit.at < TTL) return hit.flow;
  const flow = buildFlow(detail);
  cache.set(detail, { at: Date.now(), flow });
  flow.catch(() => cache.delete(detail));
  return flow;
}

async function buildFlow(detail: FlowDetail): Promise<Flow> {
  const { edges, pathways } = await flowEdges(detail);
  const linked = new Set(edges.flatMap((e) => [e.source, e.target]));
  const nodes = pathways.filter((p) => linked.has(p.id));
  const elk = new ELK();
  const input: ElkNode = {
    id: "root",
    layoutOptions: {
      "elk.algorithm": "layered",
      "elk.direction": "DOWN",
      "elk.edgeRouting": "ORTHOGONAL",
      "elk.layered.crossingMinimization.strategy": "LAYER_SWEEP",
      "elk.layered.crossingMinimization.greedySwitch.type": "TWO_SIDED",
      "elk.layered.thoroughness": "40",
      "elk.layered.nodePlacement.strategy": "NETWORK_SIMPLEX",
      "elk.layered.cycleBreaking.strategy": "GREEDY",
      "elk.layered.mergeEdges": "true",
      "elk.layered.spacing.nodeNodeBetweenLayers": "60",
      "elk.spacing.nodeNode": "28",
      "elk.layered.spacing.edgeNodeBetweenLayers": "18",
      "elk.spacing.edgeEdge": "8",
      "elk.separateConnectedComponents": "true",
      "elk.spacing.componentComponent": "40",
      "elk.aspectRatio": "1.3",
      "elk.layered.compaction.connectedComponents": "true",
      "elk.randomSeed": "1",
    },
    children: nodes.map((p) => {
      const lines = flowLabel(p.name);
      return {
        id: p.id,
        width: Math.max(...lines.map((l) => l.length)) * FLOW_CHAR_W + 22,
        height: lines.length * 14 + 16,
      };
    }),
    edges: edges.map((e, i) => ({ id: `e${i}`, sources: [e.source], targets: [e.target] })),
  };
  const graph: ElkNode = await elk.layout(input);
  const pos = new Map((graph.children ?? []).map((c) => [c.id, c]));
  return {
    width: graph.width ?? 0,
    height: graph.height ?? 0,
    nodes: nodes.map((p) => {
      const c = pos.get(p.id)!;
      return {
        id: p.id,
        name: p.name,
        reactions: p.reactions,
        gapReactions: p.gapReactions,
        group: groupOf({ ...p, cluster: null }, "process").name,
        x: c.x ?? 0,
        y: c.y ?? 0,
        w: c.width ?? 0,
        h: c.height ?? 0,
      };
    }),
    edges: ((graph.edges ?? []) as ElkExtendedEdge[]).map((ge) => {
      const e = edges[Number(ge.id.slice(1))];
      const sec = ge.sections?.[0];
      const points = sec ? [sec.startPoint, ...(sec.bendPoints ?? []), sec.endPoint] : [];
      return { id: ge.id, source: e.source, target: e.target, weight: e.weight, examples: e.examples, points };
    }),
  };
}

/** Count crossings between edge segments; used by tests and to compare settings. */
export function countCrossings(edges: FlowEdge[]): number {
  type Seg = [number, number, number, number];
  const segs: { e: number; s: Seg }[] = [];
  edges.forEach((e, i) => {
    for (let j = 0; j + 1 < e.points.length; j++) {
      const a = e.points[j];
      const b = e.points[j + 1];
      segs.push({ e: i, s: [a.x, a.y, b.x, b.y] });
    }
  });
  let n = 0;
  for (let i = 0; i < segs.length; i++) {
    for (let j = i + 1; j < segs.length; j++) {
      if (segs[i].e === segs[j].e) continue;
      const [ax, ay, bx, by] = segs[i].s;
      const [cx, cy, dx, dy] = segs[j].s;
      const h1 = ay === by;
      const h2 = cy === dy;
      if (h1 === h2) continue;
      const [hx1, hx2, hy] = h1 ? [Math.min(ax, bx), Math.max(ax, bx), ay] : [Math.min(cx, dx), Math.max(cx, dx), cy];
      const [vy1, vy2, vx] = h1 ? [Math.min(cy, dy), Math.max(cy, dy), cx] : [Math.min(ay, by), Math.max(ay, by), ax];
      if (vx > hx1 && vx < hx2 && hy > vy1 && hy < vy2) n++;
    }
  }
  return n;
}
