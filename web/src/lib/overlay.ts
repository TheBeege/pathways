/**
 * Data overlay: map a pasted list of genes and metabolites (optionally with values such as
 * log2 fold changes) onto the network, and rank pathways by over-representation.
 */
import { query } from "./db";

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

export interface OverlayResult {
  hits: OverlayHit[];
  unmatched: string[];
  enrichment: PathwayEnrichment[];
  hasValues: boolean;
}

export const MAX_OVERLAY_LINES = 5000;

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

export async function resolveOverlay(inputs: OverlayInput[]): Promise<OverlayResult> {
  const keys = [...new Set(inputs.map((i) => normalize(i.id)))];
  if (!keys.length) return { hits: [], unmatched: [], enrichment: [], hasValues: false };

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

  const byKey = new Map<string, { kind: "gene" | "molecule"; id: string; label: string }[]>();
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

  const hits: OverlayHit[] = [];
  const unmatched: string[] = [];
  const taken = new Set<string>();
  for (const input of inputs) {
    const matches = byKey.get(normalize(input.id));
    if (!matches) {
      unmatched.push(input.id);
      continue;
    }
    // A symbol can match a gene and a metabolite name; prefer genes, keep the first of each.
    const best = matches.find((m) => m.kind === "gene") ?? matches[0];
    const key = `${best.kind}:${best.id}`;
    if (taken.has(key)) continue;
    taken.add(key);
    hits.push({ input: input.id, value: input.value, ...best });
  }

  return {
    hits,
    unmatched,
    enrichment: await enrich(
      hits.filter((h) => h.kind === "gene").map((h) => h.id),
      hits.filter((h) => h.kind === "molecule").map((h) => h.id),
    ),
    hasValues: hits.some((h) => h.value !== null),
  };
}

/** Over-representation of the hits in each metabolic pathway (one-sided hypergeometric test, BH-adjusted). */
export async function enrich(geneIds: string[], moleculeIds: string[]): Promise<PathwayEnrichment[]> {
  if (!geneIds.length && !moleculeIds.length) return [];
  const rows = await query(
    `WITH members AS (
       SELECT DISTINCT pr.pathway_id, 'g:' || c.gene_id AS member
       FROM pathway_reaction pr
       JOIN claim c ON c.reaction_id = pr.reaction_id AND c.predicate = 'catalyzed_by' AND c.status = 'accepted'
       UNION
       SELECT DISTINCT pr.pathway_id, 'm:' || rp.molecule_id
       FROM pathway_reaction pr JOIN reaction_participant rp ON rp.reaction_id = pr.reaction_id
     ),
     metabolic AS (SELECT m.* FROM members m JOIN pathway p ON p.id = m.pathway_id AND p.kind = 'metabolic')
     SELECT p.id, p.name, count(*)::int AS size,
            count(*) FILTER (WHERE x.member = ANY($1::text[]))::int AS gene_hits,
            count(*) FILTER (WHERE x.member = ANY($2::text[]))::int AS molecule_hits,
            (SELECT count(DISTINCT member)::int FROM metabolic) AS universe,
            (SELECT count(DISTINCT member)::int FROM metabolic WHERE member = ANY($1::text[]) OR member = ANY($2::text[])) AS drawn
     FROM metabolic x JOIN pathway p ON p.id = x.pathway_id
     GROUP BY p.id, p.name`,
    [geneIds.map((g) => `g:${g}`), moleculeIds.map((m) => `m:${m}`)],
  );
  if (!rows.length) return [];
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
  return results;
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
