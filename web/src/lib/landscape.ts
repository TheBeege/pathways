/**
 * The funding and policy view of the data (docs/use-cases.md UC-23..UC-29): how well each area
 * of human metabolism is understood, signals of how much each matters, what kind of work would
 * close its gaps, who has published nearby, and how that changes over time.
 *
 * Everything here describes what the databases record. It never says what to fund.
 */
import { cache } from "react";
import { cachedQuery, query, queryOne, tableExists } from "./db";
import { CURRENCY, categoryOf, isCurrency } from "./domain";

export type Level = "documented" | "no_paper" | "no_enzyme";

export const LEVELS: Record<Level, { label: string; short: string; color: string; description: string }> = {
  documented: {
    label: "Enzyme known, paper cited",
    short: "Documented",
    color: "#0d9488",
    description: "A human gene is known to carry out the step (or none is needed), and at least one paper is cited.",
  },
  no_paper: {
    label: "Enzyme known, no paper cited",
    short: "No paper cited",
    color: "#d6a249",
    description:
      "A gene is assigned, usually inherited from older models, but no paper is attached. Often a quick literature search.",
  },
  no_enzyme: {
    label: "No known enzyme",
    short: "No known enzyme",
    color: "#b45309",
    description: "The step is thought to happen in human cells, but nobody has identified the gene or enzyme that does it.",
  },
};
export const LEVEL_ORDER: Level[] = ["documented", "no_paper", "no_enzyme"];

/** Plain-language descriptions of each area, for readers without a biochemistry background. */
export const AREA_INFO: Record<string, string> = {
  energy: "How cells turn food into usable energy, and protect themselves from the reactive by-products.",
  carbohydrate: "Breaking down and building sugars: the body's main fuel and a source of building blocks.",
  "amino-acid": "Making and breaking down the building blocks of proteins, and the signalling molecules made from them.",
  nucleotide: "Making and recycling the building blocks of DNA and RNA, and the cell's energy carriers.",
  cofactor: "Using vitamins and other helper molecules that many enzymes need to work.",
  glycan: "Building the sugar chains attached to proteins and cell surfaces, important in immunity and development.",
  lipid: "Fats, cholesterol, hormones made from cholesterol, and the lipids that make up cell membranes.",
  protein: "Breaking down proteins and peptides, and charging amino acids for protein synthesis.",
  xenobiotic: "Processing drugs, toxins and other foreign chemicals so they can be removed from the body.",
  other: "Pathways that don't fit the groups above.",
};

export interface Counts {
  reactions: number;
  documented: number;
  no_paper: number;
  no_enzyme: number;
}

export interface Signals {
  /** Distinct genes that carry out steps in this part of metabolism. */
  genes: number;
  /** Of those, genes UniProt links to at least one disease. null when disease data isn't loaded. */
  diseaseGenes: number | null;
  /** Distinct diseases linked to those genes. */
  diseases: number | null;
  /** Median papers per gene (NCBI gene2pubmed). null when not loaded. */
  medianPapers: number | null;
  /** Other metabolic pathways this one shares metabolites with (cofactors and hubs left out). */
  linkedPathways: number;
}

export interface PathwayLandscape extends Counts {
  id: string;
  name: string;
  area: { id: string; name: string };
  signals: Signals;
}

export interface AreaLandscape extends Counts {
  id: string;
  name: string;
  description: string;
  pathways: PathwayLandscape[];
  signals: Signals;
}

export interface Landscape {
  version: string | null;
  importedAt: string | null;
  totals: Counts;
  areas: AreaLandscape[];
  pathways: PathwayLandscape[];
  loaded: { diseases: boolean; publications: boolean; papers: boolean };
}

export const share = (n: number, of: number) => (of > 0 ? n / of : 0);
export const pct = (n: number, of: number) => `${Math.round(share(n, of) * 100)}%`;

function median(xs: number[]): number | null {
  if (!xs.length) return null;
  const s = [...xs].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : Math.round((s[m - 1] + s[m]) / 2);
}

const HUB = 8;

/** False until migration 009 has run on this database (the weekly data sync applies it). */
export function landscapeReady(): Promise<boolean> {
  return tableExists("landscape_snapshot");
}

async function loadLandscape(): Promise<Landscape> {
  const [meta, rows, geneRows, molRows] = await Promise.all([
    queryOne(`
      SELECT (SELECT version FROM source WHERE id = 'human-gem') AS version,
             (SELECT imported_at FROM source WHERE id = 'human-gem') AS imported_at,
             EXISTS (SELECT 1 FROM gene_disease) AS diseases,
             EXISTS (SELECT 1 FROM gene WHERE publications IS NOT NULL) AS publications,
             EXISTS (SELECT 1 FROM paper) AS papers`),
    cachedQuery(`
      SELECT p.id, p.name, p.kind, pr.reaction_id, k.level
      FROM pathway p
      JOIN pathway_reaction pr ON pr.pathway_id = p.id
      JOIN reaction_knowledge k ON k.reaction_id = pr.reaction_id
      WHERE p.kind = 'metabolic'`),
    cachedQuery(`
      SELECT DISTINCT pr.pathway_id, c.gene_id, g.publications,
             (SELECT count(*)::int FROM gene_disease d WHERE d.gene_id = c.gene_id) AS diseases,
             (SELECT array_agg(d.disease) FROM gene_disease d WHERE d.gene_id = c.gene_id) AS disease_names
      FROM pathway_reaction pr
      JOIN pathway p ON p.id = pr.pathway_id AND p.kind = 'metabolic'
      JOIN claim c ON c.reaction_id = pr.reaction_id AND c.predicate = 'catalyzed_by' AND c.status = 'accepted'
      JOIN gene g ON g.id = c.gene_id`),
    cachedQuery(`
      SELECT DISTINCT pr.pathway_id, rp.molecule_id, m.name
      FROM pathway_reaction pr
      JOIN pathway p ON p.id = pr.pathway_id AND p.kind = 'metabolic'
      JOIN reaction_participant rp ON rp.reaction_id = pr.reaction_id
      JOIN molecule m ON m.id = rp.molecule_id`),
  ]);
  const loaded = { diseases: !!meta?.diseases, publications: !!meta?.publications, papers: !!meta?.papers };

  // Reaction levels, per pathway and per area (a reaction counts once per area).
  const pathwayInfo = new Map<string, { name: string; area: { id: string; name: string } }>();
  const pathwayReactions = new Map<string, Map<string, Level>>();
  const areaReactions = new Map<string, Map<string, Level>>();
  const allReactions = new Map<string, Level>();
  for (const r of rows) {
    if (!pathwayInfo.has(r.id)) pathwayInfo.set(r.id, { name: r.name, area: categoryOf(r.name, r.kind) });
    const area = pathwayInfo.get(r.id)!.area.id;
    for (const [m, key] of [
      [pathwayReactions, r.id],
      [areaReactions, area],
    ] as const) {
      const inner = m.get(key) ?? new Map<string, Level>();
      inner.set(r.reaction_id, r.level);
      m.set(key, inner);
    }
    allReactions.set(r.reaction_id, r.level);
  }
  const countOf = (m: Map<string, Level> | undefined): Counts => {
    const c: Counts = { reactions: 0, documented: 0, no_paper: 0, no_enzyme: 0 };
    for (const level of m?.values() ?? []) {
      c.reactions++;
      c[level]++;
    }
    return c;
  };

  // Genes per pathway and area.
  type GeneInfo = { publications: number | null; diseases: string[] };
  const genesBy = new Map<string, Map<string, GeneInfo>>();
  for (const g of geneRows) {
    const area = pathwayInfo.get(g.pathway_id)?.area.id;
    const info: GeneInfo = { publications: g.publications, diseases: g.disease_names ?? [] };
    for (const key of [g.pathway_id, area ? `area:${area}` : null]) {
      if (!key) continue;
      const m = genesBy.get(key) ?? new Map<string, GeneInfo>();
      m.set(g.gene_id, info);
      genesBy.set(key, m);
    }
  }

  // Pathways linked through shared, non-hub metabolites.
  const byMolecule = new Map<string, string[]>();
  for (const r of molRows) {
    if (isCurrency(r.name) || !pathwayInfo.has(r.pathway_id)) continue;
    const list = byMolecule.get(r.molecule_id) ?? [];
    list.push(r.pathway_id);
    byMolecule.set(r.molecule_id, list);
  }
  const links = new Map<string, Set<string>>();
  for (const ps of byMolecule.values()) {
    if (ps.length < 2 || ps.length > HUB) continue;
    for (const a of ps) for (const b of ps) if (a !== b) (links.get(a) ?? links.set(a, new Set()).get(a)!).add(b);
  }

  const signalsOf = (key: string, linked: number): Signals => {
    const genes = [...(genesBy.get(key)?.values() ?? [])];
    const diseases = new Set(genes.flatMap((g) => g.diseases));
    return {
      genes: genes.length,
      diseaseGenes: loaded.diseases ? genes.filter((g) => g.diseases.length > 0).length : null,
      diseases: loaded.diseases ? diseases.size : null,
      medianPapers: loaded.publications
        ? median(genes.map((g) => g.publications).filter((n): n is number => n !== null))
        : null,
      linkedPathways: linked,
    };
  };

  const pathways: PathwayLandscape[] = [...pathwayInfo.entries()]
    .map(([id, info]) => ({
      id,
      name: info.name,
      area: info.area,
      ...countOf(pathwayReactions.get(id)),
      signals: signalsOf(id, links.get(id)?.size ?? 0),
    }))
    .sort((a, b) => a.name.localeCompare(b.name));

  const areaIds = [...new Set(pathways.map((p) => p.area.id))];
  const areas: AreaLandscape[] = areaIds
    .map((id) => {
      const ps = pathways.filter((p) => p.area.id === id);
      const linked = new Set<string>();
      for (const p of ps) for (const q of links.get(p.id) ?? []) if (pathwayInfo.get(q)?.area.id !== id) linked.add(q);
      return {
        id,
        name: ps[0].area.name,
        description: AREA_INFO[id] ?? "",
        pathways: ps,
        ...countOf(areaReactions.get(id)),
        signals: signalsOf(`area:${id}`, linked.size),
      };
    })
    .sort((a, b) => share(b.no_enzyme, b.reactions) - share(a.no_enzyme, a.reactions));

  return {
    version: meta?.version ?? null,
    importedAt: meta?.imported_at ? new Date(meta.imported_at).toISOString().slice(0, 10) : null,
    totals: countOf(allReactions),
    areas,
    pathways,
    loaded,
  };
}
/** Cached per request, so generateMetadata and the page share one load. */
export const getLandscape = cache(loadLandscape);

// ---------------------------------------------------------------- importance signals (UC-24)

export type SignalKey = "diseaseGenes" | "linkedPathways" | "genes" | "attention";

export const SIGNALS: Record<
  SignalKey,
  { label: string; axis: string; description: string; needs?: keyof Landscape["loaded"]; value: (s: Signals) => number | null }
> = {
  diseaseGenes: {
    label: "Disease links",
    axis: "Genes linked to a disease",
    description: "How many of the genes doing steps here UniProt links to at least one human disease.",
    needs: "diseases",
    value: (s) => s.diseaseGenes,
  },
  linkedPathways: {
    label: "How connected",
    axis: "Other pathways it shares metabolites with",
    description:
      "How many other pathways exchange metabolites with this one. Highly connected pathways affect more of the network when they fail. Cofactors such as ATP are left out.",
    value: (s) => s.linkedPathways,
  },
  genes: {
    label: "Size",
    axis: "Genes involved",
    description: "How many distinct human genes carry out steps here.",
    value: (s) => s.genes,
  },
  attention: {
    label: "Research attention",
    axis: "Median papers per gene",
    description:
      "The median number of PubMed papers per gene (NCBI). Low attention is a reason to look, not proof that something matters less: research attention follows history more than biology.",
    needs: "publications",
    value: (s) => s.medianPapers,
  },
};

export function isSignal(v: unknown): v is SignalKey {
  return typeof v === "string" && v in SIGNALS;
}

// ---------------------------------------------------------------- area detail (UC-25, UC-26)

export type WorkKind = "literature" | "curation" | "sequence_search" | "lab" | "modeling";

export const WORK: Record<WorkKind, { label: string; effort: string; description: string; order: number }> = {
  literature: {
    label: "Literature search",
    effort: "days to weeks",
    description: "The enzyme is known; someone needs to find and attach the paper that shows the step in humans.",
    order: 0,
  },
  curation: {
    label: "Database curation",
    effort: "days",
    description: "The enzyme is known but the chemistry isn't linked to a standard reaction (Rhea or EC number).",
    order: 1,
  },
  sequence_search: {
    label: "Literature and sequence search",
    effort: "weeks to months",
    description:
      "The type of enzyme is known (it has an EC number or Rhea reaction) but not the human gene. Published surveys found answers for about a quarter of such orphan enzymes through literature and database searches alone.",
    order: 2,
  },
  modeling: {
    label: "Computational check, then lab work",
    effort: "months",
    description:
      "A metabolite is made but never used, or used but never made. A missing reaction or transporter needs to be proposed, then tested.",
    order: 3,
  },
  lab: {
    label: "New lab work",
    effort: "months to years",
    description: "Neither the gene nor the type of enzyme is known. Closing this usually needs new experiments.",
    order: 4,
  },
};
export const WORK_ORDER = (Object.keys(WORK) as WorkKind[]).sort((a, b) => WORK[a].order - WORK[b].order);

export interface AreaGap {
  reaction_id: string;
  name: string;
  pathway_id: string;
  pathway_name: string;
  work: WorkKind;
  neighbours: number;
  in_progress: number;
}

export interface Person {
  name: string;
  orcid: string | null;
  affiliation: string | null;
  papers: number;
  latest: number | null;
}

export interface AreaDetail {
  work: Record<WorkKind, { count: number; inProgress: number }>;
  topGaps: AreaGap[];
  diseases: { disease: string; genes: string[] }[];
  people: Person[];
  contributors: { id: string; name: string; accepted: number }[];
  citedPapers: number;
}

/** Work needed to close the gaps in a set of pathways, the most connected open steps, and who is nearby. */
export async function getAreaDetail(pathwayIds: string[]): Promise<AreaDetail> {
  const [reactions, deadEnds, diseases, papers, contributors] = await Promise.all([
    query(
      `SELECT DISTINCT ON (r.id) r.id, r.name, k.level, r.rhea_id, cardinality(r.ec_codes) AS ecs,
              pr.pathway_id, p.name AS pathway_name,
              EXISTS (SELECT 1 FROM gap g WHERE g.reaction_id = r.id AND g.gap_type = 'unmapped_reaction') AS unmapped,
              (SELECT count(DISTINCT compartment_id)::int FROM reaction_participant WHERE reaction_id = r.id) AS compartments,
              (SELECT count(*)::int FROM submission s WHERE s.reaction_id = r.id AND s.status = 'open') AS in_progress,
              (SELECT count(DISTINCT rp2.reaction_id)::int FROM reaction_participant rp
                 JOIN molecule m ON m.id = rp.molecule_id
                 JOIN reaction_participant rp2 ON rp2.molecule_id = rp.molecule_id AND rp2.compartment_id = rp.compartment_id
                WHERE rp.reaction_id = r.id AND rp2.reaction_id <> r.id
                  AND lower(m.name) <> ALL($2::text[])) AS neighbours
       FROM pathway_reaction pr
       JOIN pathway p ON p.id = pr.pathway_id
       JOIN reaction r ON r.id = pr.reaction_id
       JOIN reaction_knowledge k ON k.reaction_id = r.id
       WHERE pr.pathway_id = ANY($1::text[])
       ORDER BY r.id, p.name`,
      [pathwayIds, CURRENCY_LIST],
    ),
    queryOne(
      `SELECT count(DISTINCT (g.molecule_id, g.compartment_id))::int AS n,
              count(DISTINCT (g.molecule_id, g.compartment_id)) FILTER (WHERE EXISTS (
                SELECT 1 FROM submission s WHERE s.status = 'open' AND s.molecule_id = g.molecule_id))::int AS in_progress
       FROM gap g
       JOIN reaction_participant rp ON rp.molecule_id = g.molecule_id AND rp.compartment_id = g.compartment_id
       JOIN pathway_reaction pr ON pr.reaction_id = rp.reaction_id
       WHERE g.gap_type = 'dead_end_metabolite' AND pr.pathway_id = ANY($1::text[])`,
      [pathwayIds],
    ),
    query(
      `SELECT d.disease, array_agg(DISTINCT COALESCE(g.symbol, g.id) ORDER BY COALESCE(g.symbol, g.id)) AS genes
       FROM pathway_reaction pr
       JOIN claim c ON c.reaction_id = pr.reaction_id AND c.predicate = 'catalyzed_by' AND c.status = 'accepted'
       JOIN gene g ON g.id = c.gene_id
       JOIN gene_disease d ON d.gene_id = g.id
       WHERE pr.pathway_id = ANY($1::text[])
       GROUP BY d.disease
       ORDER BY count(DISTINCT g.id) DESC, d.disease
       LIMIT 12`,
      [pathwayIds],
    ),
    query(
      `SELECT DISTINCT pa.pmid, pa.year, pa.authors
       FROM pathway_reaction pr
       JOIN claim c ON c.reaction_id = pr.reaction_id AND c.status = 'accepted'
       JOIN evidence e ON e.claim_id = c.id AND e.kind = 'pmid'
       JOIN paper pa ON pa.pmid = e.ref
       WHERE pr.pathway_id = ANY($1::text[])`,
      [pathwayIds],
    ),
    query(
      `SELECT u.id, u.name, count(DISTINCT s.id)::int AS accepted
       FROM submission s
       JOIN app_user u ON u.id = s.user_id AND u.role <> 'bot'
       JOIN pathway_reaction pr ON pr.reaction_id = s.reaction_id
       WHERE s.status = 'accepted' AND pr.pathway_id = ANY($1::text[])
       GROUP BY u.id, u.name
       ORDER BY accepted DESC, u.name
       LIMIT 12`,
      [pathwayIds],
    ),
  ]);

  const work = Object.fromEntries(WORK_ORDER.map((w) => [w, { count: 0, inProgress: 0 }])) as AreaDetail["work"];
  const gaps: AreaGap[] = [];
  for (const r of reactions) {
    let kind: WorkKind | null = null;
    if (r.level === "no_enzyme") kind = r.rhea_id || r.ecs > 0 ? "sequence_search" : "lab";
    else if (r.unmapped) kind = "curation";
    else if (r.level === "no_paper") kind = "literature";
    if (!kind) continue;
    work[kind].count++;
    if (r.in_progress > 0) work[kind].inProgress++;
    // Transport steps move a metabolite between compartments; they're counted above but not listed as top gaps.
    if (r.level === "no_enzyme" && r.compartments <= 1) {
      gaps.push({
        reaction_id: r.id,
        name: r.name,
        pathway_id: r.pathway_id,
        pathway_name: r.pathway_name,
        work: kind,
        neighbours: r.neighbours,
        in_progress: r.in_progress,
      });
    }
  }
  work.modeling = { count: deadEnds?.n ?? 0, inProgress: deadEnds?.in_progress ?? 0 };

  const people = new Map<string, Person>();
  for (const p of papers) {
    const authors = (typeof p.authors === "string" ? JSON.parse(p.authors) : p.authors) as {
      name: string;
      orcid: string | null;
      affiliation: string | null;
    }[];
    for (const a of authors) {
      const key = a.orcid ?? a.name.toLowerCase();
      const e = people.get(key) ?? { name: a.name, orcid: a.orcid, affiliation: null, papers: 0, latest: null };
      e.papers++;
      if (p.year && (!e.latest || p.year >= e.latest)) {
        e.latest = p.year;
        e.affiliation = a.affiliation ?? e.affiliation;
      } else e.affiliation ??= a.affiliation;
      people.set(key, e);
    }
  }

  return {
    work,
    topGaps: gaps.sort((a, b) => b.neighbours - a.neighbours || a.reaction_id.localeCompare(b.reaction_id)).slice(0, 10),
    diseases: diseases.map((d) => ({ disease: d.disease, genes: d.genes ?? [] })),
    people: [...people.values()]
      .sort((a, b) => b.papers - a.papers || (b.latest ?? 0) - (a.latest ?? 0) || a.name.localeCompare(b.name))
      .slice(0, 15),
    contributors: contributors.map((c) => ({ id: c.id, name: c.name, accepted: c.accepted })),
    citedPapers: papers.length,
  };
}

const CURRENCY_LIST = [...CURRENCY];

// ---------------------------------------------------------------- change over time (UC-28)

export interface TrendPoint extends Counts {
  date: string;
  version: string | null;
}

/** Totals per snapshot date, optionally limited to some pathways. */
export async function getTrend(pathwayIds?: string[]): Promise<TrendPoint[]> {
  const rows = await query(
    `SELECT taken_on::text AS date, max(data_version) AS version,
            sum(reactions)::int AS reactions, sum(documented)::int AS documented,
            sum(no_paper)::int AS no_paper, sum(no_enzyme)::int AS no_enzyme
     FROM landscape_snapshot
     ${pathwayIds ? "WHERE pathway_id = ANY($1::text[])" : ""}
     GROUP BY taken_on ORDER BY taken_on`,
    pathwayIds ? [pathwayIds] : [],
  );
  return rows as TrendPoint[];
}

/** Steps whose enzyme was found through Pathways: accepted enzyme suggestions, newest first. */
export async function getClosedGaps(pathwayIds: string[], limit = 8) {
  return query(
    `SELECT DISTINCT ON (s.id) s.id, s.reaction_id, r.name AS reaction_name, s.citation_kind, s.citation,
            s.resolved_at::date::text AS closed_on, COALESCE(g.symbol, g.id) AS gene
     FROM submission s
     JOIN reaction r ON r.id = s.reaction_id
     JOIN pathway_reaction pr ON pr.reaction_id = s.reaction_id
     LEFT JOIN gene g ON g.id = s.gene_id
     WHERE s.status = 'accepted' AND s.gap_type = 'orphan_reaction' AND pr.pathway_id = ANY($1::text[])
     ORDER BY s.id DESC
     LIMIT ${limit}`,
    [pathwayIds],
  );
}

// ---------------------------------------------------------------- briefing text (UC-27)

export const CAVEATS = [
  "These figures describe what open databases record (Human-GEM and its cited papers), not everything that is known. A step can be well understood in the literature and still be counted here until someone links the paper.",
  "“No known enzyme” means no human gene is assigned to the step in the data, not that the step is impossible to study.",
  "Pathways describes the landscape. It doesn't recommend what to fund or rank researchers.",
];

export function citation(l: Pick<Landscape, "version" | "importedAt">, url: string): string {
  const today = new Date().toISOString().slice(0, 10);
  return `Pathways, human metabolism landscape. Data: Human-GEM ${l.version ?? "(unknown version)"}${
    l.importedAt ? `, imported ${l.importedAt}` : ""
  }. ${url} (accessed ${today}).`;
}

export function headline(c: Counts, scope = "human metabolism"): string {
  return `Of ${c.reactions.toLocaleString("en-US")} known chemical steps in ${scope}, ${c.no_enzyme.toLocaleString(
    "en-US",
  )} (${pct(c.no_enzyme, c.reactions)}) have no known human enzyme, and another ${c.no_paper.toLocaleString(
    "en-US",
  )} (${pct(c.no_paper, c.reactions)}) have an assigned enzyme but no cited paper.`;
}

// ---------------------------------------------------------------- portfolio comparison (UC-29)

export const MAX_PORTFOLIO_CHARS = 200_000;

export interface PortfolioMatch {
  /** What was found in the text, e.g. "HK2" or "PMID 23185017". */
  token: string;
  how: "gene symbol" | "Ensembl id" | "UniProt id" | "PubMed id" | "DOI";
  /** Areas the item touches through the steps it is linked to. */
  areas: string[];
  reactions: number;
}

export interface PortfolioResult {
  matched: PortfolioMatch[];
  unmatched: string[];
  areas: { id: string; name: string; touched: number; openTouched: number; noEnzyme: number; reactions: number }[];
}

/**
 * Find genes and papers in pasted text (gene lists, DOIs, PMIDs or grant abstracts) and show
 * which areas and open steps they touch. Gene symbols in free text must be written in capitals
 * to count, so ordinary words don't match.
 */
export async function comparePortfolio(text: string): Promise<PortfolioResult> {
  const input = text.slice(0, MAX_PORTFOLIO_CHARS);
  const pmids = new Set<string>();
  for (const m of input.matchAll(/(?:pmid:?\s*|pubmed\.ncbi\.nlm\.nih\.gov\/)(\d{5,9})/gi)) pmids.add(m[1]);
  for (const line of input.split(/\n/)) if (/^\s*\d{6,9}\s*$/.test(line)) pmids.add(line.trim());
  const dois = new Set<string>();
  for (const m of input.matchAll(/\b(10\.\d{4,9}\/[^\s"<>,;]+)/g)) dois.add(m[1].replace(/[.)\]]+$/, "").toLowerCase());
  const ensembl = new Set(input.match(/\bENSG\d{11}\b/g) ?? []);
  const uniprot = new Set(input.match(/\b[OPQ][0-9][A-Z0-9]{3}[0-9]\b|\b[A-NR-Z][0-9][A-Z][A-Z0-9]{2}[0-9]\b/g) ?? []);
  const NOT_GENES = new Set(["PMID", "PMCID", "DOI", "DNA", "RNA", "USA", "NIH", "THE", "AND"]);
  const words = new Set(
    (input.match(/\b[A-Z][A-Z0-9-]{1,14}\b/g) ?? []).filter(
      (w) => w.length >= 3 && !NOT_GENES.has(w) && !ensembl.has(w) && !uniprot.has(w) && !/^ENS[A-Z]*\d/.test(w),
    ),
  );

  const [genes, papers, areaRows] = await Promise.all([
    query(
      `SELECT g.id, g.symbol, g.uniprot_id,
              array_agg(DISTINCT c.reaction_id) FILTER (WHERE c.reaction_id IS NOT NULL) AS reactions
       FROM gene g
       LEFT JOIN claim c ON c.gene_id = g.id AND c.predicate = 'catalyzed_by' AND c.status = 'accepted'
       WHERE g.symbol = ANY($1::text[]) OR g.id = ANY($2::text[]) OR g.uniprot_id = ANY($3::text[])
       GROUP BY g.id`,
      [[...words], [...ensembl], [...uniprot]],
    ),
    query(
      `SELECT e.ref AS pmid, p.doi, array_agg(DISTINCT c.reaction_id) AS reactions
       FROM evidence e
       JOIN claim c ON c.id = e.claim_id AND c.status = 'accepted'
       LEFT JOIN paper p ON p.pmid = e.ref
       WHERE e.kind = 'pmid' AND (e.ref = ANY($1::text[]) OR lower(p.doi) = ANY($2::text[]))
       GROUP BY e.ref, p.doi`,
      [[...pmids], [...dois]],
    ),
    cachedQuery(
      `SELECT p.id AS pathway_id, p.name, p.kind, pr.reaction_id, k.level
       FROM pathway p
       JOIN pathway_reaction pr ON pr.pathway_id = p.id
       JOIN reaction_knowledge k ON k.reaction_id = pr.reaction_id
       WHERE p.kind = 'metabolic'`,
    ),
  ]);

  const reactionAreas = new Map<string, Set<string>>();
  const areaInfo = new Map<string, { name: string; reactions: Set<string>; noEnzyme: Set<string> }>();
  const levelOf = new Map<string, Level>();
  for (const r of areaRows) {
    const area = categoryOf(r.name, r.kind);
    (reactionAreas.get(r.reaction_id) ?? reactionAreas.set(r.reaction_id, new Set()).get(r.reaction_id)!).add(area.id);
    const a = areaInfo.get(area.id) ?? { name: area.name, reactions: new Set(), noEnzyme: new Set() };
    a.reactions.add(r.reaction_id);
    if (r.level === "no_enzyme") a.noEnzyme.add(r.reaction_id);
    areaInfo.set(area.id, a);
    levelOf.set(r.reaction_id, r.level);
  }

  const matched: PortfolioMatch[] = [];
  const touchedBy = new Map<string, Set<string>>();
  const record = (token: string, how: PortfolioMatch["how"], reactions: string[]) => {
    const areas = new Set<string>();
    for (const rid of reactions) {
      for (const a of reactionAreas.get(rid) ?? []) {
        areas.add(a);
        (touchedBy.get(a) ?? touchedBy.set(a, new Set()).get(a)!).add(rid);
      }
    }
    matched.push({ token, how, areas: [...areas].map((a) => areaInfo.get(a)?.name ?? a).sort(), reactions: reactions.length });
  };
  const seenGenes = new Set<string>();
  for (const g of genes) {
    if (seenGenes.has(g.id)) continue;
    seenGenes.add(g.id);
    const how = ensembl.has(g.id) ? "Ensembl id" : g.uniprot_id && uniprot.has(g.uniprot_id) ? "UniProt id" : "gene symbol";
    record(how === "gene symbol" ? g.symbol : how === "Ensembl id" ? g.id : g.uniprot_id, how, g.reactions ?? []);
  }
  const foundPmids = new Set<string>();
  const foundDois = new Set<string>();
  for (const p of papers) {
    const viaDoi = p.doi && dois.has(String(p.doi).toLowerCase()) && !pmids.has(p.pmid);
    if (viaDoi) foundDois.add(String(p.doi).toLowerCase());
    else foundPmids.add(p.pmid);
    record(viaDoi ? `doi:${p.doi}` : `PMID ${p.pmid}`, viaDoi ? "DOI" : "PubMed id", p.reactions ?? []);
  }

  const foundSymbols = new Set(genes.map((g) => g.symbol));
  const unmatched = [
    ...[...pmids].filter((p) => !foundPmids.has(p)).map((p) => `PMID ${p}`),
    ...[...dois].filter((d) => !foundDois.has(d)).map((d) => `doi:${d}`),
    ...[...ensembl].filter((e) => !seenGenes.has(e)),
    // Only report capitalised words as unmatched when the input looks like a list, not prose.
    ...(input.split(/\s+/).length < 400 && input.split("\n").length >= input.split(/\s+/).length / 2
      ? [...words].filter((w) => !foundSymbols.has(w))
      : []),
  ];

  const areas = [...areaInfo.entries()]
    .map(([id, a]) => {
      const touched = touchedBy.get(id) ?? new Set<string>();
      return {
        id,
        name: a.name,
        touched: touched.size,
        openTouched: [...touched].filter((r) => levelOf.get(r) !== "documented").length,
        noEnzyme: a.noEnzyme.size,
        reactions: a.reactions.size,
      };
    })
    .sort((x, y) => y.touched - x.touched || share(y.noEnzyme, y.reactions) - share(x.noEnzyme, x.reactions));

  return { matched: matched.sort((a, b) => b.reactions - a.reactions), unmatched: unmatched.slice(0, 200), areas };
}
