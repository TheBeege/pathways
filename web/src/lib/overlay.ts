/**
 * Data overlay: map a pasted list of genes and metabolites (optionally with values such as
 * log2 fold changes) onto the network, and rank pathways by over-representation.
 */
import { query } from "./db";
import { isCurrency } from "./domain";

export interface OverlayInput {
  id: string;
  value: number | null;
}

export interface OverlayHit {
  input: string;
  value: number | null;
  kind: "gene" | "molecule";
  id: string;
  label: string;
}

export interface PathwayEnrichment {
  id: string;
  name: string;
  size: number; // genes + metabolites in the pathway
  hits: number;
  geneHits: number;
  moleculeHits: number;
  p: number;
  q: number;
}

export interface OverlayMatch {
  kind: "gene" | "molecule";
  id: string;
  label: string;
}

export interface OverlayResult {
  hits: OverlayHit[];
  unmatched: string[];
  /** Inputs that named something already matched by an earlier line, so they were merged into it. */
  merged: { input: string; sameAs: string; label: string }[];
  /** Close names for unmatched inputs ("2-hydroxyglutarate" → "(S)-2-hydroxyglutarate"). */
  suggestions: Record<string, OverlayMatch[]>;
  enrichment: PathwayEnrichment[];
  hasValues: boolean;
  test: EnrichmentInfo;
}

/** What the enrichment test was run against, so results can be reported honestly. */
export interface EnrichmentInfo {
  /** Genes + metabolites in the tested universe (all pathway members, or the background set). */
  universe: number;
  /** Hits counted in the test (after hub exclusion). */
  tested: number;
  /** The background set as given, and the ids it matched (hits included). */
  background: { given: number; matched: number; genes: string[]; molecules: string[] } | null;
  excludeHubs: boolean;
  /** Hits left out of the test because they are hub metabolites such as ATP. */
  hubsLeftOut: string[];
  dataVersion: string | null;
}

export interface OverlayOptions {
  /** The genes/metabolites the assay could have detected, one per line. Empty = everything in a pathway. */
  background?: string;
  /** Leave hub metabolites (water, ATP, NAD+…) out of the test. Default true. */
  excludeHubs?: boolean;
}

export interface EnrichOptions {
  backgroundGenes?: string[] | null;
  backgroundMolecules?: string[] | null;
  excludeHubs?: boolean;
}

export const MAX_OVERLAY_LINES = 5000;
const MAX_SUGGESTED = 40;

/** One identifier per line, optionally followed by a number (tab, comma, space or semicolon separated). */
export function parseOverlay(text: string): OverlayInput[] {
  const out: OverlayInput[] = [];
  const seen = new Set<string>();
  const lines = text.split(/\r?\n/).slice(0, MAX_OVERLAY_LINES);
  for (const [i, raw] of lines.entries()) {
    const line = raw.trim();
    if (!line || line.startsWith("#")) continue;
    let id: string;
    let valueText: string | undefined;
    if (/[\t,;]/.test(line)) {
      const parts = line.split(/\s*[\t,;]\s*/);
      id = parts[0];
      valueText = parts[1];
    } else {
      // "citric acid 1.5": a trailing number is the value; the rest (spaces allowed) is the id.
      const m = line.match(/^(.*?)\s+([-+]?(?:\d+\.?\d*|\.\d+)(?:e[-+]?\d+)?)$/i);
      id = m ? m[1] : line;
      valueText = m?.[2];
    }
    id = id.trim().replace(/^"|"$/g, "");
    const value = valueText !== undefined && valueText !== "" ? Number(valueText) : NaN;
    // Skip a header row such as "gene, log2FC".
    if (i === 0 && valueText !== undefined && Number.isNaN(value)) continue;
    if (!id || seen.has(id.toLowerCase())) continue;
    seen.add(id.toLowerCase());
    out.push({ id, value: Number.isFinite(value) ? value : null });
  }
  return out;
}

function normalize(id: string): string {
  return id.trim().toLowerCase().replace(/^chebi:/, "").replace(/^hgnc:/, "").replace(/\.\d+$/, "");
}

/** Find genes and metabolites for each normalized key. */
async function lookup(keys: string[]): Promise<Map<string, OverlayMatch[]>> {
  const byKey = new Map<string, OverlayMatch[]>();
  if (!keys.length) return byKey;
  const [genes, molecules] = await Promise.all([
    query(
      `SELECT g.id, g.symbol, k.key
       FROM unnest($1::text[]) AS k(key)
       JOIN gene g ON lower(g.symbol) = k.key OR lower(g.id) = k.key OR lower(g.uniprot_id) = k.key OR g.entrez_id = k.key`,
      [keys],
    ),
    query(
      `SELECT m.id, m.name, k.key
       FROM unnest($1::text[]) AS k(key)
       JOIN molecule m ON lower(m.name) = k.key OR lower(m.id) = k.key
         OR replace(lower(m.chebi_id), 'chebi:', '') = k.key OR lower(m.hmdb_id) = k.key
         OR lower(m.kegg_id) = k.key OR lower(m.metanetx_id) = k.key OR m.pubchem_id = k.key`,
      [keys],
    ),
  ]);
  for (const g of genes) {
    const list = byKey.get(g.key) ?? [];
    list.push({ kind: "gene", id: g.id, label: g.symbol ?? g.id });
    byKey.set(g.key, list);
  }
  for (const m of molecules) {
    const list = byKey.get(m.key) ?? [];
    list.push({ kind: "molecule", id: m.id, label: m.name });
    byKey.set(m.key, list);
  }
  return byKey;
}

/** "(S)-2-hydroxyglutaric acid" → "2-hydroxyglutarate": the core of a name, for near-match lookups. */
export function nameCore(input: string): string {
  let t = input.trim().toLowerCase().replace(/\s+/g, " ");
  t = t.replace(/ic acid$/, "ate").replace(/ous acid$/, "ite");
  for (let i = 0; i < 3; i++) t = t.replace(/^(?:\([rs+-]+\)|[ld]|alpha|beta|cis|trans)-/, "");
  return t;
}

/** Up to three close metabolite names for each unmatched input. */
async function suggest(unmatched: string[]): Promise<Record<string, OverlayMatch[]>> {
  const wanted = unmatched
    .slice(0, MAX_SUGGESTED)
    .map((input) => ({ input, core: nameCore(input) }))
    .filter((x) => x.core.length >= 4 && /[a-z]/.test(x.core));
  if (!wanted.length) return {};
  const pattern = (s: string) => `%${s.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
  const rows = await query(
    `SELECT k.i, s.id, s.name
     FROM unnest($1::text[]) WITH ORDINALITY AS k(pat, i)
     CROSS JOIN LATERAL (
       SELECT m.id, m.name FROM molecule m
       WHERE lower(m.name) LIKE k.pat
       ORDER BY length(m.name), m.name LIMIT 3
     ) s`,
    [wanted.map((w) => pattern(w.core))],
  );
  const out: Record<string, OverlayMatch[]> = {};
  for (const r of rows) {
    const input = wanted[Number(r.i) - 1].input;
    (out[input] ??= []).push({ kind: "molecule", id: r.id, label: r.name });
  }
  return out;
}

export async function resolveOverlay(inputs: OverlayInput[], opts: OverlayOptions = {}): Promise<OverlayResult> {
  const excludeHubs = opts.excludeHubs ?? true;
  const backgroundInputs = opts.background ? parseOverlay(opts.background) : [];
  const keys = [...new Set([...inputs, ...backgroundInputs].map((i) => normalize(i.id)))];
  const empty: OverlayResult = {
    hits: [],
    unmatched: [],
    merged: [],
    suggestions: {},
    enrichment: [],
    hasValues: false,
    test: { universe: 0, tested: 0, background: null, excludeHubs, hubsLeftOut: [], dataVersion: null },
  };
  if (!inputs.length) return empty;

  const byKey = await lookup(keys);
  // A symbol can match a gene and a metabolite name; prefer genes.
  const pick = (id: string) => {
    const matches = byKey.get(normalize(id));
    return matches ? (matches.find((m) => m.kind === "gene") ?? matches[0]) : null;
  };

  const hits: OverlayHit[] = [];
  const unmatched: string[] = [];
  const merged: OverlayResult["merged"] = [];
  const taken = new Map<string, string>();
  for (const input of inputs) {
    const best = pick(input.id);
    if (!best) {
      unmatched.push(input.id);
      continue;
    }
    const key = `${best.kind}:${best.id}`;
    const first = taken.get(key);
    if (first !== undefined) {
      merged.push({ input: input.id, sameAs: first, label: best.label });
      continue;
    }
    taken.set(key, input.id);
    hits.push({ input: input.id, value: input.value, ...best });
  }

  let background: EnrichOptions | null = null;
  let backgroundInfo: EnrichmentInfo["background"] = null;
  if (backgroundInputs.length) {
    const bg = { genes: new Set<string>(), molecules: new Set<string>() };
    let matched = 0;
    for (const b of backgroundInputs) {
      const best = pick(b.id);
      if (!best) continue;
      matched++;
      (best.kind === "gene" ? bg.genes : bg.molecules).add(best.id);
    }
    // Your hits were measured too, so they always belong to the background.
    for (const h of hits) (h.kind === "gene" ? bg.genes : bg.molecules).add(h.id);
    background = { backgroundGenes: [...bg.genes], backgroundMolecules: [...bg.molecules] };
    backgroundInfo = { given: backgroundInputs.length, matched, genes: [...bg.genes], molecules: [...bg.molecules] };
  }

  const geneIds = hits.filter((h) => h.kind === "gene").map((h) => h.id);
  const moleculeIds = hits.filter((h) => h.kind === "molecule").map((h) => h.id);
  const [{ results, info }, suggestions, dataVersion] = await Promise.all([
    enrichWithInfo(geneIds, moleculeIds, { ...background, excludeHubs }),
    suggest(unmatched),
    humanGemVersion(),
  ]);
  const hubIds = excludeHubs ? await hubMoleculeIds() : new Set<string>();

  return {
    hits,
    unmatched,
    merged,
    suggestions,
    enrichment: results,
    hasValues: hits.some((h) => h.value !== null),
    test: {
      ...info,
      background: backgroundInfo,
      excludeHubs,
      hubsLeftOut: hits.filter((h) => h.kind === "molecule" && hubIds.has(h.id)).map((h) => h.label),
      dataVersion,
    },
  };
}

async function humanGemVersion(): Promise<string | null> {
  try {
    const rows = await query(`SELECT version FROM source WHERE id = 'human-gem'`);
    return (rows[0]?.version as string | undefined) ?? null;
  } catch {
    return null;
  }
}

let hubCache: Promise<Set<string>> | null = null;
/** Molecules whose names are currency metabolites (water, ATP, NAD+…), in any compartment. */
function hubMoleculeIds(): Promise<Set<string>> {
  hubCache ??= query(`SELECT id, name FROM molecule`).then(
    (rows) => new Set(rows.filter((r) => isCurrency(r.name as string)).map((r) => r.id as string)),
    (e) => {
      hubCache = null;
      throw e;
    },
  );
  return hubCache;
}

/** Over-representation of the hits in each metabolic pathway (one-sided hypergeometric test, BH-adjusted). */
export async function enrich(geneIds: string[], moleculeIds: string[], opts: EnrichOptions = {}): Promise<PathwayEnrichment[]> {
  return (await enrichWithInfo(geneIds, moleculeIds, opts)).results;
}

async function enrichWithInfo(
  geneIds: string[],
  moleculeIds: string[],
  opts: EnrichOptions,
): Promise<{ results: PathwayEnrichment[]; info: { universe: number; tested: number } }> {
  const none = { results: [], info: { universe: 0, tested: 0 } };
  if (!geneIds.length && !moleculeIds.length) return none;
  const excluded = opts.excludeHubs === false ? [] : [...(await hubMoleculeIds())].map((m) => `m:${m}`);
  const hasBackground = !!(opts.backgroundGenes?.length || opts.backgroundMolecules?.length);
  const backgroundMembers = hasBackground
    ? [...(opts.backgroundGenes ?? []).map((g) => `g:${g}`), ...(opts.backgroundMolecules ?? []).map((m) => `m:${m}`)]
    : null;
  const rows = await query(
    `WITH members AS (
       SELECT DISTINCT pr.pathway_id, 'g:' || c.gene_id AS member
       FROM pathway_reaction pr
       JOIN claim c ON c.reaction_id = pr.reaction_id AND c.predicate = 'catalyzed_by' AND c.status = 'accepted'
       UNION
       SELECT DISTINCT pr.pathway_id, 'm:' || rp.molecule_id
       FROM pathway_reaction pr JOIN reaction_participant rp ON rp.reaction_id = pr.reaction_id
     ),
     metabolic AS (
       SELECT m.* FROM members m JOIN pathway p ON p.id = m.pathway_id AND p.kind = 'metabolic'
       WHERE NOT (m.member = ANY($3::text[]))
         AND ($4::text[] IS NULL OR m.member = ANY($4::text[]))
     )
     SELECT p.id, p.name, count(*)::int AS size,
            count(*) FILTER (WHERE x.member = ANY($1::text[]))::int AS gene_hits,
            count(*) FILTER (WHERE x.member = ANY($2::text[]))::int AS molecule_hits,
            (SELECT count(DISTINCT member)::int FROM metabolic) AS universe,
            (SELECT count(DISTINCT member)::int FROM metabolic WHERE member = ANY($1::text[]) OR member = ANY($2::text[])) AS drawn
     FROM metabolic x JOIN pathway p ON p.id = x.pathway_id
     GROUP BY p.id, p.name`,
    [geneIds.map((g) => `g:${g}`), moleculeIds.map((m) => `m:${m}`), excluded, backgroundMembers],
  );
  if (!rows.length) return none;
  const N = rows[0].universe as number;
  const n = rows[0].drawn as number;
  const results = rows
    .map((r) => {
      const hits = (r.gene_hits as number) + (r.molecule_hits as number);
      return {
        id: r.id as string,
        name: r.name as string,
        size: r.size as number,
        hits,
        geneHits: r.gene_hits as number,
        moleculeHits: r.molecule_hits as number,
        p: hits ? hypergeomSf(hits, N, r.size as number, n) : 1,
        q: 1,
      };
    })
    .filter((r) => r.hits > 0)
    .sort((a, b) => a.p - b.p);
  // Benjamini–Hochberg over all tested pathways.
  const m = rows.length;
  let prev = 1;
  for (let i = results.length - 1; i >= 0; i--) {
    prev = Math.min(prev, (results[i].p * m) / (i + 1));
    results[i].q = Math.min(1, prev);
  }
  return { results, info: { universe: N, tested: n } };
}

const logFactCache: number[] = [0];
function logFact(n: number): number {
  for (let i = logFactCache.length; i <= n; i++) logFactCache[i] = logFactCache[i - 1] + Math.log(i);
  return logFactCache[n];
}
const logChoose = (n: number, k: number) => logFact(n) - logFact(k) - logFact(n - k);

/** P(X >= k) for X ~ Hypergeometric(population N, successes K, draws n). */
export function hypergeomSf(k: number, N: number, K: number, n: number): number {
  let p = 0;
  const denom = logChoose(N, n);
  for (let i = k; i <= Math.min(K, n); i++) {
    if (n - i > N - K) continue;
    p += Math.exp(logChoose(K, i) + logChoose(N - K, n - i) - denom);
  }
  return Math.min(1, p);
}
