import { cache } from "react";
import { goodGapSql, hasQualityTables } from "./quality";
import { isMissingSchema, query, queryOne, tableExists, type Row } from "./db";
import { networkClusters } from "./grouping";
import { getEvidenceTypes, withTrust, type Trust } from "./trust";
import { CURRENCY, GAP_TYPES, categoryOf, isCurrency, type GapType, type Participant } from "./domain";
import { applyGapQuery, type GapFact, type GapQuery } from "./gap-filters";
import { gapsIn, groupFamilies, type GapFamily } from "./gap-families";
import { genesExpressedIn, reactionsActiveIn } from "./tissue";

export interface Stats {
  reactions: number;
  molecules: number;
  genes: number;
  pathways: number;
  gaps: number;
  contributors: number;
  sourceVersion: string | null;
}

export async function getStats(): Promise<Stats> {
  const row = await queryOne(`
    SELECT (SELECT count(*) FROM reaction)::int AS reactions,
           (SELECT count(*) FROM molecule)::int AS molecules,
           (SELECT count(*) FROM gene)::int AS genes,
           (SELECT count(*) FROM pathway WHERE kind = 'metabolic')::int AS pathways,
           (SELECT count(*) FROM gap)::int AS gaps,
           (SELECT count(DISTINCT user_id) FROM submission)::int AS contributors,
           (SELECT version FROM source WHERE id = 'human-gem') AS "sourceVersion"`);
  return row as Stats;
}

export interface PathwaySummary {
  id: string;
  name: string;
  kind: string;
  reactions: number;
  /** Reactions with a gap that counts against completeness (see COMPLETENESS_GAPS). */
  gapReactions: number;
  /** Reactions with any open gap, including missing citations. */
  anyGapReactions: number;
  orphans: number;
  /** The compartment where most of the pathway's reactions take place. */
  compartment: string | null;
  category: { id: string; name: string };
}

export async function listPathways(): Promise<PathwaySummary[]> {
  const rows = await query(`
    SELECT p.id, p.name, p.kind,
           count(DISTINCT pr.reaction_id)::int AS reactions,
           count(DISTINCT g.reaction_id) FILTER (WHERE g.gap_type IN ('orphan_reaction', 'unmapped_reaction'))::int AS "gapReactions",
           count(DISTINCT g.reaction_id)::int AS "anyGapReactions",
           count(DISTINCT g.reaction_id) FILTER (WHERE g.gap_type = 'orphan_reaction')::int AS orphans,
           (SELECT rp.compartment_id FROM pathway_reaction pr2
              JOIN reaction_participant rp ON rp.reaction_id = pr2.reaction_id
             WHERE pr2.pathway_id = p.id
             GROUP BY rp.compartment_id ORDER BY count(*) DESC, rp.compartment_id LIMIT 1) AS compartment
    FROM pathway p
    JOIN pathway_reaction pr ON pr.pathway_id = p.id
    LEFT JOIN gap g ON g.reaction_id = pr.reaction_id
    GROUP BY p.id
    ORDER BY p.name`);
  return rows.map((r) => ({ ...(r as PathwaySummary), category: categoryOf(r.name, r.kind) }));
}

async function loadPathway(id: string) {
  const p = await queryOne(`SELECT id, name, kind, source_id FROM pathway WHERE id = $1`, [id]);
  if (!p) return null;
  return { ...p, category: categoryOf(p.name, p.kind) } as Row & { category: { id: string; name: string } };
}
/** Cached per request, so generateMetadata and the page share one load. */
export const getPathway = cache(loadPathway);

export interface ReactionRow {
  id: string;
  name: string;
  reversible: boolean;
  ec_codes: string[];
  rhea_id: string | null;
  participants: Participant[];
  genes: { id: string; symbol: string }[];
  gaps: GapType[];
  evidence: number;
  /** How sure we are (null on a database without migration 012). */
  trust?: Trust | null;
}

const REACTION_ROW_SQL = `
  SELECT r.id, r.name, r.reversible, r.ec_codes, r.rhea_id,
    COALESCE((SELECT json_agg(json_build_object(
              'molecule_id', rp.molecule_id, 'name', m.name, 'compartment_id', rp.compartment_id,
              'stoichiometry', rp.stoichiometry::float8) ORDER BY rp.stoichiometry, m.name)
       FROM reaction_participant rp JOIN molecule m ON m.id = rp.molecule_id WHERE rp.reaction_id = r.id), '[]') AS participants,
    COALESCE((SELECT json_agg(DISTINCT jsonb_build_object('id', ge.id, 'symbol', COALESCE(ge.symbol, ge.id)))
       FROM claim c JOIN gene ge ON ge.id = c.gene_id
       WHERE c.reaction_id = r.id AND c.predicate = 'catalyzed_by' AND c.status = 'accepted'), '[]') AS genes,
    COALESCE((SELECT array_agg(gap_type) FROM gap WHERE gap.reaction_id = r.id), '{}') AS gaps,
    (SELECT count(*)::int FROM claim c JOIN evidence e ON e.claim_id = c.id
       WHERE c.reaction_id = r.id AND c.status = 'accepted') AS evidence
  FROM reaction r`;

function parseJson<T>(v: unknown): T {
  return (typeof v === "string" ? JSON.parse(v) : v) as T;
}

const GAP_RANK = Object.fromEntries((Object.keys(GAP_TYPES) as GapType[]).map((t, i) => [t, i])) as Record<GapType, number>;

function toReactionRow(r: Row): ReactionRow {
  return {
    ...(r as ReactionRow),
    participants: parseJson(r.participants),
    genes: (parseJson(r.genes) as { id: string; symbol: string }[]).sort((a, b) => a.symbol.localeCompare(b.symbol)),
    ec_codes: r.ec_codes ?? [],
    // The gap view's row order changes when it is refreshed concurrently, so order gaps here:
    // the reaction page opens its contribute form on the first one.
    gaps: ((r.gaps ?? []) as GapType[]).sort((a, b) => GAP_RANK[a] - GAP_RANK[b]),
  };
}

export async function getPathwayReactions(pathwayId: string): Promise<ReactionRow[]> {
  const rows = await query(
    `${REACTION_ROW_SQL} JOIN pathway_reaction pr ON pr.reaction_id = r.id WHERE pr.pathway_id = $1 ORDER BY r.id`,
    [pathwayId],
  );
  return withTrust(rows.map(toReactionRow));
}

export async function getPathwayDeadEnds(pathwayId: string) {
  return query(
    `SELECT DISTINCT g.molecule_id, g.compartment_id, m.name
     FROM gap g
     JOIN molecule m ON m.id = g.molecule_id
     JOIN reaction_participant rp ON rp.molecule_id = g.molecule_id AND rp.compartment_id = g.compartment_id
     JOIN pathway_reaction pr ON pr.reaction_id = rp.reaction_id
     WHERE g.gap_type = 'dead_end_metabolite' AND pr.pathway_id = $1
     ORDER BY m.name`,
    [pathwayId],
  );
}

async function loadReaction(id: string) {
  const row = await queryOne(`${REACTION_ROW_SQL} WHERE r.id = $1`, [id]);
  if (!row) return null;
  const detail = await queryOne(
    `SELECT gene_rule, spontaneous, reactome_id, kegg_id, bigg_id, metanetx_id, source_id FROM reaction WHERE id = $1`,
    [id],
  );
  const pathways = await query(
    `SELECT p.id, p.name, p.kind FROM pathway_reaction pr JOIN pathway p ON p.id = pr.pathway_id WHERE pr.reaction_id = $1`,
    [id],
  );
  const geneClaims = await query(
    `SELECT ge.id, COALESCE(ge.symbol, ge.id) AS symbol, ge.name, ge.uniprot_id, c.source_id, s.name AS source_name
     FROM claim c JOIN gene ge ON ge.id = c.gene_id JOIN source s ON s.id = c.source_id
     WHERE c.reaction_id = $1 AND c.predicate = 'catalyzed_by' AND c.status = 'accepted'
     ORDER BY ge.symbol`,
    [id],
  );
  const evidence = await query(
    `SELECT e.kind, e.ref, c.predicate, s.name AS source_name, ge.symbol AS gene_symbol
     FROM evidence e JOIN claim c ON c.id = e.claim_id JOIN source s ON s.id = c.source_id
     LEFT JOIN gene ge ON ge.id = c.gene_id
     WHERE c.reaction_id = $1 AND c.status = 'accepted'
     ORDER BY e.kind, e.ref`,
    [id],
  );
  const pubs = await getPublications(evidence.filter((e) => e.kind === "pmid").map((e) => e.ref as string));
  for (const e of evidence) if (e.kind === "pmid") e.publication = pubs.get(e.ref as string) ?? null;
  const types = await getEvidenceTypes(id);
  for (const e of evidence) e.evidence_type = types.get(`${e.kind}:${e.ref}`) ?? null;
  // Newest papers first; ones without details (not fetched yet, DOIs, links) after.
  evidence.sort((a, b) => (b.publication?.year ?? 0) - (a.publication?.year ?? 0));
  const elsewhere = await getSameReactionElsewhere(id);
  const [withLevel] = await withTrust([toReactionRow(row)]);
  const kinetics = await getEnzymeKinetics(geneClaims.map((g) => g.id as string));
  return { ...detail, ...withLevel, pathways, geneClaims, evidence, elsewhere, kinetics } as Row & ReactionRow & {
    pathways: Row[];
    geneClaims: Row[];
    evidence: Row[];
    elsewhere: SameReaction[];
    kinetics: EnzymeKinetics[];
  };
}
/** Cached per request, so generateMetadata and the page share one load. */
export const getReaction = cache(loadReaction);

/** How another reaction matches this one. */
export type SameReactionMatch = "same" | "reversed" | "rhea";
export type SameReaction = ReactionRow & { match: SameReactionMatch };

/**
 * The same chemistry in other places. Human-GEM repeats a reaction once per compartment
 * (cytosol, mitochondria, peroxisome...), each with its own id. Two reactions match when
 * they have the same molecules with the same amounts, ignoring the compartment. A match
 * written the other way round counts too. As a fallback, reactions with the same Rhea id
 * and EC numbers match.
 */
export async function getSameReactionElsewhere(id: string): Promise<SameReaction[]> {
  const matches = await query(
    `WITH me AS (
       SELECT molecule_id, stoichiometry FROM reaction_participant WHERE reaction_id = $1
     ), n AS (SELECT count(*) AS n FROM me),
     cand AS (
       SELECT rp.reaction_id, CASE WHEN rp.stoichiometry = me.stoichiometry THEN 1 ELSE -1 END AS dir
       FROM me JOIN reaction_participant rp
         ON rp.molecule_id = me.molecule_id AND abs(rp.stoichiometry) = abs(me.stoichiometry)
       WHERE rp.reaction_id <> $1
       GROUP BY 1, 2
       HAVING count(*) = (SELECT n FROM n)
          AND (SELECT count(*) FROM reaction_participant x WHERE x.reaction_id = rp.reaction_id) = (SELECT n FROM n)
     )
     SELECT reaction_id, max(dir)::int AS dir FROM cand GROUP BY 1
     UNION ALL
     SELECT o.id, 0 FROM reaction r
       JOIN reaction o ON o.rhea_id = r.rhea_id AND o.ec_codes = r.ec_codes AND o.id <> r.id
     WHERE r.id = $1 AND r.rhea_id IS NOT NULL
     LIMIT 200`,
    [id],
  );
  if (!matches.length) return [];
  const best = new Map<string, SameReactionMatch>();
  const rank = { same: 3, reversed: 2, rhea: 1 } as const;
  for (const m of matches) {
    const kind: SameReactionMatch = m.dir === 1 ? "same" : m.dir === -1 ? "reversed" : "rhea";
    const prev = best.get(m.reaction_id);
    if (!prev || rank[kind] > rank[prev]) best.set(m.reaction_id, kind);
  }
  const rows = await query(`${REACTION_ROW_SQL} WHERE r.id = ANY($1::text[]) ORDER BY r.id`, [[...best.keys()].slice(0, 50)]);
  return rows
    .map((r) => ({ ...toReactionRow(r), match: best.get(r.id as string)! }))
    .sort((a, b) => rank[b.match] - rank[a.match] || a.id.localeCompare(b.id));
}

export interface Publication {
  pmid: string;
  title: string | null;
  journal: string | null;
  year: number | null;
  authors: string | null;
  species: string[];
  is_review: boolean;
}

/**
 * Paper details for PubMed IDs, from Europe PMC (importers: enrich "papers"). Empty when the
 * database hasn't had migration 010 yet, so pages fall back to bare PubMed IDs.
 */
export async function getPublications(pmids: string[]): Promise<Map<string, Publication>> {
  if (!pmids.length) return new Map();
  try {
    const rows = await query(
      `SELECT pmid, title, journal, year, authors, species, is_review FROM paper WHERE pmid = ANY($1::text[])`,
      [pmids],
    );
    return new Map(
      rows.map((r) => [
        r.pmid as string,
        { ...(r as Publication), title: r.title?.replace(/\.$/, "") ?? null, authors: shortAuthors(r.authors) },
      ]),
    );
  } catch (err) {
    // No paper table or species column yet.
    if (isMissingSchema(err)) return new Map();
    throw err;
  }
}

function shortAuthors(authors: unknown): string | null {
  const names = Array.isArray(authors) ? authors.map((a) => (a as { name?: string }).name).filter(Boolean) : [];
  if (!names.length) return null;
  return names.length <= 3 ? names.join(", ") : `${names.slice(0, 2).join(", ")}, et al.`;
}

async function loadMolecule(id: string) {
  const m = await queryOne(
    `SELECT id, name, formula, charge::float8 AS charge, chebi_id, kegg_id, hmdb_id, metanetx_id, pubchem_id, inchi, smiles
     FROM molecule WHERE id = $1`,
    [id],
  );
  if (!m) return null;
  const reactions = await query(
    `SELECT r.id, r.name, rp.compartment_id, rp.stoichiometry::float8 AS stoichiometry, r.reversible,
            (SELECT p.name FROM pathway_reaction pr JOIN pathway p ON p.id = pr.pathway_id WHERE pr.reaction_id = r.id LIMIT 1) AS pathway,
            (SELECT p.id FROM pathway_reaction pr JOIN pathway p ON p.id = pr.pathway_id WHERE pr.reaction_id = r.id LIMIT 1) AS pathway_id
     FROM reaction_participant rp JOIN reaction r ON r.id = rp.reaction_id
     WHERE rp.molecule_id = $1
     ORDER BY pathway, r.id
     LIMIT 400`,
    [id],
  );
  const total = await queryOne(`SELECT count(*)::int AS n FROM reaction_participant WHERE molecule_id = $1`, [id]);
  const deadEnds = await query(
    `SELECT compartment_id FROM gap WHERE gap_type = 'dead_end_metabolite' AND molecule_id = $1`,
    [id],
  );
  return { ...m, reactions, reactionCount: (total?.n as number) ?? 0, deadEnds: deadEnds.map((d) => d.compartment_id as string) } as Row & {
    reactions: Row[];
    reactionCount: number;
    deadEnds: string[];
  };
}
/** Cached per request, so generateMetadata and the page share one load. */
export const getMolecule = cache(loadMolecule);

async function loadGene(id: string) {
  const g = await queryOne(
    `SELECT id, symbol, name, uniprot_id, entrez_id, protein_name, function FROM gene WHERE id = $1 OR symbol = $1`,
    [id],
  );
  if (!g) return null;
  const reactions = await query(
    `${REACTION_ROW_SQL}
     WHERE r.id IN (SELECT reaction_id FROM claim WHERE gene_id = $1 AND predicate = 'catalyzed_by' AND status = 'accepted')
     -- Best-known reactions first: those whose metabolites are, on average, in the most other reactions
     -- (LDHA: pyruvate to lactate before hydroxypyruvate; HK1: ATP before dATP or ITP). By id, a side
     -- reaction often came first. Cofactors such as NAD+ and water are left out; they're in everything.
     ORDER BY (SELECT avg(n) FROM (
                 SELECT (SELECT count(*) FROM reaction_participant b WHERE b.molecule_id = a.molecule_id) AS n
                 FROM reaction_participant a JOIN molecule m ON m.id = a.molecule_id
                 WHERE a.reaction_id = r.id AND lower(m.name) <> ALL($2::text[])) d) DESC NULLS LAST,
              -- Then the usual cofactor (PKM: ADP to ATP before GDP to GTP).
              (SELECT count(*) FROM reaction_participant a JOIN reaction_participant b ON b.molecule_id = a.molecule_id
               WHERE a.reaction_id = r.id) DESC,
              r.id
     LIMIT 300`,
    [g.id, [...CURRENCY]],
  );
  return { ...g, reactions: await withTrust(reactions.map(toReactionRow)) } as Row & { reactions: ReactionRow[] };
}
/** Cached per request, so generateMetadata and the page share one load. */
export const getGene = cache(loadGene);

export interface SearchHit {
  type: "pathway" | "molecule" | "gene" | "reaction";
  id: string;
  label: string;
  detail: string;
  href: string;
  /** The name, symbol or identifier matched the query exactly. */
  exact?: boolean;
}

/**
 * Spellings to try for a search term, so common variants find the same thing:
 * "L-lactic acid" also tries "L-lactate", and "chebi 16651" or "16651" try "CHEBI:16651".
 */
export function searchVariants(term: string): { names: string[]; ids: string[] } {
  const t = term.trim().replace(/\s+/g, " ");
  const names = new Set([t]);
  const ic = t.match(/^(.*?)ic acid$/i);
  if (ic) names.add(`${ic[1]}ate`);
  const ous = t.match(/^(.*?)ous acid$/i);
  if (ous) names.add(`${ous[1]}ite`);
  const ids = new Set([t.toUpperCase()]);
  const chebi = t.match(/^(?:chebi[:\s_]*)?(\d{1,7})$/i);
  if (chebi) ids.add(`CHEBI:${chebi[1]}`);
  const hmdb = t.match(/^hmdb0*(\d+)$/i);
  if (hmdb) ids.add(`HMDB${hmdb[1].padStart(7, "0")}`);
  const rhea = t.match(/^(?:rhea[:\s_]*)?(\d{4,6})$/i);
  if (rhea) ids.add(`RHEA:${rhea[1]}`);
  return { names: [...names], ids: [...ids] };
}

/** Lower-case with punctuation and spaces removed, so "LDH-A" matches "LDHA". */
export const squash = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, "");

export async function search(q: string, limit = 6): Promise<SearchHit[]> {
  const term = q.trim();
  if (term.length < 2) return [];
  const esc = (s: string) => s.replace(/[\\%_]/g, (c) => `\\${c}`);
  const { names, ids } = searchVariants(term);
  const likes = names.map((n) => `%${esc(n)}%`);
  const prefixes = names.map((n) => `${esc(n)}%`);
  const lower = names.map((n) => n.toLowerCase());
  const [pathways, molecules, genes, reactions] = await Promise.all([
    query(
      `SELECT id, name, COALESCE(lower(name) = ANY($4::text[]), false) AS exact FROM pathway WHERE name ILIKE ANY($1::text[])
       ORDER BY exact DESC, (name ILIKE ANY($2::text[])) DESC, length(name) LIMIT $3`,
      [likes, prefixes, limit, lower],
    ),
    // Identifiers match case-insensitively; names also match their "-ic acid" / "-ate" twin.
    query(
      `WITH m AS (
         SELECT id, name, formula,
                COALESCE(lower(name) = ANY($4::text[])
                  -- "lactate" finds L-lactate and D-lactate as exact matches
                  OR lower(regexp_replace(name, '^(L-|D-|\\([RS]\\)-|alpha-|beta-)', '', 'i')) = ANY($4::text[])
                  OR upper(chebi_id) = ANY($5::text[]) OR upper(kegg_id) = ANY($5::text[])
                  OR upper(hmdb_id) = ANY($5::text[]) OR upper(metanetx_id) = ANY($5::text[]) OR pubchem_id = $6
                  OR upper(id) = ANY($5::text[]), false) AS exact
         FROM molecule)
       SELECT * FROM m WHERE exact OR name ILIKE ANY($1::text[])
       -- Ties (L-lactate vs D-lactate) go to the one in more reactions, usually the one people mean.
       ORDER BY exact DESC, (name ILIKE ANY($2::text[])) DESC, length(name),
                (SELECT count(*) FROM reaction_participant rp WHERE rp.molecule_id = m.id) DESC LIMIT $3`,
      [likes, prefixes, limit, lower, ids, term],
    ),
    // "LDH-A" finds LDHA: symbols are compared without punctuation.
    query(
      `WITH g AS (
         SELECT id, symbol, name, protein_name,
                COALESCE(regexp_replace(lower(symbol), '[^a-z0-9]', '', 'g') = $5 OR upper(id) = ANY($4::text[])
                  OR upper(uniprot_id) = ANY($4::text[]) OR entrez_id = $6, false) AS exact
         FROM gene)
       SELECT id, symbol, name, exact FROM g
       WHERE exact OR symbol ILIKE ANY($2::text[]) OR name ILIKE ANY($1::text[]) OR protein_name ILIKE ANY($1::text[])
       ORDER BY exact DESC, (symbol ILIKE ANY($2::text[])) DESC, length(symbol) LIMIT $3`,
      [likes, prefixes, limit, ids, squash(term), term],
    ),
    // Same-name reactions differ by compartment, so say which.
    query(
      `WITH r AS (
         SELECT id, name, ec_codes,
                COALESCE(upper(id) = ANY($4::text[]) OR $5 = ANY(ec_codes) OR upper(rhea_id) = ANY($4::text[])
                  OR lower(name) = ANY($6::text[]), false) AS exact
         FROM reaction)
       SELECT r.id, r.name, r.ec_codes, r.exact,
              (SELECT string_agg(DISTINCT c.name, ', ')
                 FROM reaction_participant rp JOIN compartment c ON c.id = rp.compartment_id
                WHERE rp.reaction_id = r.id) AS compartments
       FROM r WHERE r.exact OR r.name ILIKE ANY($1::text[])
       ORDER BY r.exact DESC, (r.name ILIKE ANY($2::text[])) DESC, length(r.name), r.id LIMIT $3`,
      [likes, prefixes, limit, ids, term, lower],
    ),
  ]);
  // A gene symbol search ("LDHA") also lists the reactions that gene's enzyme catalyses.
  const exactGenes = genes.filter((g) => g.exact).slice(0, 2);
  const seen = new Set(reactions.map((r) => r.id as string));
  const geneReactions = exactGenes.length
    ? (
        await query(
          `SELECT r.id, r.name, r.ec_codes, g.symbol,
                  (SELECT string_agg(DISTINCT c.name, ', ')
                     FROM reaction_participant rp JOIN compartment c ON c.id = rp.compartment_id
                    WHERE rp.reaction_id = r.id) AS compartments
             FROM claim cl JOIN reaction r ON r.id = cl.reaction_id JOIN gene g ON g.id = cl.gene_id
            WHERE cl.gene_id = ANY($1::text[]) AND cl.predicate = 'catalyzed_by' AND cl.status = 'accepted'
            ORDER BY g.symbol, length(r.name), r.id LIMIT $2`,
          [exactGenes.map((g) => g.id), limit],
        )
      ).filter((r) => !seen.has(r.id as string))
    : [];
  const hits: SearchHit[] = [
    ...pathways.map((p) => ({
      type: "pathway" as const,
      id: p.id,
      label: p.name,
      detail: "Pathway",
      href: `/pathways/${p.id}`,
      exact: !!p.exact,
    })),
    ...genes.map((g) => ({
      type: "gene" as const,
      id: g.id,
      label: g.symbol ?? g.id,
      detail: g.name ?? "Gene",
      href: `/genes/${g.id}`,
      exact: !!g.exact,
    })),
    ...molecules.map((m) => ({
      type: "molecule" as const,
      id: m.id,
      label: m.name,
      detail: m.formula ?? "Molecule",
      href: `/molecules/${m.id}`,
      exact: !!m.exact,
    })),
    ...reactions.map((r) => ({
      type: "reaction" as const,
      id: r.id,
      label: r.name,
      detail: [r.ec_codes?.length ? `EC ${r.ec_codes[0]}` : r.id, r.compartments].filter(Boolean).join(" · "),
      href: `/reactions/${r.id}`,
      exact: !!r.exact,
    })),
    ...geneReactions.map((r) => ({
      type: "reaction" as const,
      id: r.id,
      label: r.name,
      detail: [`Catalysed by ${r.symbol}`, r.ec_codes?.length ? `EC ${r.ec_codes[0]}` : null, r.compartments]
        .filter(Boolean)
        .join(" · "),
      href: `/reactions/${r.id}`,
    })),
  ];
  // Kinds with an exact match come first, so "lactate" leads with the metabolite, not LDHA.
  const exactTypes = new Set(hits.filter((h) => h.exact).map((h) => h.type));
  return hits
    .map((h, i) => ({ h, i }))
    .sort((a, b) => Number(exactTypes.has(b.h.type)) - Number(exactTypes.has(a.h.type)) || a.i - b.i)
    .map(({ h }) => h);
}

export type GapItem = GapFact;

interface GapContext {
  at: number;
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

/** What changes only with a data sync: pathways, compartments, genes, candidates. Cached for a few minutes. */
function gapContext(): Promise<GapContext> {
  const cached = globalThis.__pathwaysGapContext;
  if (cached) {
    return cached.then((c) => {
      if (Date.now() - c.at < 5 * 60_000) return c;
      globalThis.__pathwaysGapContext = undefined;
      return gapContext();
    });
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
    query(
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

export async function genesForPicker(q: string) {
  if (q.trim().length < 1) return [];
  return query(
    `SELECT id, symbol, name FROM gene WHERE symbol ILIKE $1 OR name ILIKE $2
     ORDER BY (symbol ILIKE $1) DESC, length(symbol) LIMIT 8`,
    [`${q.trim()}%`, `%${q.trim()}%`],
  );
}

export interface OverviewNode {
  id: string;
  name: string;
  kind: string;
  category: { id: string; name: string };
  compartment: string | null;
  reactions: number;
  gapReactions: number;
  cluster: { id: string; name: string } | null;
}
export interface OverviewEdge {
  source: string;
  target: string;
  shared: number;
  examples: string[];
}

/**
 * The whole-metabolism overview: one node per metabolic pathway, linked when pathways share
 * metabolites. Cofactors and hub metabolites (in many pathways) are left out so links mean
 * something.
 */
export async function getOverview(): Promise<{ nodes: OverviewNode[]; edges: OverviewEdge[] }> {
  const pathways = (await listPathways()).filter((p) => p.kind === "metabolic");
  const ids = new Set(pathways.map((p) => p.id));
  const rows = await query(
    `SELECT DISTINCT pr.pathway_id, rp.molecule_id, m.name
     FROM pathway_reaction pr
     JOIN pathway p ON p.id = pr.pathway_id AND p.kind = 'metabolic'
     JOIN reaction_participant rp ON rp.reaction_id = pr.reaction_id
     JOIN molecule m ON m.id = rp.molecule_id`,
  );
  const byMolecule = new Map<string, { name: string; pathways: string[] }>();
  for (const r of rows as { pathway_id: string; molecule_id: string; name: string }[]) {
    if (isCurrency(r.name) || !ids.has(r.pathway_id)) continue;
    const e = byMolecule.get(r.molecule_id) ?? { name: r.name, pathways: [] };
    e.pathways.push(r.pathway_id);
    byMolecule.set(r.molecule_id, e);
  }
  const HUB = 8;
  const pairs = new Map<string, { shared: number; examples: string[] }>();
  for (const { name, pathways: ps } of byMolecule.values()) {
    if (ps.length < 2 || ps.length > HUB) continue;
    for (let i = 0; i < ps.length; i++) {
      for (let j = i + 1; j < ps.length; j++) {
        const key = ps[i] < ps[j] ? `${ps[i]}|${ps[j]}` : `${ps[j]}|${ps[i]}`;
        const e = pairs.get(key) ?? { shared: 0, examples: [] };
        e.shared++;
        if (e.examples.length < 4) e.examples.push(name);
        pairs.set(key, e);
      }
    }
  }
  // Keep each pathway's strongest links so the picture stays readable.
  const all = [...pairs.entries()].map(([k, v]) => {
    const [source, target] = k.split("|");
    return { source, target, ...v };
  });
  const keep = new Set<string>();
  const perNode = new Map<string, typeof all>();
  for (const e of all) {
    for (const n of [e.source, e.target]) {
      const list = perNode.get(n) ?? [];
      list.push(e);
      perNode.set(n, list);
    }
  }
  for (const list of perNode.values()) {
    list.sort((a, b) => b.shared - a.shared);
    for (const e of list.slice(0, 4)) keep.add(`${e.source}|${e.target}`);
  }
  const kept = all.filter((e) => keep.has(`${e.source}|${e.target}`));
  const clusters = networkClusters(pathways, kept);
  return {
    nodes: pathways.map((p) => ({
      id: p.id,
      name: p.name,
      kind: p.kind,
      category: p.category,
      compartment: p.compartment,
      reactions: p.reactions,
      gapReactions: p.gapReactions,
      cluster: clusters.get(p.id) ?? null,
    })),
    edges: kept,
  };
}

export interface XrefPathway {
  source_id: string;
  pathway_id: string;
  name: string;
  url: string | null;
}

export async function getXrefPathways(kind: "gene" | "molecule", id: string): Promise<XrefPathway[]> {
  return (await query(
    `SELECT source_id, pathway_id, name, url FROM xref_pathway WHERE entity_kind = $1 AND entity_id = $2 ORDER BY name LIMIT 60`,
    [kind, id],
  )) as unknown as XrefPathway[];
}

export async function getExpression(geneId: string): Promise<{ tissue: string; ntpm: number }[]> {
  return (await query(
    `SELECT tissue, ntpm::float8 AS ntpm FROM gene_expression WHERE gene_id = $1 ORDER BY ntpm DESC`,
    [geneId],
  )) as unknown as { tissue: string; ntpm: number }[];
}

export interface KineticValue {
  kind: "km" | "vmax" | "kcat" | "ph" | "temperature" | "note";
  substrate: string | null;
  value: number | null;
  unit: string | null;
  conditions: string | null;
  text: string;
  pmids: string[];
}

export interface EnzymeKinetics {
  gene_id: string;
  symbol: string;
  uniprot_id: string | null;
  activity_regulation: string | null;
  activity_regulation_pmids: string[];
  subunit: string | null;
  subunit_pmids: string[];
  values: KineticValue[];
}

/**
 * Speed (Km, Vmax, kcat, pH and temperature optimum), regulation and subunits for enzyme genes,
 * from UniProt (importers: enrich "uniprot"). Only genes with some data are returned. Empty when
 * the database hasn't had migration 015 yet.
 */
export async function getEnzymeKinetics(geneIds: string[]): Promise<EnzymeKinetics[]> {
  if (!geneIds.length) return [];
  try {
    const genes = await query(
      `SELECT id AS gene_id, COALESCE(symbol, id) AS symbol, uniprot_id, activity_regulation, activity_regulation_pmids,
              subunit, subunit_pmids
       FROM gene WHERE id = ANY($1::text[]) ORDER BY symbol`,
      [geneIds],
    );
    const values = await query(
      `SELECT gene_id, kind, substrate, value, unit, conditions, text, pmids
       FROM gene_kinetics WHERE gene_id = ANY($1::text[]) ORDER BY gene_id, id`,
      [geneIds],
    );
    const byGene = new Map<string, KineticValue[]>();
    for (const v of values) {
      const list = byGene.get(v.gene_id as string) ?? [];
      list.push({ ...(v as KineticValue), value: v.value === null ? null : Number(v.value) });
      byGene.set(v.gene_id as string, list);
    }
    return genes
      .map((g) => ({ ...(g as EnzymeKinetics), values: byGene.get(g.gene_id as string) ?? [] }))
      .filter((g) => g.values.length || g.activity_regulation || g.subunit);
  } catch (err) {
    if (isMissingSchema(err)) return [];
    throw err;
  }
}

export interface PathwayCredit {
  contributors: { id: string; name: string; accepted: number; last: string }[];
  lastChanged: string | null;
  lastChangedBy: string | null;
}

/** People whose accepted contributions improved this pathway's reactions, and when it last changed. */
export async function getPathwayCredit(id: string): Promise<PathwayCredit> {
  const contributors = (await query(
    `SELECT u.id, u.name, count(*)::int AS accepted, max(coalesce(s.resolved_at, s.created_at))::text AS last
       FROM submission s
       JOIN pathway_reaction pr ON pr.reaction_id = s.reaction_id AND pr.pathway_id = $1
       JOIN app_user u ON u.id = s.user_id
      WHERE s.status = 'accepted'
      GROUP BY u.id, u.name
      ORDER BY accepted DESC, last DESC, u.name`,
    [id],
  )) as PathwayCredit["contributors"];
  const layout = await queryOne(
    `SELECT l.updated_at::text AS at, u.name FROM pathway_layout l LEFT JOIN app_user u ON u.id = l.updated_by WHERE l.pathway_id = $1`,
    [id],
  );
  const latest = contributors.reduce<{ at: string; name: string } | null>(
    (best, c) => (!best || new Date(c.last) > new Date(best.at) ? { at: c.last, name: c.name } : best),
    null,
  );
  let last = latest;
  if (layout && (!last || new Date(layout.at as string) > new Date(last.at))) last = { at: layout.at as string, name: (layout.name as string) ?? null };
  return { contributors, lastChanged: last?.at ?? null, lastChangedBy: last?.name ?? null };
}

export interface GeneDisease {
  disease: string;
  mim_id: string | null;
  description: string | null;
  genes: { id: string; symbol: string }[];
}

/** Diseases UniProt links to any of these genes, one entry per disease with the genes behind it. */
export async function getGeneDiseases(geneIds: string[]): Promise<GeneDisease[]> {
  if (!geneIds.length) return [];
  const rows = await query(
    // to_jsonb: works before migration 014 reaches the database (description is then null).
    `SELECT d.disease, d.mim_id, to_jsonb(d) ->> 'description' AS description, g.id AS gene_id, COALESCE(g.symbol, g.id) AS symbol
     FROM gene_disease d JOIN gene g ON g.id = d.gene_id
     WHERE d.gene_id = ANY($1::text[])
     ORDER BY d.disease, g.symbol`,
    [geneIds],
  );
  const byDisease = new Map<string, GeneDisease>();
  for (const r of rows) {
    const key = r.disease as string;
    const entry = byDisease.get(key) ?? {
      disease: key,
      mim_id: (r.mim_id as string) ?? null,
      description: (r.description as string) ?? null,
      genes: [],
    };
    entry.genes.push({ id: r.gene_id as string, symbol: r.symbol as string });
    byDisease.set(key, entry);
  }
  return [...byDisease.values()];
}

/** Gene ids (from the given list) that UniProt links to at least one disease. */
export async function diseaseLinkedGenes(geneIds: string[]): Promise<Set<string>> {
  if (!geneIds.length) return new Set();
  const rows = await query(`SELECT DISTINCT gene_id FROM gene_disease WHERE gene_id = ANY($1::text[])`, [geneIds]);
  return new Set(rows.map((r) => r.gene_id as string));
}
