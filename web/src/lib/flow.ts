/**
 * The flow map: which metabolic pathways feed which. Pathway A feeds pathway B when A makes a
 * metabolite that B uses. Cofactors and hub metabolites are left out, and only each pathway's
 * strongest links are kept, so the picture stays readable. Laid out in layers with ELK, which
 * keeps edge crossings low and routes lines around the boxes.
 */
import ELK, { type ElkExtendedEdge, type ElkNode } from "elkjs/lib/elk.bundled.js";
import { unstable_cache } from "next/cache";
import { cachedQuery, query } from "./db";
import { isCurrency } from "./domain";
import { listPathways } from "./data";
import { flowLabel, FLOW_CHAR_W, type FlowLayout } from "./flow-label";
import { groupOf, networkClusters } from "./grouping";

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
  /** Orthogonal route as a list of points. Empty for links between boxes, which are drawn bundled. */
  points: { x: number; y: number }[];
  between?: boolean;
}

/** All links from one box to another, drawn as one arrow. */
export interface FlowBundle {
  id: string;
  source: string;
  target: string;
  count: number;
  points: { x: number; y: number }[];
}

export interface FlowGroup {
  id: string;
  name: string;
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface Flow {
  nodes: FlowNode[];
  edges: FlowEdge[];
  groups: FlowGroup[];
  bundles: FlowBundle[];
  width: number;
  height: number;
  crossings: number;
}

export type FlowDetail = "backbone" | "more";

export type { FlowLayout } from "./flow-label";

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
  const rows = (await cachedQuery(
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

/**
 * Laying out the flow map takes one to three seconds (the database query, then ELK), which made the
 * Flow tab feel stuck. Each layout is kept in Next's shared data cache, so it survives cold starts
 * and is shared by every server instance; after a day the old copy is still served while a fresh
 * one is built in the background. The cache key includes when the data was last imported, so a
 * Sync data run starts fresh layouts (the "Warm the flow map" workflow then builds them). The
 * in-memory map in front saves the cache read on a warm server.
 */
const sharedFlow = (version: string) =>
  unstable_cache((detail: FlowDetail, layout: FlowLayout) => buildFlow(detail, layout), ["flow-map-v2", version], {
    revalidate: 24 * 60 * 60,
    tags: ["flow"],
  });

/** When the data was last imported. Also cached (checked again at most every 5 minutes, in the background) so a saved map needs no database call. */
const VERSION_TTL = 5 * 60;
const dataVersion = unstable_cache(
  async (): Promise<string> => {
    const rows = (await query(`SELECT max(imported_at)::text AS v FROM source`)) as { v: string | null }[];
    return rows[0]?.v ?? "none";
  },
  ["flow-data-version"],
  { revalidate: VERSION_TTL, tags: ["flow"] },
);

export function getFlow(detail: FlowDetail = "backbone", layout: FlowLayout = "flat"): Promise<Flow> {
  const key = `${detail}:${layout}`;
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < TTL) return hit.flow;
  const flow = dataVersion()
    .then((version) => sharedFlow(version)(detail, layout))
    .catch((e: unknown) => {
      // Outside a Next server (scripts, tests) there is no data cache: build directly.
      if (e instanceof Error && /incrementalCache|static generation store/i.test(e.message)) return buildFlow(detail, layout);
      throw e;
    });
  cache.set(key, { at: Date.now(), flow });
  flow.catch(() => cache.delete(key));
  return flow;
}

const LAYOUT_OPTIONS: Record<string, string> = {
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
};

const route = (e: ElkExtendedEdge, ox = 0, oy = 0) => {
  const sec = e.sections?.[0];
  return sec ? [sec.startPoint, ...(sec.bendPoints ?? []), sec.endPoint].map((q) => ({ x: q.x + ox, y: q.y + oy })) : [];
};

/**
 * Two levels: each group is laid out on its own (only the links inside it), then the group boxes
 * are laid out as one graph whose links are bundles of all pathway links between two boxes. That
 * keeps familiar groups while avoiding the tangle of routing every link across boxes.
 */
async function buildTwoLevel(detail: FlowDetail, by: "class" | "process" | "neighborhood"): Promise<Flow> {
  const { edges, pathways } = await flowEdges(detail);
  const linked = new Set(edges.flatMap((e) => [e.source, e.target]));
  const nodes = pathways.filter((p) => linked.has(p.id));
  const clusters = by === "neighborhood" ? networkClusters(nodes, edges.map((e) => ({ ...e, shared: e.weight }))) : null;
  const gOf = (p: (typeof nodes)[number]) =>
    clusters
      ? clusters.get(p.id)
        ? { ...clusters.get(p.id)!, order: 0 }
        : { id: "loose", name: "Smaller links", order: 1 }
      : groupOf({ ...p, cluster: null }, by as "class" | "process");
  const groupId = new Map(nodes.map((p) => [p.id, gOf(p)]));
  const members = new Map<string, typeof nodes>();
  for (const p of nodes) members.set(groupId.get(p.id)!.id, [...(members.get(groupId.get(p.id)!.id) ?? []), p]);

  const elk = new ELK();
  const PAD_TOP = 34;
  const PAD = 16;
  const inner = new Map<string, { w: number; h: number; pos: Map<string, { x: number; y: number; w: number; h: number }>; routes: Map<number, { x: number; y: number }[]> }>();
  await Promise.all(
    [...members].map(async ([gid, ps]) => {
      const ids = new Set(ps.map((p) => p.id));
      const local = edges.map((e, i) => ({ e, i })).filter(({ e }) => ids.has(e.source) && ids.has(e.target));
      const g: ElkNode = await elk.layout({
        id: gid,
        layoutOptions: { ...LAYOUT_OPTIONS, "elk.aspectRatio": "1.6" },
        children: ps.map((p) => {
          const lines = flowLabel(p.name);
          return { id: p.id, width: Math.max(...lines.map((l) => l.length)) * FLOW_CHAR_W + 22, height: lines.length * 14 + 16 };
        }),
        edges: local.map(({ i, e }) => ({ id: `e${i}`, sources: [e.source], targets: [e.target] })),
      });
      inner.set(gid, {
        w: (g.width ?? 0) + PAD * 2,
        h: (g.height ?? 0) + PAD_TOP + PAD,
        pos: new Map((g.children ?? []).map((c) => [c.id, { x: c.x ?? 0, y: c.y ?? 0, w: c.width ?? 0, h: c.height ?? 0 }])),
        routes: new Map(((g.edges ?? []) as ElkExtendedEdge[]).map((e) => [Number(e.id.slice(1)), route(e)])),
      });
    }),
  );

  // Bundle the links between boxes, one arrow per direction that carries more.
  const pair = new Map<string, number>();
  for (const e of edges) {
    const a = groupId.get(e.source)!.id;
    const b = groupId.get(e.target)!.id;
    if (a !== b) pair.set(`${a}>${b}`, (pair.get(`${a}>${b}`) ?? 0) + 1);
  }
  const bundles = [...pair]
    .map(([k, count]) => {
      const [source, target] = k.split(">");
      return { source, target, count, back: pair.get(`${target}>${source}`) ?? 0 };
    })
    .filter((b) => b.count > b.back || (b.count === b.back && b.source < b.target))
    .map((b) => ({ ...b, count: b.count + b.back }));

  const outer: ElkNode = await elk.layout({
    id: "root",
    layoutOptions: {
      ...LAYOUT_OPTIONS,
      "elk.direction": "RIGHT",
      "elk.layered.mergeEdges": "false",
      "elk.layered.spacing.nodeNodeBetweenLayers": "90",
      "elk.spacing.nodeNode": "40",
    },
    children: [...inner].map(([gid, b]) => ({ id: gid, width: b.w, height: b.h })),
    edges: bundles.map((b, i) => ({ id: `b${i}`, sources: [b.source], targets: [b.target] })),
  });

  const groups: FlowGroup[] = [];
  const pos = new Map<string, { x: number; y: number; w: number; h: number }>();
  const routes = new Map<number, { x: number; y: number }[]>();
  for (const c of outer.children ?? []) {
    const b = inner.get(c.id)!;
    const ox = (c.x ?? 0) + PAD;
    const oy = (c.y ?? 0) + PAD_TOP;
    const name = members.get(c.id)!.length ? gOf(members.get(c.id)![0]).name : c.id;
    groups.push({ id: c.id, name, x: c.x ?? 0, y: c.y ?? 0, w: b.w, h: b.h });
    for (const [id, q] of b.pos) pos.set(id, { ...q, x: q.x + ox, y: q.y + oy });
    for (const [i, pts] of b.routes) routes.set(i, pts.map((q) => ({ x: q.x + ox, y: q.y + oy })));
  }
  const outBundles: FlowBundle[] = ((outer.edges ?? []) as ElkExtendedEdge[]).map((e) => {
    const b = bundles[Number(e.id.slice(1))];
    return { id: e.id, source: b.source, target: b.target, count: b.count, points: route(e) };
  });
  const flowEdgesOut: FlowEdge[] = edges.map((e, i) => ({
    id: `e${i}`,
    source: e.source,
    target: e.target,
    weight: e.weight,
    examples: e.examples,
    points: routes.get(i) ?? [],
    between: !routes.has(i),
  }));
  return {
    width: outer.width ?? 0,
    height: outer.height ?? 0,
    crossings: countCrossings([...flowEdgesOut.filter((e) => !e.between), ...outBundles.map((b) => ({ ...b, weight: 0, examples: [] }))]),
    groups,
    bundles: outBundles,
    nodes: nodes.map((p) => ({
      id: p.id,
      name: p.name,
      reactions: p.reactions,
      gapReactions: p.gapReactions,
      group: groupId.get(p.id)!.name,
      ...pos.get(p.id)!,
    })),
    edges: flowEdgesOut,
  };
}

async function buildFlow(detail: FlowDetail, layout: FlowLayout): Promise<Flow> {
  if (layout !== "flat") return buildTwoLevel(detail, layout);
  const { edges, pathways } = await flowEdges(detail);
  const linked = new Set(edges.flatMap((e) => [e.source, e.target]));
  const nodes = pathways.filter((p) => linked.has(p.id));
  const leaf = (p: (typeof nodes)[number]): ElkNode => {
    const lines = flowLabel(p.name);
    return { id: p.id, width: Math.max(...lines.map((l) => l.length)) * FLOW_CHAR_W + 22, height: lines.length * 14 + 16 };
  };

  const children = nodes.map(leaf);

  const elk = new ELK();
  const input: ElkNode = {
    id: "root",
    layoutOptions: LAYOUT_OPTIONS,
    children,
    edges: edges.map((e, i) => ({ id: `e${i}`, sources: [e.source], targets: [e.target] })),
  };
  const graph: ElkNode = await elk.layout(input);

  const pos = new Map((graph.children ?? []).map((c) => [c.id, { x: c.x ?? 0, y: c.y ?? 0, w: c.width ?? 0, h: c.height ?? 0 }]));
  const routed = new Map(((graph.edges ?? []) as ElkExtendedEdge[]).map((e) => [e.id, route(e)]));

  const flowEdgesOut: FlowEdge[] = edges.map((e, i) => ({
    id: `e${i}`,
    source: e.source,
    target: e.target,
    weight: e.weight,
    examples: e.examples,
    points: routed.get(`e${i}`) ?? [],
  }));
  return {
    width: graph.width ?? 0,
    height: graph.height ?? 0,
    crossings: countCrossings(flowEdgesOut),
    groups: [],
    bundles: [],
    nodes: nodes.map((p) => {
      const c = pos.get(p.id)!;
      return {
        id: p.id,
        name: p.name,
        reactions: p.reactions,
        gapReactions: p.gapReactions,
        group: groupOf({ ...p, cluster: null }, "process").name,
        ...c,
      };
    }),
    edges: flowEdgesOut,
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

export interface FlowNeighbour {
  id: string;
  name: string;
  /** A few of the metabolites that pass between the two pathways. */
  examples: string[];
  /** How strong the link is (more shared, specific metabolites is stronger). */
  weight: number;
}

let neighbourCache: { at: number; edges: Promise<Awaited<ReturnType<typeof flowEdges>>> } | null = null;

/**
 * What feeds a pathway and what it feeds, as text, for pathway pages and for people who can't
 * use the flow map. Uses the same links as the flow map's "More links" view.
 */
export async function pathwayFlowNeighbours(id: string): Promise<{ fedBy: FlowNeighbour[]; feeds: FlowNeighbour[] }> {
  if (!neighbourCache || Date.now() - neighbourCache.at > TTL) {
    neighbourCache = { at: Date.now(), edges: flowEdges("more", { strict: false }) };
  }
  let data: Awaited<ReturnType<typeof flowEdges>>;
  try {
    data = await neighbourCache.edges;
  } catch (e) {
    neighbourCache = null;
    throw e;
  }
  const names = new Map(data.pathways.map((p) => [p.id, p.name]));
  const pick = (list: typeof data.edges, end: "source" | "target") =>
    list
      .sort((a, b) => b.weight - a.weight)
      .map((e) => ({ id: e[end], name: names.get(e[end]) ?? e[end], examples: e.examples.slice(0, 3), weight: e.weight }));
  return {
    fedBy: pick(data.edges.filter((e) => e.target === id), "source"),
    feeds: pick(data.edges.filter((e) => e.source === id), "target"),
  };
}

/** A link drawn at the edge of a pathway map to a neighbouring pathway, beside the metabolites they share. */
export interface MapExit {
  id: string;
  name: string;
  /** "feeds": this pathway's output goes there; "fedBy": it comes from there. */
  direction: "feeds" | "fedBy";
  /** Up to two metabolites on this map that the neighbour also uses, most telling first. */
  via: { molecule_id: string; compartment_id: string; name: string }[];
}

/**
 * The strongest neighbouring pathways (by the flow map's link strength) and the metabolites on
 * this pathway's map where an exit to each should be drawn. Hub metabolites are skipped.
 */
export async function pathwayMapExits(
  id: string,
  flow: { fedBy: FlowNeighbour[]; feeds: FlowNeighbour[] },
  limit = 3,
): Promise<MapExit[]> {
  const ranked = [
    ...flow.feeds.map((n) => ({ ...n, direction: "feeds" as const })),
    ...flow.fedBy.map((n) => ({ ...n, direction: "fedBy" as const })),
  ].sort((a, b) => b.weight - a.weight);
  const top: typeof ranked = [];
  for (const n of ranked) if (n.id !== id && !top.some((t) => t.id === n.id) && top.length < limit) top.push(n);
  if (!top.length) return [];
  const rows = (await query(
    `SELECT pr2.pathway_id, rp.molecule_id, rp.compartment_id, m.name,
            bool_or(rp2.compartment_id = rp.compartment_id) AS same_place,
            count(DISTINCT pr2.reaction_id)::int AS n
       FROM pathway_reaction pr
       JOIN reaction_participant rp ON rp.reaction_id = pr.reaction_id
       JOIN reaction_participant rp2 ON rp2.molecule_id = rp.molecule_id
       JOIN pathway_reaction pr2 ON pr2.reaction_id = rp2.reaction_id
       JOIN molecule m ON m.id = rp.molecule_id
      WHERE pr.pathway_id = $1 AND pr2.pathway_id = ANY($2::text[])
      GROUP BY pr2.pathway_id, rp.molecule_id, rp.compartment_id, m.name`,
    [id, top.map((t) => t.id)],
  )) as { pathway_id: string; molecule_id: string; compartment_id: string; name: string; same_place: boolean; n: number }[];
  return top.map((t) => {
    const named = new Set(t.examples.map((e) => e.toLowerCase()));
    const via = rows
      .filter((r) => r.pathway_id === t.id && !isCurrency(r.name))
      .sort(
        (a, b) =>
          Number(named.has(b.name.toLowerCase())) - Number(named.has(a.name.toLowerCase())) ||
          Number(b.same_place) - Number(a.same_place) ||
          Number(b.n) - Number(a.n) ||
          a.name.localeCompare(b.name),
      );
    const seen = new Set<string>();
    const picked: MapExit["via"] = [];
    for (const r of via) {
      if (seen.has(r.molecule_id) || picked.length >= 2) continue;
      seen.add(r.molecule_id);
      picked.push({ molecule_id: r.molecule_id, compartment_id: r.compartment_id, name: r.name });
    }
    return { id: t.id, name: t.name, direction: t.direction, via: picked };
  });
}
