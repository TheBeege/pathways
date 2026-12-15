/**
 * Pathway map graph and layout, shared by the map component and its tests.
 *
 * Follows the conventions of hand-drawn metabolic maps (Escher, Metabolic Atlas):
 * - Cofactors (ATP, NADH, water…) aren't nodes. They're written beside their reaction
 *   ("ATP → ADP"), so the main chain stays readable without losing the chemistry.
 * - A metabolite used by many reactions in the pathway (glutamate in amino-acid maps) is drawn
 *   once per reaction instead of as one hub that pulls edges across the whole map. Copies are
 *   marked so readers know it appears elsewhere.
 * - Layout is ELK's layered algorithm (fewer crossings than dagre on these graphs), and separate
 *   parts of a pathway are packed into a compact block rather than one long row.
 */
import type { ElkNode } from "elkjs/lib/elk.bundled.js";
import { isCurrency, type Participant } from "./domain";

export interface MapReaction {
  id: string;
  reversible: boolean;
  participants: Participant[];
  genes: { symbol: string | null }[];
  gaps: string[];
}

export interface MapNode {
  id: string;
  kind: "reaction" | "molecule";
  label: string;
  /** reaction: cofactors in and out, as one short line */
  side?: string;
  moleculeId?: string;
  compartment?: string;
  /** molecule drawn more than once (hub split) */
  copies?: number;
  minor?: boolean;
  width: number;
  height: number;
}
export interface MapEdge {
  id: string;
  source: string;
  target: string;
  reaction: string;
  reversible: boolean;
  /** Drawn product → substrate (a reversible reaction turned to follow the pathway), so positive flux points backwards. */
  flipped?: boolean;
}
export interface MapGraph {
  nodes: MapNode[];
  edges: MapEdge[];
}

/** A metabolite in more reactions than this, within one pathway, is drawn once per reaction. */
export const HUB_DEGREE = 6;

const keyOf = (p: { molecule_id: string; compartment_id: string }) => `${p.molecule_id}@${p.compartment_id}`;

/** Rough label width in px for 11px Inter, so ELK leaves room for labels. */
export function textWidth(s: string, px = 11): number {
  let w = 0;
  for (const ch of s) w += /[A-Z]/.test(ch) ? 0.68 : /[a-z0-9]/.test(ch) ? 0.55 : /[ ,.\-()'+]/.test(ch) ? 0.33 : 0.6;
  return Math.ceil(w * px);
}

function sideLabel(r: MapReaction, shown: Set<string>): string {
  const minor = r.participants.filter((p) => !shown.has(keyOf(p)) && isCurrency(p.name) && p.name !== "H+");
  const fmt = (ps: Participant[]) => [...new Set(ps.map((p) => p.name))].join(" + ");
  const ins = fmt(minor.filter((p) => p.stoichiometry < 0));
  const outs = fmt(minor.filter((p) => p.stoichiometry > 0));
  if (!ins && !outs) return "";
  return `${ins || "–"} ${r.reversible ? "⇄" : "→"} ${outs || "–"}`;
}

export function buildGraph(
  reactions: MapReaction[],
  opts: { showCofactors?: boolean; splitHubs?: boolean } = {},
): MapGraph {
  const showCofactors = !!opts.showCofactors;
  const shownParts = (r: MapReaction) => {
    const shown = r.participants.filter((p) => showCofactors || !isCurrency(p.name));
    return shown.length ? shown : r.participants;
  };
  const flip = orientReactions(reactions, shownParts);

  const degree = new Map<string, number>();
  for (const r of reactions) for (const k of new Set(shownParts(r).map(keyOf))) degree.set(k, (degree.get(k) ?? 0) + 1);
  const isHub = (k: string) => !!opts.splitHubs && (degree.get(k) ?? 0) > HUB_DEGREE;

  const nodes = new Map<string, MapNode>();
  const edges: MapEdge[] = [];
  for (const r of reactions) {
    const parts = shownParts(r);
    const shownKeys = new Set(parts.map(keyOf));
    const genes = r.genes.map((g) => g.symbol).filter(Boolean) as string[];
    const label = genes.length ? genes.slice(0, 2).join(", ") + (genes.length > 2 ? "…" : "") : "?";
    const side = showCofactors ? "" : sideLabel(r, shownKeys);
    nodes.set(`r:${r.id}`, {
      id: `r:${r.id}`,
      kind: "reaction",
      label,
      side,
      // The dot is small; its labels sit to the right and need room.
      width: 12 + 6 + Math.max(textWidth(label, 9), textWidth(side, 8)),
      height: side ? 24 : 14,
    });
    for (const p of parts) {
      const k = keyOf(p);
      const hub = isHub(k);
      const id = hub ? `m:${k}#${r.id}` : `m:${k}`;
      if (!nodes.has(id)) {
        nodes.set(id, {
          id,
          kind: "molecule",
          label: p.name,
          moleculeId: p.molecule_id,
          compartment: p.compartment_id,
          copies: hub ? degree.get(k) : undefined,
          minor: isCurrency(p.name),
          width: Math.min(132, textWidth(p.name) + 14),
          height: 22,
        });
      }
      const forward = flip.has(r.id) ? p.stoichiometry > 0 : p.stoichiometry < 0;
      edges.push({
        id: `e:${r.id}:${k}`,
        source: forward ? id : `r:${r.id}`,
        target: forward ? `r:${r.id}` : id,
        reaction: r.id,
        reversible: r.reversible,
        flipped: flip.has(r.id),
      });
    }
  }
  return { nodes: [...nodes.values()], edges };
}

/**
 * Decide which reversible reactions to draw backwards. Starting from metabolites that nothing in the
 * pathway produces, walk the network breadth-first; a reversible reaction whose products sit closer
 * to the start than its substrates is flipped.
 */
export function orientReactions(reactions: MapReaction[], partsOf: (r: MapReaction) => Participant[]): Set<string> {
  const produced = new Map<string, number>();
  const neighbors = new Map<string, Set<string>>();
  for (const r of reactions) {
    const parts = partsOf(r);
    for (const p of parts) {
      const k = keyOf(p);
      if (p.stoichiometry > 0 || r.reversible) produced.set(k, (produced.get(k) ?? 0) + 1);
      const set = neighbors.get(k) ?? new Set<string>();
      for (const q of parts) if (q !== p) set.add(keyOf(q));
      neighbors.set(k, set);
    }
  }
  const all = [...neighbors.keys()];
  let roots = all.filter((k) => !produced.has(k));
  if (!roots.length) roots = all.sort((a, b) => (neighbors.get(b)?.size ?? 0) - (neighbors.get(a)?.size ?? 0)).slice(0, 1);
  const dist = new Map<string, number>(roots.map((k) => [k, 0]));
  const queue = [...roots];
  while (queue.length) {
    const k = queue.shift()!;
    for (const n of neighbors.get(k) ?? []) {
      if (!dist.has(n)) {
        dist.set(n, dist.get(k)! + 1);
        queue.push(n);
      }
    }
  }
  const avg = (ks: string[]) => (ks.length ? ks.reduce((a, k) => a + (dist.get(k) ?? 99), 0) / ks.length : 99);
  const flip = new Set<string>();
  for (const r of reactions) {
    if (!r.reversible) continue;
    const parts = partsOf(r);
    const subs = avg(parts.filter((p) => p.stoichiometry < 0).map(keyOf));
    const prods = avg(parts.filter((p) => p.stoichiometry > 0).map(keyOf));
    if (prods < subs) flip.add(r.id);
  }
  return flip;
}

export const ELK_OPTIONS: Record<string, string> = {
  "elk.algorithm": "layered",
  "elk.direction": "DOWN",
  "elk.edgeRouting": "POLYLINE",
  "elk.layered.crossingMinimization.strategy": "LAYER_SWEEP",
  "elk.layered.crossingMinimization.greedySwitch.type": "TWO_SIDED",
  "elk.layered.thoroughness": "30",
  "elk.layered.nodePlacement.strategy": "NETWORK_SIMPLEX",
  "elk.layered.cycleBreaking.strategy": "GREEDY",
  "elk.spacing.nodeNode": "16",
  "elk.layered.spacing.nodeNodeBetweenLayers": "26",
  "elk.spacing.edgeNode": "10",
  "elk.separateConnectedComponents": "true",
  "elk.spacing.componentComponent": "40",
  "elk.aspectRatio": "1.6",
};

type ElkLike = { layout: (g: ElkNode) => Promise<ElkNode> };

/** Node centre positions from ELK. */
export async function elkPositions(graph: MapGraph, elk: ElkLike, extra: Record<string, string> = {}): Promise<Map<string, { x: number; y: number }>> {
  const res = await elk.layout({
    id: "root",
    layoutOptions: { ...ELK_OPTIONS, ...extra },
    children: graph.nodes.map((n) => ({ id: n.id, width: n.width, height: n.height })),
    edges: graph.edges.map((e) => ({ id: e.id, sources: [e.source], targets: [e.target] })),
  });
  const reactionIds = new Set(graph.nodes.filter((n) => n.kind === "reaction").map((n) => n.id));
  const out = new Map<string, { x: number; y: number }>();
  for (const c of res.children ?? []) {
    // A reaction's box holds its dot at the left and its labels to the right of it.
    const x = reactionIds.has(c.id) ? (c.x ?? 0) + 6 : (c.x ?? 0) + (c.width ?? 0) / 2;
    out.set(c.id, { x, y: (c.y ?? 0) + (c.height ?? 0) / 2 });
  }
  return out;
}

/** Straight-line edge crossings, for comparing layouts. */
export function countCrossings(graph: MapGraph, pos: Map<string, { x: number; y: number }>): number {
  const segs = graph.edges.map((e) => [pos.get(e.source)!, pos.get(e.target)!, e.source, e.target] as const);
  const ccw = (a: { x: number; y: number }, b: { x: number; y: number }, c: { x: number; y: number }) =>
    (c.y - a.y) * (b.x - a.x) > (b.y - a.y) * (c.x - a.x);
  let n = 0;
  for (let i = 0; i < segs.length; i++) {
    for (let j = i + 1; j < segs.length; j++) {
      const [a, b, as, at] = segs[i];
      const [c, d, cs, ct] = segs[j];
      if (as === cs || as === ct || at === cs || at === ct) continue;
      if (ccw(a, c, d) !== ccw(b, c, d) && ccw(a, b, c) !== ccw(a, b, d)) n++;
    }
  }
  return n;
}
