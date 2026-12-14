/**
 * Paper-first contributions: paste a PMID or DOI, see which reactions the paper is likely about,
 * and confirm what it shows. Metadata and the abstract come from Europe PMC; suggestions come from
 * gene symbols and metabolite names found in the title and abstract.
 */
import { query } from "./db";
import { isCurrency, parseCitation, reactionTitle, type Participant } from "./domain";

export interface PaperInfo {
  citation: { kind: "pmid" | "doi" | "url"; ref: string };
  pmid: string | null;
  doi: string | null;
  title: string | null;
  authors: string | null;
  journal: string | null;
  year: number | null;
  abstract: string | null;
  /** Where the details came from: Europe PMC, papers already cited here, or nowhere (details unavailable). */
  source: "europepmc" | "local" | "none";
}

export interface SuggestedReaction {
  id: string;
  title: string;
  /** Genes from the paper that encode this reaction's enzyme. */
  genes: { id: string; symbol: string }[];
  /** Metabolites from the paper that take part in it. */
  molecules: string[];
  /** Genes already linked to the reaction, as candidates for "this paper shows the enzyme". */
  enzymes: { id: string; symbol: string }[];
  alreadyCited: boolean;
  orphan: boolean;
  score: number;
}

const EUROPE_PMC = "https://www.ebi.ac.uk/europepmc/webservices/rest/search";
const MAX_SUGGESTIONS = 20;

const stripTags = (s: string) =>
  s
    .replace(/<[^>]+>/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/\s+/g, " ")
    .trim();

/** Parse one Europe PMC "core" search result. Exported for tests. */
export function parseEuropePmc(json: unknown): Omit<PaperInfo, "citation" | "source"> | null {
  const r = (json as { resultList?: { result?: Record<string, unknown>[] } })?.resultList?.result?.[0];
  if (!r) return null;
  const journal = (r.journalInfo as { journal?: { title?: string } } | undefined)?.journal?.title ?? null;
  const year = Number(r.pubYear);
  return {
    pmid: (r.pmid as string) ?? null,
    doi: (r.doi as string) ?? null,
    title: r.title ? stripTags(String(r.title)).replace(/\.$/, "") : null,
    authors: (r.authorString as string) ?? null,
    journal,
    year: Number.isFinite(year) && year > 0 ? year : null,
    abstract: r.abstractText ? stripTags(String(r.abstractText)) : null,
  };
}

async function fromEuropePmc(c: { kind: string; ref: string }): Promise<Omit<PaperInfo, "citation" | "source"> | null> {
  const q = c.kind === "pmid" ? `EXT_ID:${c.ref} AND SRC:MED` : `DOI:"${c.ref.replace(/"/g, "")}"`;
  const url = `${EUROPE_PMC}?query=${encodeURIComponent(q)}&resultType=core&format=json&pageSize=1`;
  try {
    const res = await fetch(url, { signal: AbortSignal.timeout(8000), next: { revalidate: 86_400 } });
    if (!res.ok) return null;
    return parseEuropePmc(await res.json());
  } catch {
    return null;
  }
}

async function fromLocal(c: { kind: string; ref: string }): Promise<Omit<PaperInfo, "citation" | "source"> | null> {
  try {
    const rows = await query(
      `SELECT pmid, doi, title, journal, year, authors FROM paper
       WHERE ($1 = 'pmid' AND pmid = $2) OR ($1 = 'doi' AND lower(doi) = lower($2)) LIMIT 1`,
      [c.kind, c.ref],
    );
    const p = rows[0];
    if (!p) return null;
    const names = ((p.authors as { name?: string }[] | null) ?? []).map((a) => a.name).filter(Boolean) as string[];
    return {
      pmid: p.pmid as string,
      doi: (p.doi as string) ?? null,
      title: (p.title as string) ?? null,
      authors: names.length ? names.slice(0, 6).join(", ") + (names.length > 6 ? ", et al." : "") : null,
      journal: (p.journal as string) ?? null,
      year: (p.year as number) ?? null,
      abstract: null,
    };
  } catch {
    return null; // paper table not migrated yet
  }
}

export async function lookupPaper(raw: string): Promise<PaperInfo | null> {
  const citation = parseCitation(raw);
  if (!citation) return null;
  if (citation.kind === "url") return { citation, pmid: null, doi: null, title: null, authors: null, journal: null, year: null, abstract: null, source: "none" };
  const remote = await fromEuropePmc(citation);
  if (remote) return { citation, ...remote, source: "europepmc" };
  const local = await fromLocal(citation);
  if (local) return { citation, ...local, source: "local" };
  return {
    citation,
    pmid: citation.kind === "pmid" ? citation.ref : null,
    doi: citation.kind === "doi" ? citation.ref : null,
    title: null,
    authors: null,
    journal: null,
    year: null,
    abstract: null,
    source: "none",
  };
}

let namesCache: Promise<Map<string, { ids: string[]; name: string }>> | null = null;
/** Lower-cased metabolite name → its display name and molecule ids (one per compartment). Currency metabolites left out. */
function moleculeNames(): Promise<Map<string, { ids: string[]; name: string }>> {
  namesCache ??= query(`SELECT id, name FROM molecule WHERE length(name) >= 4`).then(
    (rows) => {
      const m = new Map<string, { ids: string[]; name: string }>();
      for (const r of rows) {
        const name = String(r.name);
        if (isCurrency(name)) continue;
        const key = name.toLowerCase();
        (m.get(key) ?? m.set(key, { ids: [], name }).get(key)!).ids.push(String(r.id));
      }
      return m;
    },
    (e) => {
      namesCache = null;
      throw e;
    },
  );
  return namesCache;
}

const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** Gene symbols and metabolite names that appear in a piece of text. Exported for tests. */
export function findMentions(
  text: string,
  symbols: Set<string>,
  names: Iterable<string>,
): { symbols: string[]; names: string[] } {
  const foundSymbols = new Set<string>();
  for (const token of text.match(/\b[A-Z][A-Z0-9-]{1,11}\b/g) ?? []) {
    if (symbols.has(token)) foundSymbols.add(token);
  }
  // "lactic acid" → "lactate", so acid names match the anion names the model uses.
  const lower = text.toLowerCase().replace(/\b(\w+)ic acid\b/g, "$1ate");
  const foundNames = new Set<string>();
  for (const name of names) {
    if (name.length < 4 || !lower.includes(name)) continue;
    if (new RegExp(`(^|[^a-z0-9-])${escapeRe(name)}($|[^a-z0-9-])`).test(lower)) foundNames.add(name);
  }
  // Drop names inside longer found names ("glutarate" inside "2-hydroxyglutarate").
  const names2 = [...foundNames].filter((n) => ![...foundNames].some((o) => o !== n && o.includes(n)));
  return { symbols: [...foundSymbols], names: names2 };
}

/** Reactions the paper is likely about, best first. */
export async function suggestReactions(paper: PaperInfo, extraIds: string[] = []): Promise<SuggestedReaction[]> {
  const text = [paper.title, paper.abstract].filter(Boolean).join(". ");
  let geneIds: string[] = [];
  let moleculeIds: string[] = [];
  const geneSymbol = new Map<string, string>();
  const moleculeName = new Map<string, string>();
  if (text) {
    const tokens = [...new Set(text.match(/\b[A-Z][A-Z0-9-]{1,11}\b/g) ?? [])];
    const genes = tokens.length ? await query(`SELECT id, symbol FROM gene WHERE symbol = ANY($1::text[])`, [tokens]) : [];
    const names = await moleculeNames();
    const found = findMentions(text, new Set(genes.map((g) => String(g.symbol))), names.keys());
    for (const g of genes) {
      if (!found.symbols.includes(String(g.symbol))) continue;
      geneIds.push(String(g.id));
      geneSymbol.set(String(g.id), String(g.symbol));
    }
    for (const n of found.names) {
      const entry = names.get(n);
      for (const id of entry?.ids ?? []) {
        moleculeIds.push(id);
        moleculeName.set(id, entry!.name);
      }
    }
  }
  geneIds = [...new Set(geneIds)];
  moleculeIds = [...new Set(moleculeIds)];
  const extras = extraIds.filter((id) => /^[A-Za-z0-9_.-]{1,40}$/.test(id)).slice(0, 10);
  if (!geneIds.length && !moleculeIds.length && !extras.length) return [];

  const rows = await query(
    `WITH by_gene AS (
       SELECT c.reaction_id, array_agg(DISTINCT c.gene_id) AS genes
       FROM claim c WHERE c.predicate = 'catalyzed_by' AND c.status = 'accepted' AND c.gene_id = ANY($1::text[])
       GROUP BY c.reaction_id
     ),
     by_mol AS (
       SELECT rp.reaction_id, array_agg(DISTINCT rp.molecule_id) AS molecules
       FROM reaction_participant rp WHERE rp.molecule_id = ANY($2::text[])
       GROUP BY rp.reaction_id
     ),
     candidates AS (
       SELECT coalesce(g.reaction_id, m.reaction_id) AS id, coalesce(g.genes, '{}') AS genes, coalesce(m.molecules, '{}') AS molecules
       FROM by_gene g FULL JOIN by_mol m ON m.reaction_id = g.reaction_id
       UNION ALL
       SELECT id, '{}', '{}' FROM reaction WHERE id = ANY($3::text[])
     )
     SELECT id, array_agg(DISTINCT gene) FILTER (WHERE gene IS NOT NULL) AS genes,
            array_agg(DISTINCT mol) FILTER (WHERE mol IS NOT NULL) AS molecules
     FROM candidates
     LEFT JOIN LATERAL unnest(genes) AS gene ON true
     LEFT JOIN LATERAL unnest(molecules) AS mol ON true
     GROUP BY id`,
    [geneIds, moleculeIds, extras],
  );

  const scored = rows
    .map((r) => {
      const genes = (r.genes as string[] | null) ?? [];
      const mols = [...new Set(((r.molecules as string[] | null) ?? []).map((m) => moleculeName.get(m) ?? m))];
      const extra = extras.includes(String(r.id));
      return { id: String(r.id), genes, mols, extra, score: (extra ? 100 : 0) + genes.length * 3 + mols.length };
    })
    // One shared metabolite alone says little; keep a reaction if a gene matches, two or more metabolites do, or it was added by hand.
    .filter((r) => r.extra || r.genes.length > 0 || r.mols.length >= 2)
    .sort((a, b) => b.score - a.score || a.id.localeCompare(b.id))
    .slice(0, MAX_SUGGESTIONS);
  if (!scored.length) return [];

  const ids = scored.map((s) => s.id);
  const [details, participants, enzymes, cited] = await Promise.all([
    query(
      `SELECT r.id, r.name, EXISTS (SELECT 1 FROM gap WHERE gap.reaction_id = r.id AND gap.gap_type = 'orphan_reaction') AS orphan
       FROM reaction r WHERE r.id = ANY($1::text[])`,
      [ids],
    ),
    query(
      `SELECT rp.reaction_id, m.name, rp.stoichiometry::float AS stoichiometry
       FROM reaction_participant rp JOIN molecule m ON m.id = rp.molecule_id WHERE rp.reaction_id = ANY($1::text[])`,
      [ids],
    ),
    query(
      `SELECT DISTINCT c.reaction_id, g.id, coalesce(g.symbol, g.id) AS symbol
       FROM claim c JOIN gene g ON g.id = c.gene_id
       WHERE c.predicate = 'catalyzed_by' AND c.status = 'accepted' AND c.reaction_id = ANY($1::text[])`,
      [ids],
    ),
    query(
      `SELECT DISTINCT c.reaction_id FROM claim c JOIN evidence e ON e.claim_id = c.id
       WHERE c.reaction_id = ANY($1::text[]) AND e.kind = $2 AND lower(e.ref) = lower($3)`,
      [ids, paper.citation.kind, paper.citation.ref],
    ),
  ]);
  const detail = new Map(details.map((d) => [String(d.id), d]));
  const parts = new Map<string, Participant[]>();
  for (const p of participants) {
    const list = parts.get(String(p.reaction_id)) ?? [];
    list.push({ name: String(p.name), stoichiometry: Number(p.stoichiometry) } as Participant);
    parts.set(String(p.reaction_id), list);
  }
  const enzymesBy = new Map<string, { id: string; symbol: string }[]>();
  for (const e of enzymes) {
    const list = enzymesBy.get(String(e.reaction_id)) ?? [];
    list.push({ id: String(e.id), symbol: String(e.symbol) });
    enzymesBy.set(String(e.reaction_id), list);
  }
  const citedSet = new Set(cited.map((c) => String(c.reaction_id)));

  return scored
    .filter((s) => detail.has(s.id))
    .map((s) => {
      const d = detail.get(s.id)!;
      return {
        id: s.id,
        title: reactionTitle(String(d.name ?? ""), s.id, parts.get(s.id)),
        genes: s.genes.map((g) => ({ id: g, symbol: geneSymbol.get(g) ?? g })),
        molecules: s.mols,
        enzymes: enzymesBy.get(s.id) ?? [],
        alreadyCited: citedSet.has(s.id),
        orphan: Boolean(d.orphan),
        score: s.score,
      };
    });
}
