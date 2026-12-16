/**
 * Filters for the gaps list. Client-safe: no database access here.
 *
 * Every gap gets a value (or several, e.g. a transport reaction sits in two compartments) under
 * each filter. Values ticked within one filter widen the list (any of them); different filters
 * narrow it (all of them), the same rule as the pathways list.
 */
import { categoryOf, COMPARTMENT_NAMES, FOCUSED_HINTS, GAP_ORDER, GAP_TYPES, type GapType } from "./domain";
import type { GapFamily } from "./gap-families";
import { groupOf } from "./grouping";

export type GapStatus = "open" | "review" | "not_human" | "fixed" | "dismissed";

/** Everything the filters need to know about one gap. */
export interface GapFact {
  gap_type: GapType;
  reaction_id: string | null;
  reaction_name: string | null;
  molecule_id: string | null;
  molecule_name: string | null;
  compartment_id: string | null;
  pathway_id: string | null;
  pathway_name: string | null;
  pathway_kind: string | null;
  /** Compartments the gap sits in: the reaction's compartments, or the dead end's own. */
  compartments: string[];
  submissions: number;
  /** Dismissal reason when a curator marked it "not a gap". */
  dismissed: string | null;
  fixed_upstream: boolean;
  not_human: boolean;
  good: boolean;
  /** Human proteins that could catalyze an orphan reaction. */
  hint_count: number;
  /** Genes known (accepted) or proposed (candidates) for the reaction, or around a dead end. */
  genes: number;
  disease_genes: number;
  /** Most PubMed papers on any of those genes, if publication counts are loaded. */
  papers: number | null;
  hint_genes: string[] | null;
  hint_ec: string[] | null;
  /** Reactions the tissue filter checks: the gap's own reaction, or those around a dead end. */
  near_reactions: string[];
  /** Known and candidate enzyme genes of those reactions. */
  gene_ids: string[];
  /** The same reaction in other compartments with the same gap, listed under this one. */
  copies?: string[];
  /** Near-identical gaps (same type, pathway and reaction name apart from substrate) shown as this one row. */
  family?: GapFamily;
}

export type GapFacetId = "status" | "type" | "ease" | "cands" | "class" | "process" | "where" | "disease" | "papers";

export interface GapFacet {
  id: GapFacetId;
  param: string;
  label: string;
  help?: string;
  /** Shown under "More filters" unless one of its values is ticked. */
  more?: boolean;
  /** Needs this data loaded, otherwise hidden. */
  needs?: "diseases" | "publications";
}

export const GAP_FACETS: GapFacet[] = [
  {
    id: "status",
    param: "status",
    label: "Status",
    help: "Open gaps and gaps with a contribution in review are shown by default. Gaps already fixed in Human-GEM's next version and gaps a curator dismissed are hidden unless you tick them.",
  },
  { id: "type", param: "type", label: "Gap type" },
  {
    id: "ease",
    param: "ease",
    label: "How easy",
    help: "Good first gaps can usually be closed with one UniProt, Rhea or PubMed search.",
  },
  {
    id: "cands",
    param: "cands",
    label: "Candidate enzymes",
    help: "For reactions with no known enzyme: how many human proteins share its Rhea reaction or EC number.",
  },
  { id: "class", param: "mol", label: "Molecule type", more: true },
  { id: "process", param: "does", label: "What it does", more: true },
  { id: "where", param: "where", label: "Where in the cell", more: true },
  {
    id: "disease",
    param: "disease",
    label: "Disease link",
    help: "Whether UniProt links any of the reaction's enzymes or candidate enzymes to a disease.",
    more: true,
    needs: "diseases",
  },
  {
    id: "papers",
    param: "papers",
    label: "Research attention",
    help: "PubMed papers on the best-studied of the reaction's enzymes or candidates (NCBI gene2pubmed). Little-studied genes are where a new finding is most likely.",
    more: true,
    needs: "publications",
  },
];

export const STATUS_VALUES: { id: GapStatus; name: string }[] = [
  { id: "open", name: "Open" },
  { id: "review", name: "In review" },
  { id: "not_human", name: "Probably not in humans" },
  { id: "fixed", name: "Fixed in Human-GEM's next version" },
  { id: "dismissed", name: "Dismissed by a curator" },
];
export const DEFAULT_STATUS: GapStatus[] = ["open", "review", "not_human"];

const FIXED_VALUES: Partial<Record<GapFacetId, { id: string; name: string }[]>> = {
  status: STATUS_VALUES,
  type: GAP_ORDER.map((t) => ({ id: t, name: GAP_TYPES[t].label })),
  ease: [
    { id: "good", name: "★ Good first gap" },
    { id: "harder", name: "Needs more digging" },
  ],
  cands: [
    { id: "few", name: `1–${FOCUSED_HINTS} candidates` },
    { id: "many", name: `More than ${FOCUSED_HINTS}` },
    { id: "none", name: "None found yet" },
  ],
  disease: [
    { id: "yes", name: "Linked to a disease" },
    { id: "no", name: "No disease link known" },
    { id: "nogene", name: "No enzyme to check" },
  ],
  papers: [
    { id: "few", name: "Under 25 papers" },
    { id: "some", name: "25–249 papers" },
    { id: "many", name: "250 or more" },
    { id: "nogene", name: "No enzyme to check" },
  ],
};

export type GapSelection = Partial<Record<GapFacetId, string[]>>;

export interface GapQuery {
  selected: GapSelection;
  pathway?: string;
  q?: string;
  /** Only gaps in reactions this tissue runs (HPA RNA, nTPM ≥ 1). */
  tissue?: string;
  /** "each" lists near-identical gaps one by one instead of as one row per family. */
  similar?: "each";
  /** Only the members of this family, one by one. */
  family?: string;
}

export function statusOf(g: GapFact): GapStatus {
  if (g.dismissed) return "dismissed";
  if (g.fixed_upstream) return "fixed";
  if (g.not_human && g.gap_type === "orphan_reaction") return "not_human";
  if (g.submissions > 0) return "review";
  return "open";
}

/** A gap's values under one filter. An empty list means the filter doesn't apply to it. */
export function tagsOf(g: GapFact, facet: GapFacetId): string[] {
  switch (facet) {
    case "status":
      return [statusOf(g)];
    case "type":
      return [g.gap_type];
    case "ease":
      return [g.good ? "good" : "harder"];
    case "cands":
      if (g.gap_type !== "orphan_reaction") return [];
      return [g.hint_count === 0 ? "none" : g.hint_count <= FOCUSED_HINTS ? "few" : "many"];
    case "class":
    case "process": {
      if (!g.pathway_id) return ["other"];
      const p = {
        id: g.pathway_id,
        name: g.pathway_name ?? "",
        kind: g.pathway_kind ?? "other",
        category: categoryOf(g.pathway_name ?? "", g.pathway_kind ?? "other"),
        compartment: null,
        reactions: 0,
        gapReactions: 0,
      };
      return [groupOf(p, facet).id];
    }
    case "where":
      return g.compartments.length ? g.compartments : ["other"];
    case "disease":
      return [g.genes === 0 ? "nogene" : g.disease_genes > 0 ? "yes" : "no"];
    case "papers":
      if (g.genes === 0 || g.papers === null) return ["nogene"];
      return [g.papers < 25 ? "few" : g.papers < 250 ? "some" : "many"];
  }
}

/** Names for values that depend on the data (pathway groups, compartments). */
function valueName(facet: GapFacetId, id: string, sample?: GapFact): string {
  const fixed = FIXED_VALUES[facet]?.find((v) => v.id === id);
  if (fixed) return fixed.name;
  if (facet === "where") return COMPARTMENT_NAMES[id] ?? "Other";
  if ((facet === "class" || facet === "process") && sample?.pathway_id) {
    const p = {
      id: sample.pathway_id,
      name: sample.pathway_name ?? "",
      kind: sample.pathway_kind ?? "other",
      category: categoryOf(sample.pathway_name ?? "", sample.pathway_kind ?? "other"),
      compartment: null,
      reactions: 0,
      gapReactions: 0,
    };
    return groupOf(p, facet).name;
  }
  return id === "other" ? "Other" : id;
}

/** Parse filters from the URL. Older links (?type=, ?good=1, ?pathway=) keep working. */
export function parseGapQuery(get: (param: string) => string | string[] | undefined | null): GapQuery {
  const list = (v: string | string[] | undefined | null) =>
    (Array.isArray(v) ? v : (v ?? "").split(","))
      .flatMap((x) => x.split(","))
      .map((x) => x.trim())
      .filter(Boolean);
  const one = (v: string | string[] | undefined | null) => (Array.isArray(v) ? v[0] : (v ?? undefined));
  const selected: GapSelection = {};
  for (const f of GAP_FACETS) {
    const v = list(get(f.param));
    if (v.length) selected[f.id] = v;
  }
  // "status=any" means every status; no status means the default.
  if (selected.status?.includes("any")) selected.status = [];
  else if (!selected.status) selected.status = [...DEFAULT_STATUS];
  if (one(get("good")) === "1" && !selected.ease) selected.ease = ["good"];
  const pathway = one(get("pathway")) || undefined;
  const q = one(get("q"))?.trim() || undefined;
  const tissue = one(get("tissue"))?.trim() || undefined;
  const similar = one(get("similar")) === "each" ? ("each" as const) : undefined;
  const family = one(get("family"))?.trim() || undefined;
  return { selected, pathway, q, tissue, similar, family };
}

export function isDefaultStatus(v: string[] | undefined): boolean {
  return !!v && v.length === DEFAULT_STATUS.length && DEFAULT_STATUS.every((s) => v.includes(s));
}

/** The URL for a query, leaving out defaults. */
export function gapQueryString(q: GapQuery, page = 1): string {
  const p = new URLSearchParams();
  for (const f of GAP_FACETS) {
    const v = q.selected[f.id];
    if (f.id === "status") {
      if (!v?.length) p.set("status", "any");
      else if (!isDefaultStatus(v)) p.set("status", v.join(","));
      continue;
    }
    if (v?.length) p.set(f.param, v.join(","));
  }
  if (q.pathway) p.set("pathway", q.pathway);
  if (q.q) p.set("q", q.q);
  if (q.tissue) p.set("tissue", q.tissue);
  if (q.similar) p.set("similar", q.similar);
  if (q.family) p.set("family", q.family);
  if (page > 1) p.set("page", String(page));
  const s = p.toString().replace(/%2C/g, ",");
  return s ? `?${s}` : "";
}

export interface FacetOption {
  id: string;
  name: string;
  count: number;
}
export interface FacetOptions extends GapFacet {
  values: FacetOption[];
}

/** Filter gaps, and count for every filter value how many gaps it would show given the other filters. */
export function applyGapQuery(
  facts: GapFact[],
  query: GapQuery,
  loaded: { diseases: boolean; publications: boolean },
  /** With a tissue picked: whether a gap is in a reaction that tissue runs. */
  activeIn?: (g: GapFact) => boolean,
): { rows: GapFact[]; options: FacetOptions[] } {
  const facets = GAP_FACETS.filter((f) => !f.needs || loaded[f.needs]);
  const term = query.q?.toLowerCase();
  const tagged = facts
    .filter(
      (g) =>
        (!activeIn || activeIn(g)) &&
        (!query.pathway || g.pathway_id === query.pathway) &&
        (!term ||
          [g.reaction_name, g.reaction_id, g.molecule_name, g.molecule_id].some((s) => s?.toLowerCase().includes(term))),
    )
    .map((g) => ({ g, tags: Object.fromEntries(facets.map((f) => [f.id, tagsOf(g, f.id)])) as Record<GapFacetId, string[]> }));

  const passes = (t: (typeof tagged)[number], skip?: GapFacetId) =>
    facets.every((f) => {
      if (f.id === skip) return true;
      const sel = query.selected[f.id];
      return !sel?.length || t.tags[f.id].some((v) => sel.includes(v));
    });

  const options = facets.map((f) => {
    const seen = new Map<string, FacetOption & { order: number }>();
    for (const [i, v] of (FIXED_VALUES[f.id] ?? []).entries()) seen.set(v.id, { ...v, count: 0, order: i });
    for (const t of tagged) {
      const ok = passes(t, f.id);
      for (const v of t.tags[f.id]) {
        let e = seen.get(v);
        if (!e) {
          e = { id: v, name: valueName(f.id, v, t.g), count: 0, order: 1000 };
          seen.set(v, e);
        }
        if (ok) e.count++;
      }
    }
    // Keep ticked values visible even when nothing matches them.
    for (const v of query.selected[f.id] ?? []) {
      if (!seen.has(v)) seen.set(v, { id: v, name: valueName(f.id, v), count: 0, order: 2000 });
    }
    const values = [...seen.values()]
      .sort((a, b) => a.order - b.order || (a.id === "other" ? 1 : 0) - (b.id === "other" ? 1 : 0) || b.count - a.count || a.name.localeCompare(b.name))
      .map(({ id, name, count }) => ({ id, name, count }));
    return { ...f, values };
  });

  const statusRank = Object.fromEntries(STATUS_VALUES.map((s, i) => [s.id, i]));
  const typeRank = Object.fromEntries(GAP_ORDER.map((t, i) => [t, i]));
  const rows = tagged
    .filter((t) => passes(t))
    .map((t) => t.g)
    .sort(
      (a, b) =>
        statusRank[statusOf(a)] - statusRank[statusOf(b)] ||
        typeRank[a.gap_type] - typeRank[b.gap_type] ||
        (a.pathway_name ?? "￿").localeCompare(b.pathway_name ?? "￿") ||
        (a.reaction_name ?? a.molecule_name ?? "").localeCompare(b.reaction_name ?? b.molecule_name ?? ""),
    );
  return { rows, options };
}
