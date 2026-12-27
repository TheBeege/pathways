/**
 * Tissue view (server): how strongly each reaction's enzymes are made in a tissue, from the Human
 * Protein Atlas RNA consensus data in gene_expression (filled by Sync data).
 */
import { cachedQuery, query } from "./db";
import { evalGeneRule, TISSUE_THRESHOLD, type TissueLevel } from "./tissue-scale";

declare global {
  var __pathwaysTissues: { at: number; list: Promise<string[]> } | undefined;
  var __pathwaysActiveIn: Map<string, { at: number; ids: Promise<Set<string>> }> | undefined;
}
const TTL = 10 * 60_000;

/** Every tissue with expression data, alphabetical. Empty until HPA data is synced. */
export function listTissues(): Promise<string[]> {
  const c = globalThis.__pathwaysTissues;
  if (c && Date.now() - c.at < TTL) return c.list;
  const list = query(`SELECT DISTINCT tissue FROM gene_expression ORDER BY tissue`).then((rows) => rows.map((r) => r.tissue as string));
  globalThis.__pathwaysTissues = { at: Date.now(), list };
  list.catch(() => (globalThis.__pathwaysTissues = undefined));
  return list;
}

interface ReactionGenes {
  id: string;
  gene_rule: string | null;
  genes: string[];
}

/** Genes named in a rule (Human-GEM uses Ensembl gene ids, the same ids as gene.id). */
function ruleGenes(rule: string | null): string[] {
  return (rule ?? "").split(/[\s()]+/).filter((t) => t && !/^(and|or)$/i.test(t));
}

/**
 * A reaction's level: its gene rule evaluated on the tissue's values ("and" = lowest subunit,
 * "or" = highest isozyme). Reactions without a usable rule take their best-expressed enzyme.
 */
function levelOf(r: ReactionGenes, expr: Map<string, number>): { ntpm: number; gene: string } | null {
  const fromRule = r.gene_rule ? evalGeneRule(r.gene_rule, (g) => expr.get(g)) : null;
  if (fromRule) return fromRule;
  let best: { ntpm: number; gene: string } | null = null;
  for (const g of r.genes) {
    const v = expr.get(g);
    if (v !== undefined && (!best || v > best.ntpm)) best = { ntpm: v, gene: g };
  }
  return best;
}

const REACTION_GENES_SQL = `
  SELECT r.id, r.gene_rule,
    COALESCE((SELECT array_agg(DISTINCT c.gene_id) FROM claim c
              WHERE c.reaction_id = r.id AND c.predicate = 'catalyzed_by' AND c.status = 'accepted'), '{}') AS genes
  FROM reaction r`;

/**
 * Levels for every reaction in a pathway, for one or more tissues: tissue → reaction id → level
 * (with the gene's symbol). Reactions missing from a tissue's map have no enzyme or no data.
 */
export async function pathwayTissueLevels(pathwayId: string, tissues: string[]): Promise<Record<string, Record<string, TissueLevel>>> {
  const reactions = (await query(
    `${REACTION_GENES_SQL} JOIN pathway_reaction pr ON pr.reaction_id = r.id WHERE pr.pathway_id = $1`,
    [pathwayId],
  )) as unknown as ReactionGenes[];
  const geneIds = [...new Set(reactions.flatMap((r) => [...ruleGenes(r.gene_rule), ...(r.genes ?? [])]))];
  const out: Record<string, Record<string, TissueLevel>> = Object.fromEntries(tissues.map((t) => [t, {}]));
  if (!geneIds.length || !tissues.length) return out;
  const rows = await query(
    `SELECT e.gene_id, e.tissue, e.ntpm::float8 AS ntpm, COALESCE(g.symbol, g.id) AS symbol
     FROM gene_expression e JOIN gene g ON g.id = e.gene_id
     WHERE e.gene_id = ANY($1) AND e.tissue = ANY($2)`,
    [geneIds, tissues],
  );
  const symbol = new Map<string, string>();
  const byTissue = new Map<string, Map<string, number>>(tissues.map((t) => [t, new Map()]));
  for (const r of rows) {
    symbol.set(r.gene_id, r.symbol);
    byTissue.get(r.tissue)?.set(r.gene_id, r.ntpm);
  }
  for (const t of tissues) {
    const expr = byTissue.get(t)!;
    for (const r of reactions) {
      const l = levelOf(r, expr);
      if (l) out[t][r.id] = { ntpm: Math.round(l.ntpm * 10) / 10, gene: symbol.get(l.gene) ?? l.gene };
    }
  }
  return out;
}

/**
 * Reactions a tissue runs (level ≥ 1 nTPM), across the whole model. Used by the gap board's tissue
 * filter; cached per tissue since it only changes with a data sync.
 */
export function reactionsActiveIn(tissue: string): Promise<Set<string>> {
  const cache = (globalThis.__pathwaysActiveIn ??= new Map());
  const c = cache.get(tissue);
  if (c && Date.now() - c.at < TTL) return c.ids;
  const ids = (async () => {
    const [reactions, rows] = await Promise.all([
      cachedQuery(REACTION_GENES_SQL) as unknown as Promise<ReactionGenes[]>,
      cachedQuery(`SELECT gene_id, ntpm::float8 AS ntpm FROM gene_expression WHERE tissue = $1`, [tissue]),
    ]);
    const expr = new Map(rows.map((r) => [r.gene_id as string, r.ntpm as number]));
    const active = new Set<string>();
    for (const r of reactions) {
      const l = levelOf(r, expr);
      if (l && l.ntpm >= TISSUE_THRESHOLD) active.add(r.id);
    }
    return active;
  })();
  cache.set(tissue, { at: Date.now(), ids });
  ids.catch(() => cache.delete(tissue));
  return ids;
}

/** Genes (known enzymes or candidates) made in a tissue at ≥ 1 nTPM, from a list. */
export async function genesExpressedIn(tissue: string, geneIds: string[]): Promise<Set<string>> {
  if (!geneIds.length) return new Set();
  const rows = await query(`SELECT gene_id FROM gene_expression WHERE tissue = $1 AND ntpm >= $2 AND gene_id = ANY($3)`, [
    tissue,
    TISSUE_THRESHOLD,
    geneIds,
  ]);
  return new Set(rows.map((r) => r.gene_id as string));
}
