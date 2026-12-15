/**
 * Data overlay: map a pasted list of genes and metabolites (optionally with values such as
 * log2 fold changes) onto the network, and rank pathways by over-representation.
 * Reaction IDs (Human-GEM MAR, BiGG, Rhea, MetaNetX) with values are read as fluxes and drawn
 * as arrow thickness on the maps (Escher's "reaction data").
 */
import { query } from "./db";
import { isCurrency } from "./domain";
import { processOf } from "./grouping";

export interface OverlayInput {
  id: string;
  value: number | null;
  /** One value per sample column, when the list has several (value = values[0]). */
  values?: (number | null)[];
}

export type OverlayKind = "gene" | "molecule" | "reaction";

export interface OverlayHit {
  input: string;
  value: number | null;
  kind: OverlayKind;
  id: string;
  label: string;
  values?: (number | null)[];
  /** Reactions only: every Human-GEM reaction the ID names (a Rhea or MetaNetX ID can name several, e.g. one per compartment). */
  ids?: string[];
}

/** A pathway with reactions from your list (flux data), ranked by how many of its reactions you gave. */
export interface ReactionPathway {
  id: string;
  name: string;
  /** Your reactions in this pathway. */
  hits: number;
  /** Reactions in the pathway. */
  size: number;
  /** Of your reactions here, how many carry flux (non-zero value in the first sample). */
  active: number;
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
  /** Which of your items are in this pathway, as "g:<gene id>" / "m:<molecule id>". */
  hitIds: string[];
}

/** Pathways grouped by what they do (the same areas as the pathways list), Reactome-style. */
export interface AreaEnrichment {
  id: string;
  name: string;
  /** Distinct genes and metabolites from your list in any pathway of this area. */
  hits: number;
  /** Distinct genes and metabolites in this area's pathways (in the tested set). */
  size: number;
  bestQ: number;
  pathways: string[];
}

export interface OverlayMatch {
  kind: OverlayKind;
  id: string;
  label: string;
  ids?: string[];
}

export interface OverlayResult {
  hits: OverlayHit[];
  unmatched: string[];
  /** Inputs that named something already matched by an earlier line, so they were merged into it. */
  merged: { input: string; sameAs: string; label: string }[];
  /** Close names for unmatched inputs ("2-hydroxyglutarate" → "(S)-2-hydroxyglutarate"). */
  suggestions: Record<string, OverlayMatch[]>;
  enrichment: PathwayEnrichment[];
  areas: AreaEnrichment[];
  /** Pathways holding the reactions in your list (empty when it has none). */
  reactionPathways: ReactionPathway[];
  hasValues: boolean;
  /** Names of the value columns (samples); empty when the list has no values. */
  columns: string[];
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
  /** Names of the value columns, from parseOverlayTable. */
  columns?: string[];
}

export interface EnrichOptions {
  backgroundGenes?: string[] | null;
  backgroundMolecules?: string[] | null;
  excludeHubs?: boolean;
}

export const MAX_OVERLAY_LINES = 5000;
const MAX_SUGGESTED = 40;

const NUMBER = /^[-+]?(?:\d+\.?\d*|\.\d+)(?:e[-+]?\d+)?$/i;
export const MAX_SAMPLES = 50;

/** One identifier per line, optionally followed by a number (tab, comma, space or semicolon separated). */
export function parseOverlay(text: string): OverlayInput[] {
  return parseOverlayTable(text).items;
}

/**
 * One identifier per line, followed by zero or more numbers (one per sample, e.g. time points).
 * A first row with words instead of numbers ("gene, 0h, 6h") names the value columns.
 */
export function parseOverlayTable(text: string): { items: OverlayInput[]; columns: string[] } {
  const items: OverlayInput[] = [];
  const seen = new Set<string>();
  let columns: string[] | null = null;
  let width = 0;
  let first = true;
  for (const raw of text.split(/\r?\n/).slice(0, MAX_OVERLAY_LINES)) {
    const line = raw.trim();
    if (!line || line.startsWith("#")) continue;
    let id: string;
    let cells: string[];
    if (/[\t,;]/.test(line)) {
      const parts = line.split(/[\t,;]/).map((c) => c.trim());
      id = parts[0];
      cells = parts.slice(1);
    } else {
      // "citric acid 1.5 2.0": trailing numbers are values; the rest (spaces allowed) is the id.
      const tokens = line.split(/\s+/);
      let k = tokens.length;
      while (k > 1 && NUMBER.test(tokens[k - 1])) k--;
      id = tokens.slice(0, k).join(" ");
      cells = tokens.slice(k);
    }
    cells = cells.slice(0, MAX_SAMPLES);
    const wasFirst = first;
    first = false;
    // A header row such as "gene, log2FC" names the columns.
    if (wasFirst && cells.some((c) => c !== "" && !NUMBER.test(c))) {
      columns = cells.map((c, i) => c.replace(/^"|"$/g, "") || `Value ${i + 1}`);
      continue;
    }
    id = id.trim().replace(/^"|"$/g, "");
    if (!id || seen.has(id.toLowerCase())) continue;
    seen.add(id.toLowerCase());
    const values = cells.map((c) => (NUMBER.test(c) ? Number(c) : null));
    while (values.length && values[values.length - 1] === null) values.pop();
    width = Math.max(width, values.length);
    items.push({ id, value: values[0] ?? null, values });
  }
  const names = (columns ?? []).slice(0, width);
  for (let i = names.length; i < width; i++) names.push(width === 1 ? "Value" : `Sample ${i + 1}`);
  return { items, columns: names };
}

function normalize(id: string): string {
  return id.trim().toLowerCase().replace(/^chebi:/, "").replace(/^hgnc:/, "").replace(/\.\d+$/, "");
}

/**
 * The reaction ID a key could be: "R_LDH_L" (BiGG in SBML) and "bigg:LDH_L" → "ldh_l",
 * "MetaNetX:MNXR101040" → "mnxr101040". Rhea keeps its "rhea:" prefix, as stored.
 */
export function reactionKey(key: string): string {
  return key.replace(/^(?:bigg(?:\.reaction)?:|metanetx(?:\.reaction)?:|r_)/, "");
}

/** An ID that can only be a reaction, so it never needs the list's majority to decide. */
const REACTION_ONLY = /^(?:mar\d|mnxr|rhea:|(?:bigg|metanetx)(?:\.reaction)?:|r_)/;

/** Find genes, metabolites and reactions for each normalized key. */
async function lookup(keys: string[]): Promise<Map<string, OverlayMatch[]>> {
  const byKey = new Map<string, OverlayMatch[]>();
  if (!keys.length) return byKey;
  const rkeys = keys.map(reactionKey);
  const [genes, molecules, reactions] = await Promise.all([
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
    // BiGG, Rhea and MetaNetX cells can hold several IDs ("A1E;GalMr"), so explode them first.
    query(
      `WITH ids AS (
         SELECT r.id, r.name, r.bigg_id, x.key
         FROM reaction r
         CROSS JOIN LATERAL unnest(
           ARRAY[lower(r.id)]
           || string_to_array(lower(coalesce(r.bigg_id, '')), ';')
           || string_to_array(lower(coalesce(r.rhea_id, '')), ';')
           || string_to_array(lower(coalesce(r.metanetx_id, '')), ';')
         ) AS x(key)
         WHERE x.key <> ''
       )
       SELECT DISTINCT k.key, ids.id, ids.name, ids.bigg_id
       FROM unnest($1::text[], $2::text[]) AS k(key, rkey)
       JOIN ids ON ids.key = trim(k.rkey)
       ORDER BY k.key, ids.id`,
      [keys, rkeys],
    ),
  ]);
  const rxByKey = new Map<string, { id: string; name: string; bigg: string | null }[]>();
  for (const r of reactions) {
    const list = rxByKey.get(r.key) ?? [];
    list.push({ id: r.id, name: r.name, bigg: r.bigg_id });
    rxByKey.set(r.key, list);
  }
  for (const [key, list] of rxByKey) {
    const first = list[0];
    const named = first.name && first.name !== first.id ? first.name : (first.bigg?.split(";")[0] ?? first.id);
    const label = list.length === 1 ? named : `${named} (${list.length} reactions)`;
    byKey.set(key, [{ kind: "reaction", id: first.id, label, ids: list.map((r) => r.id) }]);
  }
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
    areas: [],
    reactionPathways: [],
    hasValues: false,
    columns: [],
    test: { universe: 0, tested: 0, background: null, excludeHubs, hubsLeftOut: [], dataVersion: null },
  };
  if (!inputs.length) return empty;

  const byKey = await lookup(keys);
  // Some BiGG reaction IDs are also gene symbols (CS, ALOX5). Read those as reactions when most of
  // the list is reactions (a flux table), and as genes otherwise.
  let reactionVotes = 0;
  let otherVotes = 0;
  for (const i of inputs) {
    const kinds = new Set((byKey.get(normalize(i.id)) ?? []).map((m) => m.kind));
    if (kinds.size !== 1) continue;
    if (kinds.has("reaction")) reactionVotes++;
    else otherVotes++;
  }
  const preferReactions = reactionVotes > otherVotes;
  // A symbol can match a gene and a metabolite name; prefer genes.
  const pick = (id: string) => {
    const key = normalize(id);
    const matches = byKey.get(key);
    if (!matches) return null;
    const rx = matches.find((m) => m.kind === "reaction");
    if (rx && (preferReactions || REACTION_ONLY.test(key))) return rx;
    return matches.find((m) => m.kind === "gene") ?? matches.find((m) => m.kind === "molecule") ?? matches[0];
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
    hits.push({ input: input.id, value: input.value, values: input.values ?? [input.value], ...best });
  }

  let background: EnrichOptions | null = null;
  let backgroundInfo: EnrichmentInfo["background"] = null;
  if (backgroundInputs.length) {
    const bg = { genes: new Set<string>(), molecules: new Set<string>() };
    let matched = 0;
    for (const b of backgroundInputs) {
      const best = pick(b.id);
      if (!best || best.kind === "reaction") continue;
      matched++;
      (best.kind === "gene" ? bg.genes : bg.molecules).add(best.id);
    }
    // Your hits were measured too, so they always belong to the background.
    for (const h of hits) if (h.kind !== "reaction") (h.kind === "gene" ? bg.genes : bg.molecules).add(h.id);
    background = { backgroundGenes: [...bg.genes], backgroundMolecules: [...bg.molecules] };
    backgroundInfo = { given: backgroundInputs.length, matched, genes: [...bg.genes], molecules: [...bg.molecules] };
  }

  const geneIds = hits.filter((h) => h.kind === "gene").map((h) => h.id);
  const moleculeIds = hits.filter((h) => h.kind === "molecule").map((h) => h.id);
  const reactionHits = hits.filter((h) => h.kind === "reaction");
  const [{ results, areas, info }, suggestions, dataVersion, reactionPathways] = await Promise.all([
    enrichWithInfo(geneIds, moleculeIds, { ...background, excludeHubs }),
    suggest(unmatched),
    humanGemVersion(),
    pathwaysOfReactions(reactionHits),
  ]);
  const hubIds = excludeHubs ? await hubMoleculeIds() : new Set<string>();

  return {
    hits,
    unmatched,
    merged,
    suggestions,
    enrichment: results,
    areas,
    reactionPathways,
    hasValues: hits.some((h) => (h.values ?? [h.value]).some((v) => v !== null)),
    columns: hits.some((h) => (h.values ?? [h.value]).some((v) => v !== null))
      ? (opts.columns?.length ? opts.columns : ["Value"])
      : [],
    test: {
      ...info,
      background: backgroundInfo,
      excludeHubs,
      hubsLeftOut: hits.filter((h) => h.kind === "molecule" && hubIds.has(h.id)).map((h) => h.label),
      dataVersion,
    },
  };
}

/** Two lists side by side (iPath-style ID overlap): what is only in one, what is in both, and where. */
export interface CompareResult {
  names: [string, string];
  a: OverlayResult;
  b: OverlayResult;
  onlyA: OverlayHit[];
  onlyB: OverlayHit[];
  both: { a: OverlayHit; b: OverlayHit }[];
  pathways: ComparePathway[];
}

export interface ComparePathway {
  id: string;
  name: string;
  size: number;
  aHits: number;
  bHits: number;
  /** Items in this pathway that are in both lists. */
  both: number;
  aQ: number;
  bQ: number;
}

export const hitKey = (h: { kind: OverlayKind; id: string }) => `${h.kind === "gene" ? "g" : h.kind === "molecule" ? "m" : "r"}:${h.id}`;

/** Where the reactions in a flux list are: per pathway, how many you gave and how many carry flux. */
async function pathwaysOfReactions(hits: OverlayHit[]): Promise<ReactionPathway[]> {
  if (!hits.length) return [];
  const ids: string[] = [];
  const active: string[] = [];
  for (const h of hits)
    for (const id of h.ids ?? [h.id]) {
      ids.push(id);
      if (h.value !== null && h.value !== 0) active.push(id);
    }
  const rows = await query(
    `SELECT p.id, p.name, count(*)::int AS size,
            count(*) FILTER (WHERE pr.reaction_id = ANY($1::text[]))::int AS hits,
            count(*) FILTER (WHERE pr.reaction_id = ANY($2::text[]))::int AS active
     FROM pathway p JOIN pathway_reaction pr ON pr.pathway_id = p.id
     WHERE p.id IN (SELECT pathway_id FROM pathway_reaction WHERE reaction_id = ANY($1::text[]))
     GROUP BY p.id, p.name`,
    [ids, active],
  );
  return rows
    .map((r) => ({ id: r.id as string, name: r.name as string, size: r.size as number, hits: r.hits as number, active: r.active as number }))
    .sort((a, b) => b.hits - a.hits || b.hits / b.size - a.hits / a.size || a.name.localeCompare(b.name));
}

export async function compareOverlay(
  a: OverlayInput[],
  b: OverlayInput[],
  opts: OverlayOptions & { names?: [string, string] } = {},
): Promise<CompareResult> {
  const [ra, rb] = await Promise.all([resolveOverlay(a, opts), resolveOverlay(b, opts)]);
  const inA = new Map(ra.hits.map((h) => [hitKey(h), h]));
  const inB = new Map(rb.hits.map((h) => [hitKey(h), h]));
  const both = ra.hits.filter((h) => inB.has(hitKey(h))).map((h) => ({ a: h, b: inB.get(hitKey(h))! }));
  const pathways = new Map<string, ComparePathway>();
  const row = (e: PathwayEnrichment) =>
    pathways.get(e.id) ?? { id: e.id, name: e.name, size: e.size, aHits: 0, bHits: 0, both: 0, aQ: 1, bQ: 1 };
  for (const e of ra.enrichment) {
    const r = row(e);
    r.aHits = e.hits;
    r.aQ = e.q;
    r.both = e.hitIds.filter((k) => inB.has(k)).length;
    pathways.set(e.id, r);
  }
  for (const e of rb.enrichment) {
    const r = row(e);
    r.bHits = e.hits;
    r.bQ = e.q;
    pathways.set(e.id, r);
  }
  return {
    names: opts.names ?? ["List 1", "List 2"],
    a: ra,
    b: rb,
    onlyA: ra.hits.filter((h) => !inB.has(hitKey(h))),
    onlyB: rb.hits.filter((h) => !inA.has(hitKey(h))),
    both,
    pathways: [...pathways.values()].sort(
      (x, y) => Math.min(x.aQ, x.bQ) - Math.min(y.aQ, y.bQ) || y.aHits + y.bHits - (x.aHits + x.bHits),
    ),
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
): Promise<{ results: PathwayEnrichment[]; areas: AreaEnrichment[]; info: { universe: number; tested: number } }> {
  const none = { results: [], areas: [], info: { universe: 0, tested: 0 } };
  if (!geneIds.length && !moleculeIds.length) return none;
  const excluded = opts.excludeHubs === false ? [] : [...(await hubMoleculeIds())].map((m) => `m:${m}`);
  const hasBackground = !!(opts.backgroundGenes?.length || opts.backgroundMolecules?.length);
  const backgroundMembers = hasBackground
    ? [...(opts.backgroundGenes ?? []).map((g) => `g:${g}`), ...(opts.backgroundMolecules ?? []).map((m) => `m:${m}`)]
    : null;
  const params = [geneIds.map((g) => `g:${g}`), moleculeIds.map((m) => `m:${m}`), excluded, backgroundMembers];
  const tested = `WITH members AS (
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
     )`;
  const rows = await query(
    `${tested}
     SELECT p.id, p.name, p.kind, count(*)::int AS size,
            count(*) FILTER (WHERE x.member = ANY($1::text[]))::int AS gene_hits,
            count(*) FILTER (WHERE x.member = ANY($2::text[]))::int AS molecule_hits,
            coalesce(array_agg(x.member) FILTER (WHERE x.member = ANY($1::text[]) OR x.member = ANY($2::text[])), '{}') AS hit_ids,
            (SELECT count(DISTINCT member)::int FROM metabolic) AS universe,
            (SELECT count(DISTINCT member)::int FROM metabolic WHERE member = ANY($1::text[]) OR member = ANY($2::text[])) AS drawn
     FROM metabolic x JOIN pathway p ON p.id = x.pathway_id
     GROUP BY p.id, p.name, p.kind`,
    params,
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
        hitIds: (r.hit_ids as string[]) ?? [],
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

  // Areas: distinct members over each area's pathways, so a gene in three glycolysis-like pathways counts once.
  const area = new Map<string, { id: string; name: string }>();
  for (const r of rows) area.set(r.id as string, processOf(r.name as string, r.kind as string));
  const hitAreas = new Set(results.map((r) => area.get(r.id)!.id));
  const areaRows = hitAreas.size
    ? await query(
        `${tested}
         SELECT a.area, count(DISTINCT x.member)::int AS size,
                count(DISTINCT x.member) FILTER (WHERE x.member = ANY($1::text[]) OR x.member = ANY($2::text[]))::int AS hits
         FROM metabolic x
         JOIN unnest($5::text[], $6::text[]) AS a(pathway_id, area) ON a.pathway_id = x.pathway_id
         GROUP BY a.area`,
        [...params, [...area.keys()], [...area.values()].map((a) => a.id)],
      )
    : [];
  const areas: AreaEnrichment[] = areaRows
    .filter((a) => (a.hits as number) > 0)
    .map((a) => {
      const inArea = results.filter((r) => area.get(r.id)!.id === a.area);
      const name = [...area.values()].find((x) => x.id === a.area)!.name;
      return {
        id: a.area as string,
        name,
        hits: a.hits as number,
        size: a.size as number,
        bestQ: Math.min(1, ...inArea.map((r) => r.q)),
        pathways: inArea.map((r) => r.id),
      };
    })
    .sort((a, b) => a.bestQ - b.bestQ || b.hits - a.hits);
  return { results, areas, info: { universe: N, tested: n } };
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
