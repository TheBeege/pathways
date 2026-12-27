/** The gap board: every open gap with the context used to filter, group and rank it. */
import { goodGapSql, hasQualityTables } from "./quality";
import { cachedQuery, query, tableExists } from "./db";
import { applyGapQuery, type GapFact, type GapQuery } from "./gap-filters";
import { gapsIn, groupFamilies, type GapFamily } from "./gap-families";
import { genesExpressedIn, reactionsActiveIn } from "./tissue";

export type GapItem = GapFact;

/** `g`: every gap, dismissed ones included. `gr`: the reactions each stands on: its own, or those around a dead end. */
const gapReactionsSql = (quality: boolean) => `
  g AS MATERIALIZED (
    SELECT row_number() OVER (ORDER BY gap_type, reaction_id, molecule_id, compartment_id, dismissed) AS n, x.*
    FROM (SELECT gap_type, reaction_id, molecule_id, compartment_id, NULL::text AS dismissed FROM gap
          ${quality ? "UNION ALL SELECT gap_type, reaction_id, molecule_id, compartment_id, reason FROM gap_dismissal" : ""}) x),
  gr AS MATERIALIZED (
    SELECT n, reaction_id FROM g WHERE reaction_id IS NOT NULL
    UNION
    SELECT g.n, rp.reaction_id FROM g
    JOIN reaction_participant rp ON rp.molecule_id = g.molecule_id AND rp.compartment_id = g.compartment_id
    WHERE g.reaction_id IS NULL)`;

/** Known enzymes of reactions, and candidate ones: (reaction_id, gene_id, known). */
const enzymesSql = (quality: boolean) => `
  SELECT reaction_id, gene_id, true AS known FROM claim
  WHERE predicate = 'catalyzed_by' AND status = 'accepted' AND gene_id IS NOT NULL
  ${quality ? "UNION ALL SELECT reaction_id, gene_id, false FROM enzyme_hint WHERE gene_id IS NOT NULL" : ""}`;

/**
 * Every gap, including dismissed ones, with what the filters need. Postgres does the summarizing
 * (counting enzymes, papers and candidates), so one short row per gap crosses the network rather
 * than the whole network of reactions and genes around them.
 */
export async function loadGapFacts(): Promise<{
  facts: GapFact[];
  loaded: { diseases: boolean; publications: boolean };
  /** Each reaction's chemistry with compartments ignored, so copies in other compartments can be grouped. */
  signatureOf: Map<string, string>;
}> {
  const [quality, signatures] = await Promise.all([hasQualityTables(), tableExists("reaction_signature")]);
  const [rows, pathways, [meta], subs] = await Promise.all([
    cachedQuery(
      `WITH ${gapReactionsSql(quality)},
       enzymes AS (
         SELECT gr.n, x.gene_id, bool_or(x.known) AS known
         FROM gr JOIN (${enzymesSql(quality)}) x ON x.reaction_id = gr.reaction_id GROUP BY gr.n, x.gene_id),
       genes AS (
         SELECT e.n, count(*)::int AS genes, max(ge.publications) AS papers,
                count(*) FILTER (WHERE EXISTS (SELECT 1 FROM gene_disease d WHERE d.gene_id = e.gene_id))::int AS disease_genes,
                array_agg(DISTINCT ge.symbol) FILTER (WHERE e.known AND ge.symbol <> '') AS known
         FROM enzymes e JOIN gene ge ON ge.id = e.gene_id GROUP BY e.n),
       -- A dead end belongs to the pathway of the first reaction around it that has one.
       home AS (
         SELECT DISTINCT ON (gr.n) gr.n, pr.pathway_id FROM gr JOIN pathway_reaction pr ON pr.reaction_id = gr.reaction_id
         ORDER BY gr.n, gr.reaction_id, pr.pathway_id),
       places AS (
         SELECT rp.reaction_id, array_agg(DISTINCT rp.compartment_id) AS c FROM reaction_participant rp
         WHERE rp.reaction_id IN (SELECT reaction_id FROM g) GROUP BY rp.reaction_id)
       SELECT g.gap_type, g.reaction_id, g.molecule_id, g.compartment_id, g.dismissed,
              r.name AS reaction_name, m.name AS molecule_name, home.pathway_id, places.c AS compartments,
              CASE WHEN cardinality(r.ec_codes) > 0 THEN r.ec_codes END AS hint_ec,
              ${goodGapSql(quality)} AS good,
              coalesce(genes.genes, 0) AS genes, coalesce(genes.disease_genes, 0) AS disease_genes, genes.papers,
              CASE WHEN g.gap_type = 'unsupported_reaction' THEN genes.known END AS hint_genes,
              ${
                quality
                  ? `(SELECT count(DISTINCT h.symbol)::int FROM enzyme_hint h WHERE h.reaction_id = g.reaction_id) AS hint_count,
                     EXISTS (SELECT 1 FROM upstream_change u WHERE u.reaction_id = g.reaction_id) AS fixed_upstream,
                     EXISTS (SELECT 1 FROM human_absence a WHERE a.reaction_id = g.reaction_id) AS not_human`
                  : `0 AS hint_count, false AS fixed_upstream, false AS not_human`
              },
              ${signatures ? "md5(s.sig)" : "NULL"} AS sig
       FROM g
       LEFT JOIN reaction r ON r.id = g.reaction_id
       LEFT JOIN molecule m ON m.id = g.molecule_id
       LEFT JOIN genes ON genes.n = g.n
       LEFT JOIN home ON home.n = g.n
       LEFT JOIN places ON places.reaction_id = g.reaction_id
       ${signatures ? "LEFT JOIN reaction_signature s ON s.reaction_id = g.reaction_id" : ""}
       ORDER BY g.n`,
    ),
    cachedQuery(`SELECT id, name, kind FROM pathway`),
    cachedQuery(
      `SELECT EXISTS (SELECT 1 FROM gene_disease) AS diseases, EXISTS (SELECT 1 FROM gene WHERE publications IS NOT NULL) AS publications`,
    ),
    query(
      `SELECT gap_type, reaction_id, molecule_id, count(*)::int AS n FROM submission WHERE status = 'open'
       GROUP BY gap_type, reaction_id, molecule_id`,
    ),
  ]);
  const pathwayOf = new Map(pathways.map((p) => [p.id as string, p]));
  const subCount = new Map(subs.map((s) => [`${s.gap_type}|${s.reaction_id ?? ""}|${s.molecule_id ?? ""}`, s.n as number]));
  const signatureOf = new Map<string, string>();
  const facts = rows.map((g): GapFact => {
    if (g.reaction_id && g.sig) signatureOf.set(g.reaction_id, g.sig);
    const pathway = g.pathway_id ? pathwayOf.get(g.pathway_id) : undefined;
    return {
      gap_type: g.gap_type,
      reaction_id: g.reaction_id,
      reaction_name: g.reaction_name,
      molecule_id: g.molecule_id,
      molecule_name: g.molecule_name,
      compartment_id: g.compartment_id,
      pathway_id: g.pathway_id,
      pathway_name: pathway?.name ?? null,
      pathway_kind: pathway?.kind ?? null,
      compartments: g.compartments ?? (g.compartment_id ? [g.compartment_id] : []),
      submissions: subCount.get(`${g.gap_type}|${g.reaction_id ?? ""}|${g.molecule_id ?? ""}`) ?? 0,
      dismissed: g.dismissed,
      fixed_upstream: g.fixed_upstream,
      not_human: g.not_human,
      good: !!g.good && !g.dismissed,
      hint_count: g.hint_count,
      genes: g.genes,
      disease_genes: g.disease_genes,
      papers: g.papers,
      hint_genes: g.hint_genes,
      hint_ec: g.hint_ec,
    };
  });
  return { facts, loaded: { diseases: !!meta?.diseases, publications: !!meta?.publications }, signatureOf };
}

/** Which gaps a tissue can be asked about: the reactions each gap stands on, and their enzymes. Only the tissue filter needs these. */
async function tissueLinks(): Promise<{ reactions: Map<string, string[]>; genes: Map<string, string[]> }> {
  const quality = await hasQualityTables();
  const [around, enzymes] = await Promise.all([
    cachedQuery(
      `WITH ${gapReactionsSql(quality)}
       SELECT g.molecule_id, g.compartment_id, array_agg(DISTINCT gr.reaction_id) AS reactions
       FROM g JOIN gr ON gr.n = g.n WHERE g.reaction_id IS NULL GROUP BY g.molecule_id, g.compartment_id`,
    ),
    cachedQuery(
      `WITH ${gapReactionsSql(quality)}
       SELECT x.reaction_id, array_agg(DISTINCT x.gene_id) AS genes FROM (${enzymesSql(quality)}) x
       WHERE x.reaction_id IN (SELECT reaction_id FROM g) GROUP BY x.reaction_id`,
    ),
  ]);
  return {
    reactions: new Map(around.map((r) => [`${r.molecule_id}|${r.compartment_id}`, r.reactions])),
    genes: new Map(enzymes.map((r) => [r.reaction_id, r.genes])),
  };
}

/** Every reaction a row stands for: its own, its compartment copies' and its family members'. */
function reactionsIn(g: GapFact): string[] {
  const own = g.family ? g.family.members.flatMap((m) => [m.reaction_id, ...(m.copies ?? [])]) : [g.reaction_id!, ...(g.copies ?? [])];
  return g.reaction_id ? own : [];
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
    const [active, links] = await Promise.all([reactionsActiveIn(tissue), tissueLinks()]);
    const genes = await genesExpressedIn(tissue, [...new Set([...links.genes.values()].flat())]);
    // A reaction gap counts when the tissue makes its enzymes (by the gene rule) or one of its
    // candidate enzymes; a dead end when the tissue runs a reaction that touches it.
    activeIn = (g) =>
      g.reaction_id
        ? reactionsIn(g).some((r) => active.has(r) || links.genes.get(r)?.some((id) => genes.has(id)))
        : (links.reactions.get(`${g.molecule_id}|${g.compartment_id}`) ?? []).some((r) => active.has(r));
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
