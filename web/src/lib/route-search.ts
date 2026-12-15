/**
 * "How does the body get from A to B?": shortest routes on the reaction network.
 *
 * Pure graph code with no database access, so it can be tested on its own (see lib/routes.ts for
 * the loader). Nodes are a molecule in one compartment ("MAM01965@c"). A reaction links each of its
 * main substrates to each of its main products, both ways when it's reversible.
 *
 * Shortcuts are the classic problem: any route can jump through water, ATP or glutamate. So:
 * - Currency molecules (ATP, NADH, water, CoA… the same list maps use to hide cofactors) are
 *   never steps on a route, unless the reader asks for one of them.
 * - A step into a busy molecule costs more, after Croes et al. (2006, J Mol Biol 356:225, "Inferring
 *   meaningful pathways in weighted metabolic networks"): a route through glutamate costs more than
 *   one through glucose 6-phosphate. We use log2 of the reaction count, not the count itself, so
 *   long textbook routes aren't beaten by short detours through obscure molecules.
 * - Substrates are paired with products by formula (see mainPairs), a stand-in for atom mapping.
 * - Steps on a pathway's main route (B3) and steps backed by papers cost less (RouteReactionInfo.weight).
 * - A transport reaction only moves the molecules it carries (A outside → A inside). It never
 *   links two different molecules, which antiporters would otherwise do.
 * - Lumped bookkeeping reactions (pool, biomass, exchange, "artificial") and reactions with many
 *   main participants are left out.
 */

/**
 * Helper molecules that maps hide but routes may still pass through, because they are real
 * crossroads: glucose → fat or cholesterol goes through acetyl-CoA. Their busyness still costs.
 */
export const ROUTE_THROUGH = new Set(["acetyl-coa"]);

export interface RouteParticipant {
  reaction_id: string;
  molecule_id: string;
  compartment_id: string;
  stoichiometry: number;
  name: string;
  formula?: string | null;
}

export interface RouteReactionInfo {
  id: string;
  reversible: boolean;
  /** has an accepted enzyme (gene) or happens on its own */
  hasEnzyme: boolean;
  /** pool/exchange/artificial reactions: never used */
  excluded?: boolean;
  /**
   * Multiplies the step's cost: below 1 for well-established steps (on a pathway's main route,
   * backed by papers), so routes follow the textbook backbone rather than any short detour.
   */
  weight?: number;
}

export interface RouteEdge {
  to: string;
  reactions: string[];
  transport: boolean;
  cost: number;
  /** Cost when `to` is the end of the route: its busyness says nothing about the route. */
  endCost: number;
}

export interface RouteGraph {
  adj: Map<string, RouteEdge[]>;
  /** molecule id → reactions it takes part in (chemistry only, all compartments) */
  degree: Map<string, number>;
  names: Map<string, string>;
  /** molecule id → compartments it's found in */
  compartments: Map<string, Set<string>>;
  hubs: Set<string>;
}

export interface FoundRoute {
  /** node keys "molecule@compartment", from first to last */
  nodes: string[];
  steps: { from: string; to: string; reactions: string[]; transport: boolean }[];
  cost: number;
}

/** A reaction with more main substrates or products than this is a lumped "pool" reaction. */
export const MAX_SIDE = 4;
/** Moving a molecule between compartments: cheap, but not free, so routes don't hop for nothing. */
export const TRANSPORT_COST = 3;
/** Base cost of a chemical step, before the molecule's busyness is added. */
export const STEP_COST = 2;
/** Extra cost of a step whose reaction has no known enzyme (an orphan reaction). */
export const ORPHAN_COST = 10;
/** Longest route searched, in steps. Glucose → lactate is 10. */
export const MAX_STEPS = 40;

/** Cost of one chemical step into a molecule taking part in `degree` reactions. */
export function stepCost(degree: number, r: RouteReactionInfo): number {
  return (STEP_COST + Math.log2(1 + degree)) * (r.weight ?? 1) + (r.hasEnzyme ? 0 : ORPHAN_COST);
}

/** Heavy-atom counts from a formula such as "C6H12O6" (hydrogen ignored). */
export type Atoms = Map<string, number>;

export function heavyAtoms(formula: string | null | undefined): Atoms | null {
  if (!formula) return null;
  const atoms = new Map<string, number>();
  for (const [, el, n] of formula.matchAll(/([A-Z][a-z]?)(\d*)/g)) {
    if (el === "H") continue;
    atoms.set(el, (atoms.get(el) ?? 0) + (n ? Number(n) : 1));
  }
  return atoms.size ? atoms : null;
}

/**
 * Share of heavy atoms two formulas have in common, 0 to 1, out of the larger molecule (or, with
 * `contained`, out of the smaller one: how much of it fits inside the other). Null when unknown.
 */
export function formulaSimilarity(a: string | Atoms | null | undefined, b: string | Atoms | null | undefined, contained = false): number | null {
  const x = typeof a === "string" || a == null ? heavyAtoms(a) : a;
  const y = typeof b === "string" || b == null ? heavyAtoms(b) : b;
  if (!x || !y) return null;
  let shared = 0;
  let ta = 0;
  let tb = 0;
  for (const [el, n] of x) {
    ta += n;
    shared += Math.min(n, y.get(el) ?? 0);
  }
  for (const n of y.values()) tb += n;
  return shared / (contained ? Math.min(ta, tb) : Math.max(ta, tb));
}

/**
 * A molecule's atoms without a helper it carries. Oleoyl-CoA + cholesterol → cholesteryl oleate + CoA:
 * the CoA leaves, so oleoyl-CoA is compared as its oleoyl part, and cholesterol (not the much
 * bigger oleoyl-CoA) pairs with the ester. Returns the atoms unchanged if the helper doesn't fit.
 */
export function withoutHelper(atoms: Atoms | null, helper: Atoms | null): Atoms | null {
  if (!atoms || !helper) return atoms;
  const out = new Map(atoms);
  for (const [el, n] of helper) {
    const left = (out.get(el) ?? 0) - n;
    if (left < 0) return atoms;
    if (left) out.set(el, left);
    else out.delete(el);
  }
  return out.size ? out : atoms;
}

/** A leftover pairs only with a partner that holds at least this share of its heavy atoms. */
export const MIN_LEFTOVER_CONTAINED = 0.6;

/** Joining substrates that match the product as well as the best one (within this) all lead to it. */
export const TIE_SLACK = 0.01;

/**
 * Which substrate becomes which product, for a reaction run in this direction. Without atom
 * mappings, pair molecules by formula, one to one, most similar first: in a transamination
 * (3-phosphohydroxypyruvate + glutamate → phosphoserine + 2-oxoglutarate) the amino acids pair up
 * and the keto acids pair up, so no route jumps from the pathway into glutamate.
 *
 * Unequal sides:
 * - A split (HMG-CoA → acetoacetate + acetyl-CoA): leftover products pair with the substrate that
 *   holds them, so both pieces can be reached.
 * - A join (cholesterol + palmitoyl-CoA → cholesteryl ester): a leftover substrate does not lead to
 *   the product. Otherwise a route could enter the ester from the fatty acid and leave it as
 *   cholesterol, a shortcut no atom takes. Substrates that tie with the best match are kept
 *   (GAP and DHAP both make fructose 1,6-bisphosphate).
 * Unknown formulas keep every pairing.
 */
export function mainPairs<T extends { molecule_id: string; formula?: string | Atoms | null }>(subs: T[], prods: T[]): [T, T][] {
  const all: { i: number; j: number; v: number | null; c: number }[] = [];
  subs.forEach((s, i) =>
    prods.forEach((p, j) => {
      if (s.molecule_id !== p.molecule_id)
        all.push({ i, j, v: formulaSimilarity(s.formula, p.formula), c: formulaSimilarity(s.formula, p.formula, true) ?? 0 });
    }),
  );
  if (all.some((x) => x.v === null)) return all.map((x) => [subs[x.i], prods[x.j]]);
  all.sort((a, b) => b.v! - a.v!);
  const usedS = new Set<number>();
  const usedP = new Map<number, number>(); // product → similarity of its match
  const out: [T, T][] = [];
  for (const x of all) {
    if (usedS.has(x.i) || usedP.has(x.j)) continue;
    usedS.add(x.i);
    usedP.set(x.j, x.v!);
    out.push([subs[x.i], prods[x.j]]);
  }
  if (prods.length > subs.length) {
    for (const x of [...all].sort((a, b) => b.c - a.c)) {
      if (usedP.has(x.j) || x.c < MIN_LEFTOVER_CONTAINED) continue;
      usedP.set(x.j, x.v!);
      out.push([subs[x.i], prods[x.j]]);
    }
  } else if (subs.length > prods.length) {
    for (const x of all) {
      if (usedS.has(x.i) || x.v! < usedP.get(x.j)! - TIE_SLACK) continue;
      usedS.add(x.i);
      out.push([subs[x.i], prods[x.j]]);
    }
  }
  return out;
}

export const nodeKey = (moleculeId: string, compartment: string) => `${moleculeId}@${compartment}`;
export const moleculeOf = (key: string) => key.slice(0, key.lastIndexOf("@"));
export const compartmentOf = (key: string) => key.slice(key.lastIndexOf("@") + 1);

export function buildRouteGraph(
  participants: RouteParticipant[],
  reactions: RouteReactionInfo[],
  isHubName: (name: string) => boolean,
): RouteGraph {
  const info = new Map(reactions.map((r) => [r.id, r]));
  const byReaction = new Map<string, RouteParticipant[]>();
  const names = new Map<string, string>();
  const compartments = new Map<string, Set<string>>();
  const hubs = new Set<string>();
  for (const p of participants) {
    names.set(p.molecule_id, p.name);
    if (!compartments.has(p.molecule_id)) compartments.set(p.molecule_id, new Set());
    compartments.get(p.molecule_id)!.add(p.compartment_id);
    // Pools ("ceramide pool") are bookkeeping lumps of many molecules, not one you can pass through.
    if (isHubName(p.name) || /\bpool\b/i.test(p.name)) hubs.add(p.molecule_id);
    const list = byReaction.get(p.reaction_id);
    if (list) list.push(p);
    else byReaction.set(p.reaction_id, [p]);
  }

  // Raw links first; costs need the degrees, which need all links.
  type Link = { from: string; to: string; reaction: string; transport: boolean };
  const links: Link[] = [];
  const touches = new Map<string, Set<string>>();
  const touch = (m: string, r: string) => {
    if (!touches.has(m)) touches.set(m, new Set());
    touches.get(m)!.add(r);
  };
  for (const [rid, parts] of byReaction) {
    const r = info.get(rid);
    if (!r || r.excluded) continue;
    const subs = parts.filter((p) => p.stoichiometry < 0);
    const prods = parts.filter((p) => p.stoichiometry > 0);
    const add = (from: string, to: string, transport: boolean, both = r.reversible) => {
      links.push({ from, to, reaction: rid, transport });
      if (both) links.push({ from: to, to: from, reaction: rid, transport });
    };
    // Transport: the same molecule on both sides in different compartments.
    const moved = subs.filter((s) => prods.some((p) => p.molecule_id === s.molecule_id && p.compartment_id !== s.compartment_id));
    if (moved.length) {
      for (const s of moved) {
        if (hubs.has(s.molecule_id)) continue;
        for (const p of prods) if (p.molecule_id === s.molecule_id && p.compartment_id !== s.compartment_id) {
          add(nodeKey(s.molecule_id, s.compartment_id), nodeKey(p.molecule_id, p.compartment_id), true);
        }
      }
      continue;
    }
    const mainSubs = subs.filter((p) => !hubs.has(p.molecule_id));
    const mainProds = prods.filter((p) => !hubs.has(p.molecule_id));
    if (!mainSubs.length || !mainProds.length || mainSubs.length > MAX_SIDE || mainProds.length > MAX_SIDE) continue;
    // Compare each molecule without the helpers (CoA, ATP…) that leave or join on the other side.
    const helpers = (side: RouteParticipant[]) => side.filter((p) => hubs.has(p.molecule_id)).map((p) => heavyAtoms(p.formula));
    const strip = (ps: RouteParticipant[], other: RouteParticipant[]) =>
      ps.map((p) => ({ ...p, formula: helpers(other).reduce((a, h) => withoutHelper(a, h), heavyAtoms(p.formula)) }));
    const subsA = strip(mainSubs, prods);
    const prodsA = strip(mainProds, subs);
    const key = (p: { molecule_id: string; compartment_id: string }) => nodeKey(p.molecule_id, p.compartment_id);
    for (const [s, p] of mainPairs(subsA, prodsA)) add(key(s), key(p), false, false);
    if (r.reversible) for (const [p, s] of mainPairs(prodsA, subsA)) add(key(p), key(s), false, false);
    for (const p of [...mainSubs, ...mainProds]) touch(p.molecule_id, rid);
  }
  const degree = new Map([...touches].map(([m, rs]) => [m, rs.size]));

  // Merge parallel reactions (isozymes, duplicates) into one edge; its cost is the cheapest one's.
  const merged = new Map<string, Map<string, RouteEdge>>();
  for (const l of links) {
    const r = info.get(l.reaction)!;
    const cost = l.transport ? TRANSPORT_COST : stepCost(degree.get(moleculeOf(l.to)) ?? 1, r);
    const endCost = l.transport ? TRANSPORT_COST : stepCost(1, r);
    let out = merged.get(l.from);
    if (!out) merged.set(l.from, (out = new Map()));
    const e = out.get(l.to);
    if (!e) out.set(l.to, { to: l.to, reactions: [l.reaction], transport: l.transport, cost, endCost });
    else {
      if (!e.reactions.includes(l.reaction)) e.reactions.push(l.reaction);
      e.cost = Math.min(e.cost, cost);
      e.endCost = Math.min(e.endCost, endCost);
    }
  }
  const adj = new Map([...merged].map(([k, m]) => [k, [...m.values()]]));
  return { adj, degree, names, compartments, hubs };
}

/** Binary min-heap keyed by cost. */
class Heap<T> {
  private items: { k: number; v: T }[] = [];
  get size() {
    return this.items.length;
  }
  push(k: number, v: T) {
    const a = this.items;
    a.push({ k, v });
    let i = a.length - 1;
    while (i > 0) {
      const p = (i - 1) >> 1;
      if (a[p].k <= a[i].k) break;
      [a[p], a[i]] = [a[i], a[p]];
      i = p;
    }
  }
  pop(): { k: number; v: T } | undefined {
    const a = this.items;
    if (!a.length) return undefined;
    const top = a[0];
    const last = a.pop()!;
    if (a.length) {
      a[0] = last;
      let i = 0;
      for (;;) {
        const l = 2 * i + 1;
        const r = l + 1;
        let m = i;
        if (l < a.length && a[l].k < a[m].k) m = l;
        if (r < a.length && a[r].k < a[m].k) m = r;
        if (m === i) break;
        [a[m], a[i]] = [a[i], a[m]];
        i = m;
      }
    }
    return top;
  }
}

interface Path {
  nodes: string[];
  cost: number;
}

/**
 * Cheapest path from any of `sources` to any of `targets`, avoiding banned nodes and edges.
 * Edges are keyed "from>to".
 */
function dijkstra(
  g: RouteGraph,
  sources: string[],
  targets: Set<string>,
  bannedNodes: Set<string>,
  bannedEdges: Set<string>,
  startCost = 0,
  startSteps = 0,
): Path | null {
  const dist = new Map<string, number>();
  const steps = new Map<string, number>();
  const prev = new Map<string, string | null>();
  const heap = new Heap<string>();
  for (const s of sources) {
    if (bannedNodes.has(s)) continue;
    dist.set(s, startCost);
    steps.set(s, startSteps);
    prev.set(s, null);
    heap.push(startCost, s);
  }
  while (heap.size) {
    const { k, v } = heap.pop()!;
    if (k > (dist.get(v) ?? Infinity)) continue;
    if (targets.has(v)) {
      const nodes: string[] = [];
      for (let n: string | null = v; n; n = prev.get(n) ?? null) nodes.push(n);
      return { nodes: nodes.reverse(), cost: k };
    }
    const n = steps.get(v)!;
    if (n >= MAX_STEPS) continue;
    for (const e of g.adj.get(v) ?? []) {
      if (bannedNodes.has(e.to) || bannedEdges.has(`${v}>${e.to}`)) continue;
      const c = k + (targets.has(e.to) ? e.endCost : e.cost);
      if (c < (dist.get(e.to) ?? Infinity)) {
        dist.set(e.to, c);
        steps.set(e.to, n + 1);
        prev.set(e.to, v);
        heap.push(c, e.to);
      }
    }
  }
  return null;
}

function edgeOf(g: RouteGraph, from: string, to: string): RouteEdge | undefined {
  return g.adj.get(from)?.find((e) => e.to === to);
}

function pathCost(g: RouteGraph, nodes: string[], targets: Set<string>): number {
  let c = 0;
  for (let i = 1; i < nodes.length; i++) {
    const e = edgeOf(g, nodes[i - 1], nodes[i])!;
    c += targets.has(nodes[i]) ? e.endCost : e.cost;
  }
  return c;
}

/** Same chemistry, ignoring which compartment each step happens in. */
function chemistryKey(nodes: string[]): string {
  const ms: string[] = [];
  for (const n of nodes) {
    const m = moleculeOf(n);
    if (ms[ms.length - 1] !== m) ms.push(m);
  }
  return ms.join(">");
}

/**
 * Up to `k` cheapest routes from molecule `fromId` to molecule `toId` (any compartments), using
 * Yen's k-shortest-paths algorithm. Routes that repeat the same chemistry in another compartment
 * are dropped, so the answers differ in what happens, not where.
 */
export function findRoutes(g: RouteGraph, fromId: string, toId: string, k = 3): FoundRoute[] {
  if (fromId === toId) return [];
  const sources = [...(g.compartments.get(fromId) ?? [])].map((c) => nodeKey(fromId, c)).filter((n) => g.adj.has(n));
  const targets = new Set([...(g.compartments.get(toId) ?? [])].map((c) => nodeKey(toId, c)));
  if (!sources.length || !targets.size) return [];

  const first = dijkstra(g, sources, targets, new Set(), new Set());
  if (!first) return [];
  const accepted: Path[] = [first];
  const candidates: Path[] = [];
  const seen = new Set([first.nodes.join(" ")]);
  const chem = new Set([chemistryKey(first.nodes)]);
  const unique: Path[] = [first];
  // Yen's algorithm; bounded so a query never runs away on a big network.
  for (let iter = 0; unique.length < k && iter < 40; iter++) {
    const last = accepted[accepted.length - 1];
    for (let i = 0; i < last.nodes.length - 1; i++) {
      const root = last.nodes.slice(0, i + 1);
      const bannedEdges = new Set<string>();
      for (const p of accepted) {
        if (p.nodes.length > i && p.nodes.slice(0, i + 1).join(" ") === root.join(" ")) bannedEdges.add(`${p.nodes[i]}>${p.nodes[i + 1]}`);
      }
      // Other start compartments are also off limits after the first node, so paths stay simple.
      const bannedNodes = new Set(root.slice(0, -1));
      if (i > 0) for (const s of sources) bannedNodes.add(s);
      const rootCost = pathCost(g, root, targets);
      const spur = dijkstra(g, [root[i]], targets, bannedNodes, bannedEdges, rootCost, i);
      if (!spur) continue;
      const nodes = [...root.slice(0, -1), ...spur.nodes];
      const key = nodes.join(" ");
      if (seen.has(key)) continue;
      seen.add(key);
      candidates.push({ nodes, cost: spur.cost });
    }
    if (!candidates.length) break;
    candidates.sort((a, b) => a.cost - b.cost || a.nodes.length - b.nodes.length);
    const next = candidates.shift()!;
    accepted.push(next);
    const ck = chemistryKey(next.nodes);
    if (!chem.has(ck)) {
      chem.add(ck);
      unique.push(next);
    }
  }

  return unique.map((p) => ({
    nodes: p.nodes,
    cost: p.cost,
    steps: p.nodes.slice(1).map((to, i) => {
      const e = edgeOf(g, p.nodes[i], to)!;
      return { from: p.nodes[i], to, reactions: e.reactions, transport: e.transport };
    }),
  }));
}
