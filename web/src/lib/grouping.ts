/**
 * Ways to group pathways on the overview map and the pathways list. Shared by server and client.
 */
import { COMPARTMENT_NAMES } from "./domain";

export type GroupingId = "process" | "class" | "compartment" | "network" | "progress";

export const GROUPINGS: { id: GroupingId; label: string; help: string; mapOnly?: boolean }[] = [
  { id: "process", label: "What it does", help: "Building molecules, breaking them down, making energy, signaling, and so on." },
  { id: "class", label: "Molecule type", help: "Carbohydrates, lipids, amino acids, and so on." },
  { id: "compartment", label: "Where in the cell", help: "The compartment where most of the pathway's reactions happen." },
  {
    id: "network",
    label: "Shared metabolites",
    help: "Clusters of pathways that pass the most metabolites between each other.",
    mapOnly: true,
  },
  { id: "progress", label: "Completeness", help: "How much of each pathway has a known enzyme and mapped chemistry." },
];

/** Pathway-list filters, in the order they're shown. */
export const FACETS: { id: GroupingId; param: string; label: string }[] = [
  { id: "class", param: "type", label: "Molecule type" },
  { id: "process", param: "does", label: "What it does" },
  { id: "compartment", param: "where", label: "Where in the cell" },
  { id: "progress", param: "done", label: "Completeness" },
];

export type FacetSelection = Partial<Record<GroupingId, string[]>>;

export function isGrouping(v: unknown): v is GroupingId {
  return GROUPINGS.some((g) => g.id === v);
}

export interface Groupable {
  id: string;
  name: string;
  kind: string;
  category: { id: string; name: string };
  compartment: string | null;
  reactions: number;
  gapReactions: number;
  /** Network cluster, only known on the overview map. */
  cluster?: { id: string; name: string } | null;
}

export interface Group {
  id: string;
  name: string;
  order: number;
}

/** Fraction of reactions with no open gap, 0..1. */
export function done(p: { reactions: number; gapReactions: number }): number {
  return p.reactions ? (p.reactions - p.gapReactions) / p.reactions : 1;
}

export function pct(p: { reactions: number; gapReactions: number }): number {
  return Math.round(done(p) * 100);
}

/** Completeness bands, used both for grouping and for filtering. */
export const PROGRESS_BANDS: { id: string; name: string; min: number; max: number }[] = [
  { id: "complete", name: "Complete", min: 100, max: 100 },
  { id: "75", name: "75–99% complete", min: 75, max: 99 },
  { id: "50", name: "50–74% complete", min: 50, max: 74 },
  { id: "25", name: "25–49% complete", min: 25, max: 49 },
  { id: "0", name: "Under 25% complete", min: 0, max: 24 },
];

export function bandOf(p: { reactions: number; gapReactions: number }) {
  const v = pct(p);
  return PROGRESS_BANDS.find((b) => v >= b.min && v <= b.max) ?? PROGRESS_BANDS[PROGRESS_BANDS.length - 1];
}

/** Ordered: the first match wins, so specific purposes come before generic "synthesis" or "degradation". */
const PROCESSES: { id: string; name: string; match: RegExp }[] = [
  {
    id: "energy",
    name: "Energy & central carbon",
    match: /glycolysis|tricarboxylic|oxidative phosphorylation|pentose phosphate|pyruvate metabolism|propanoate|butanoate|glyoxylate/i,
  },
  { id: "detox", name: "Detox & defense", match: /drug|xenobiotic|toluene|octane|ros detox|glutathione|hippurate|heme degradation/i },
  {
    id: "signaling",
    name: "Hormones & signaling",
    match: /androgen|estrogen|glucocorticoid|eicosanoid|prostaglandin|leukotriene|arachidonic|serotonin|insect hormone|vitamin d|retinol|vitamin a|inositol phosphate|phosphatidylinositol phosphate/i,
  },
  { id: "transport", name: "Shuttles & recycling", match: /shuttle|recycling|activation|dietary fiber/i },
  { id: "breakdown", name: "Breaking down", match: /degradation|oxidation|hydrolysis|catabolism/i },
  {
    id: "build",
    name: "Building",
    match: /biosynthesis|synthesis|elongation|desaturation|formation|assembly|modification|aminoacyl|urea cycle/i,
  },
];

const PROCESS_ORDER = ["energy", "build", "breakdown", "interconversion", "signaling", "detox", "transport", "membrane", "exchange", "other"];

export function processOf(name: string, kind: string): { id: string; name: string } {
  if (kind === "transport") return { id: "membrane", name: "Moving across membranes" };
  if (kind === "exchange") return { id: "exchange", name: "Exchange with the body" };
  if (kind === "other") return { id: "other", name: "Other" };
  const p = PROCESSES.find((x) => x.match.test(name));
  return p ? { id: p.id, name: p.name } : { id: "interconversion", name: "Interconversion & general metabolism" };
}

const CLASS_ORDER = [
  "carbohydrate",
  "energy",
  "lipid",
  "amino-acid",
  "nucleotide",
  "cofactor",
  "glycan",
  "protein",
  "xenobiotic",
  "transport",
  "exchange",
  "other",
];

const COMPARTMENT_ORDER = ["c", "m", "i", "x", "r", "g", "l", "n", "e"];

export function groupOf(p: Groupable, by: GroupingId): Group {
  switch (by) {
    case "process": {
      const g = processOf(p.name, p.kind);
      return { ...g, order: PROCESS_ORDER.indexOf(g.id) };
    }
    case "compartment": {
      const c = p.compartment ?? "";
      if (p.kind !== "metabolic" || !COMPARTMENT_NAMES[c]) return { id: "other", name: "Other", order: 99 };
      return { id: c, name: COMPARTMENT_NAMES[c], order: COMPARTMENT_ORDER.indexOf(c) };
    }
    case "progress": {
      const b = bandOf(p);
      return { id: b.id, name: b.name, order: PROGRESS_BANDS.indexOf(b) };
    }
    case "network": {
      const c = p.cluster;
      return c ? { id: c.id, name: c.name, order: 0 } : { id: "loose", name: "Loosely connected", order: 99 };
    }
    default: {
      const i = CLASS_ORDER.indexOf(p.category.id);
      return { ...p.category, order: i < 0 ? 98 : i };
    }
  }
}

/** Group items, keep their current order within each group, and order the groups. */
export function groupItems<T extends Groupable>(items: T[], by: GroupingId): (Group & { items: T[] })[] {
  const map = new Map<string, Group & { items: T[] }>();
  for (const p of items) {
    const g = groupOf(p, by);
    const e = map.get(g.id) ?? { ...g, items: [] };
    e.items.push(p);
    map.set(g.id, e);
  }
  return [...map.values()].sort((a, b) => a.order - b.order || b.items.length - a.items.length || a.name.localeCompare(b.name));
}

export type ProgressFilter = "any" | (typeof PROGRESS_BANDS)[number]["id"] | "incomplete";

export const PROGRESS_FILTERS: { id: ProgressFilter; label: string }[] = [
  { id: "any", label: "Any completeness" },
  { id: "incomplete", label: "Has gaps" },
  ...PROGRESS_BANDS.map((b) => ({ id: b.id as ProgressFilter, label: b.name })),
];

export function matchesProgress(p: { reactions: number; gapReactions: number }, f: ProgressFilter): boolean {
  if (f === "any") return true;
  if (f === "incomplete") return p.gapReactions > 0;
  return bandOf(p).id === f;
}

/**
 * Deterministic weighted label propagation: each pathway repeatedly adopts the cluster its
 * neighbours share the most metabolites with. Clusters are named after their largest pathway.
 */
export function networkClusters(
  nodes: { id: string; name: string; reactions: number }[],
  edges: { source: string; target: string; shared: number }[],
): Map<string, { id: string; name: string }> {
  const adj = new Map<string, Map<string, number>>();
  for (const e of edges) {
    for (const [a, b] of [
      [e.source, e.target],
      [e.target, e.source],
    ]) {
      const m = adj.get(a) ?? new Map<string, number>();
      m.set(b, (m.get(b) ?? 0) + e.shared);
      adj.set(a, m);
    }
  }
  const order = [...nodes].sort((a, b) => b.reactions - a.reactions || a.id.localeCompare(b.id));
  const label = new Map(order.map((n) => [n.id, n.id]));
  for (let iter = 0; iter < 30; iter++) {
    let changed = false;
    for (const n of order) {
      const score = new Map<string, number>();
      for (const [nb, w] of adj.get(n.id) ?? []) score.set(label.get(nb)!, (score.get(label.get(nb)!) ?? 0) + w);
      if (!score.size) continue;
      let best = label.get(n.id)!;
      let bestW = score.get(best) ?? 0;
      for (const [l, w] of score) {
        if (w > bestW || (w === bestW && l < best)) {
          best = l;
          bestW = w;
        }
      }
      if (best !== label.get(n.id)) {
        label.set(n.id, best);
        changed = true;
      }
    }
    if (!changed) break;
  }
  const members = new Map<string, typeof nodes>();
  for (const n of order) {
    const l = label.get(n.id)!;
    members.set(l, [...(members.get(l) ?? []), n]);
  }
  const out = new Map<string, { id: string; name: string }>();
  for (const [l, list] of members) {
    if (list.length < 3) continue;
    const top = list[0];
    for (const n of list) out.set(n.id, { id: `net:${l}`, name: `Around ${top.name.replace(/\s*\(.*\)$/, "")}` });
  }
  return out;
}
