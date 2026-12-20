/** The gap board: every open gap with the context used to filter, group and rank it. */
import { goodGapSql, hasQualityTables } from "./quality";
import { CACHED_READ_MAX_AGE, cachedQuery, query, queryOne, tableExists, writeStamp } from "./db";
import { applyGapQuery, type GapFact, type GapQuery } from "./gap-filters";
import { gapsIn, groupFamilies, type GapFamily } from "./gap-families";
import { genesExpressedIn, reactionsActiveIn } from "./tissue";

export type GapItem = GapFact;

interface GapContext {
  at: number;
  /** writeStamp when it was read. */
  stamp: string;
  pathwayOf: Map<string, { id: string; name: string; kind: string }>;
  compartmentsOf: Map<string, string[]>;
  reactionsAt: Map<string, string[]>;
  hintCount: Map<string, number>;
  upstream: Set<string>;
  absent: Set<string>;
  genesOf: Map<string, { id: string; symbol: string | null; papers: number | null; disease: boolean; known: boolean }[]>;
  /** Each reaction's chemistry with compartments ignored, so copies in other compartments can be grouped. */
  signatureOf: Map<string, string>;
  loaded: { diseases: boolean; publications: boolean };
}
declare global {
  var __pathwaysGapContext: Promise<GapContext> | undefined;
}

/**
 * What changes only with a data sync or a curation: pathways, compartments, genes, candidates.
 * Several megabytes, so each server instance keeps it until the database changes (see writeStamp).
 */
async function gapContext(): Promise<GapContext> {
  const stamp = await writeStamp();
  const cached = globalThis.__pathwaysGapContext;
  if (cached) {
    const c = await cached.catch(() => null);
    if (c && c.stamp === stamp && Date.now() - c.at < CACHED_READ_MAX_AGE) return c;
    // Another request may have started a fresh load while this one waited: share it.
    const fresh = globalThis.__pathwaysGapContext;
    if (fresh && fresh !== cached) return fresh;
  }
  const p = (async (): Promise<GapContext> => {
    const quality = await hasQualityTables();
    const hasSignatures = await tableExists("reaction_signature");
    const [paths, comps, mrx, hints, flags, genes, meta, sigs] = await Promise.all([
      query(
        `SELECT DISTINCT ON (pr.reaction_id) pr.reaction_id, p.id, p.name, p.kind
         FROM pathway_reaction pr JOIN pathway p ON p.id = pr.pathway_id ORDER BY pr.reaction_id, p.id`,
      ),
      query(`SELECT reaction_id, array_agg(DISTINCT compartment_id) AS c FROM reaction_participant GROUP BY reaction_id`),
      query(
        `SELECT DISTINCT rp.molecule_id, rp.compartment_id, rp.reaction_id FROM reaction_participant rp
         JOIN gap g ON g.molecule_id = rp.molecule_id AND g.compartment_id = rp.compartment_id
         ORDER BY rp.reaction_id`,
      ),
      quality ? query(`SELECT reaction_id, count(DISTINCT symbol)::int AS n FROM enzyme_hint GROUP BY reaction_id`) : [],
      quality
        ? query(`SELECT reaction_id, 'u' AS k FROM upstream_change UNION ALL SELECT reaction_id, 'a' FROM human_absence`)
        : [],
      query(
        `SELECT x.reaction_id, x.gene_id, ge.symbol, ge.publications,
                EXISTS (SELECT 1 FROM gene_disease d WHERE d.gene_id = x.gene_id) AS disease, bool_or(x.known) AS known
         FROM (SELECT reaction_id, gene_id, true AS known FROM claim WHERE predicate = 'catalyzed_by' AND status = 'accepted'
               ${quality ? "UNION ALL SELECT reaction_id, gene_id, false FROM enzyme_hint WHERE gene_id IS NOT NULL" : ""}) x
         JOIN gene ge ON ge.id = x.gene_id
         GROUP BY x.reaction_id, x.gene_id, ge.symbol, ge.publications`,
      ),
      queryOne(
        `SELECT EXISTS (SELECT 1 FROM gene_disease) AS diseases, EXISTS (SELECT 1 FROM gene WHERE publications IS NOT NULL) AS publications`,
      ),
      hasSignatures
        ? query(
            `SELECT s.reaction_id, s.sig FROM reaction_signature s
             WHERE s.reaction_id IN (SELECT reaction_id FROM gap WHERE reaction_id IS NOT NULL)`,
          )
        : [],
    ]);
    const ctx: GapContext = {
      at: Date.now(),
      stamp,
      pathwayOf: new Map(paths.map((r) => [r.reaction_id, { id: r.id, name: r.name, kind: r.kind }])),
      compartmentsOf: new Map(comps.map((r) => [r.reaction_id, r.c])),
      reactionsAt: new Map(),
      hintCount: new Map(hints.map((r) => [r.reaction_id, r.n])),
      upstream: new Set(flags.filter((r) => r.k === "u").map((r) => r.reaction_id)),
      absent: new Set(flags.filter((r) => r.k === "a").map((r) => r.reaction_id)),
      genesOf: new Map(),
      signatureOf: new Map(sigs.map((r) => [r.reaction_id as string, r.sig as string])),
      loaded: { diseases: !!meta?.diseases, publications: !!meta?.publications },
    };
    for (const r of mrx) {
      const k = `${r.molecule_id}|${r.compartment_id}`;
      ctx.reactionsAt.set(k, [...(ctx.reactionsAt.get(k) ?? []), r.reaction_id]);
    }
    for (const r of genes) {
      const list = ctx.genesOf.get(r.reaction_id) ?? [];
      list.push({ id: r.gene_id, symbol: r.symbol, papers: r.publications, disease: !!r.disease, known: !!r.known });
      ctx.genesOf.set(r.reaction_id, list);
    }
    return ctx;
  })();
  globalThis.__pathwaysGapContext = p;
  p.catch(() => (globalThis.__pathwaysGapContext = undefined));
  return p;
}

/** Every gap, including dismissed ones, with what the filters need. */
export async function loadGapFacts(): Promise<{ facts: GapFact[]; loaded: GapContext["loaded"]; signatureOf: Map<string, string> }> {
  const quality = await hasQualityTables();
  const [ctx, base, subs] = await Promise.all([
    gapContext(),
    cachedQuery(
      `WITH g AS (
         SELECT gap_type, reaction_id, molecule_id, compartment_id, NULL::text AS dismissed FROM gap
         ${quality ? "UNION ALL SELECT gap_type, reaction_id, molecule_id, compartment_id, reason FROM gap_dismissal" : ""})
       SELECT g.*, r.name AS reaction_name, m.name AS molecule_name,
              CASE WHEN cardinality(r.ec_codes) > 0 THEN r.ec_codes END AS hint_ec,
              ${goodGapSql(quality)} AS good
       FROM g LEFT JOIN reaction r ON r.id = g.reaction_id LEFT JOIN molecule m ON m.id = g.molecule_id`,
    ),
    query(
      `SELECT gap_type, reaction_id, molecule_id, count(*)::int AS n FROM submission WHERE status = 'open'
       GROUP BY gap_type, reaction_id, molecule_id`,
    ),
  ]);
  const subCount = new Map(subs.map((s) => [`${s.gap_type}|${s.reaction_id ?? ""}|${s.molecule_id ?? ""}`, s.n as number]));
  const facts = base.map((g): GapFact => {
    const reactions = g.reaction_id ? [g.reaction_id] : (ctx.reactionsAt.get(`${g.molecule_id}|${g.compartment_id}`) ?? []);
    const pathway = reactions.map((r: string) => ctx.pathwayOf.get(r)).find(Boolean) ?? null;
    const genes = new Map<string, { papers: number | null; disease: boolean }>();
    for (const r of reactions) for (const ge of ctx.genesOf.get(r) ?? []) genes.set(ge.id, ge);
    const papers = [...genes.values()].map((x) => x.papers).filter((n): n is number => n !== null);
    const known = g.reaction_id
      ? [...new Set((ctx.genesOf.get(g.reaction_id) ?? []).filter((x) => x.known && x.symbol).map((x) => x.symbol!))].sort()
      : [];
    return {
      gap_type: g.gap_type,
      reaction_id: g.reaction_id,
      reaction_name: g.reaction_name,
      molecule_id: g.molecule_id,
      molecule_name: g.molecule_name,
      compartment_id: g.compartment_id,
      pathway_id: pathway?.id ?? null,
      pathway_name: pathway?.name ?? null,
      pathway_kind: pathway?.kind ?? null,
      compartments: g.reaction_id ? (ctx.compartmentsOf.get(g.reaction_id) ?? []) : g.compartment_id ? [g.compartment_id] : [],
      submissions: subCount.get(`${g.gap_type}|${g.reaction_id ?? ""}|${g.molecule_id ?? ""}`) ?? 0,
      dismissed: g.dismissed,
      fixed_upstream: !!g.reaction_id && ctx.upstream.has(g.reaction_id),
      not_human: !!g.reaction_id && ctx.absent.has(g.reaction_id),
      good: !!g.good && !g.dismissed,
      hint_count: g.reaction_id ? (ctx.hintCount.get(g.reaction_id) ?? 0) : 0,
      genes: genes.size,
      disease_genes: [...genes.values()].filter((x) => x.disease).length,
      papers: papers.length ? Math.max(...papers) : null,
      hint_genes: g.gap_type === "unsupported_reaction" && known.length ? known : null,
      hint_ec: g.hint_ec ?? null,
      near_reactions: reactions,
      gene_ids: [...genes.keys()],
    };
  });
  return { facts, loaded: ctx.loaded, signatureOf: ctx.signatureOf };
}

/**
 * Human-GEM often has the same reaction once per compartment. When several copies have the same
 * gap, list them once: the first copy (lowest id) stands for the group, with the others' ids in
 * `copies` and their compartments added, so filters by compartment still find it.
 */
export function groupCompartmentCopies(facts: GapFact[], signatureOf: Map<string, string>): GapFact[] {
  const groups = new Map<string, GapFact[]>();
  const out: GapFact[] = [];
  for (const g of facts) {
    const sig = g.reaction_id ? signatureOf.get(g.reaction_id) : undefined;
    if (!sig) {
      out.push(g);
      continue;
    }
    const key = `${g.gap_type}|${g.dismissed ?? ""}|${g.fixed_upstream}|${g.not_human}|${sig}`;
    const list = groups.get(key);
    if (list) list.push(g);
    else {
      groups.set(key, [g]);
      out.push(g); // stands in for the group; replaced below when the group has copies
    }
  }
  const merged = new Map<GapFact, GapFact>();
  for (const list of groups.values()) {
    if (list.length < 2) continue;
    const head = list[0];
    const [first, ...rest] = [...list].sort((a, b) => a.reaction_id!.localeCompare(b.reaction_id!));
    merged.set(head, {
      ...first,
      copies: rest.map((g) => g.reaction_id!),
      compartments: [...new Set(list.flatMap((g) => g.compartments))],
      submissions: list.reduce((a, g) => a + g.submissions, 0),
      good: list.some((g) => g.good),
      hint_count: Math.max(...list.map((g) => g.hint_count)),
      near_reactions: [...new Set(list.flatMap((g) => g.near_reactions))],
      gene_ids: [...new Set(list.flatMap((g) => g.gene_ids))],
    });
  }
  return out.map((g) => merged.get(g) ?? g);
}

/** Filtered, sorted and paged gaps, with counts for every filter value. */
export async function listGaps(
  query: GapQuery,
  /** groupSimilar: show each family of near-identical gaps as one row (the gaps page); off for plain counts. */
  opts: { page?: number; pageSize?: number; groupSimilar?: boolean } = {},
) {
  const pageSize = opts.pageSize ?? 25;
  const page = Math.max(1, opts.page ?? 1);
  const loadedFacts = await loadGapFacts();
  const copies = groupCompartmentCopies(loadedFacts.facts, loadedFacts.signatureOf);
  let facts = copies;
  let family: GapFamily | undefined;
  if (query.family) {
    // One family, gap by gap.
    family = groupFamilies(copies).find((g) => g.family?.key === query.family)?.family;
    const ids = new Set(family?.members.map((m) => m.reaction_id) ?? []);
    facts = copies.filter((g) => !!g.reaction_id && ids.has(g.reaction_id));
  } else if ((opts.groupSimilar ?? true) && !query.similar && !query.q) {
    // A search looks inside families, so it lists matches one by one.
    facts = groupFamilies(copies);
  }
  const loaded = loadedFacts.loaded;
  let activeIn: ((g: GapFact) => boolean) | undefined;
  if (query.tissue) {
    const tissue = query.tissue;
    const [reactions, genes] = await Promise.all([
      reactionsActiveIn(tissue),
      genesExpressedIn(tissue, [...new Set(facts.flatMap((g) => g.gene_ids))]),
    ]);
    // A reaction gap counts when the tissue makes its enzymes (by the gene rule) or one of its
    // candidate enzymes; a dead end when the tissue runs a reaction that touches it.
    activeIn = (g) =>
      g.near_reactions.some((r) => reactions.has(r)) || (!!g.reaction_id && g.gene_ids.some((id) => genes.has(id)));
  }
  const { rows, options } = applyGapQuery(facts, query, loaded, activeIn);
  return {
    rows: rows.slice((page - 1) * pageSize, page * pageSize),
    total: rows.length,
    /** Gaps the rows stand for, counting family members and compartment copies. */
    gaps: gapsIn(rows),
    /** Families among all matching rows, not just this page. */
    families: rows.filter((g) => g.family).length,
    family,
    page,
    pageSize,
    options,
  };
}
