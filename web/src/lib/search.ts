/** Site search: names, synonyms and identifiers across metabolites, genes, reactions and pathways. */
import { query } from "./db";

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
