/**
 * Gap quality (migration 011): what other tools already know about a gap.
 *
 * - Human-GEM's own QC (MACAW dead-end and duplicate tests, mass and charge balance), with
 *   dead ends grouped into connected clusters.
 * - Fixes already made on Human-GEM's development branch.
 * - Candidate human enzymes for orphan reactions (UniProt/HGNC, by Rhea or complete EC number).
 * - Reactions whose enzyme humans have lost (a pseudogene, like CMAH).
 * - Curators' "not a gap, because ..." dismissals.
 *
 * Production only migrates when the Sync data workflow runs, so every read here works on a
 * database without these tables: it returns nothing instead of failing.
 */
import type { Viewer } from "./auth";
import { query, queryOne, transaction } from "./db";
import { CurationError } from "./curation";
import { DISMISS_REASONS, FOCUSED_HINTS, GAP_TYPES, isCurator, type DismissReason, type GapType } from "./domain";
export { isDismissReason } from "./domain";

let tablesCache: { at: number; ok: boolean } | null = null;

/** True once migration 011 has run. Cached for a minute. */
export async function hasQualityTables(): Promise<boolean> {
  if (tablesCache && Date.now() - tablesCache.at < 60_000) return tablesCache.ok;
  const row = await queryOne(`SELECT to_regclass('public.gap_dismissal') IS NOT NULL AS ok`);
  tablesCache = { at: Date.now(), ok: !!row?.ok };
  return tablesCache.ok;
}

export const CHECK_LABELS: Record<string, { label: string; help: string }> = {
  dead_end: {
    label: "Dead end",
    help: "MACAW's dead-end test: a metabolite here can only be made or only be used, so no steady flux can pass through this reaction.",
  },
  duplicate: { label: "Exact duplicate", help: "MACAW found another reaction with the same equation." },
  duplicate_direction: {
    label: "Duplicate in the other direction",
    help: "MACAW found another reaction with the same metabolites, written the other way round or with another reversibility.",
  },
  duplicate_coefficients: {
    label: "Duplicate with other amounts",
    help: "MACAW found another reaction with the same metabolites in different amounts. Sometimes real (for example transporters with different stoichiometry), often a copy.",
  },
  duplicate_redox: {
    label: "Duplicate with another cofactor",
    help: "MACAW found the same reaction using another redox cofactor (for example NAD+ instead of NADP+).",
  },
  mass_imbalance: { label: "Atoms don't balance", help: "The elements on the two sides of the equation differ." },
  charge_imbalance: { label: "Charge doesn't balance", help: "The total charge on the two sides of the equation differs." },
};


export interface ModelCheck {
  check_name: string;
  detail: string;
  cluster_id: number | null;
  cluster_size: number | null;
  source_version: string | null;
  /** Names for the metabolite ids in a dead-end detail, or the reactions a duplicate points at. */
  links: { href: string; label: string }[];
}
export interface EnzymeHint {
  symbol: string;
  gene_id: string | null;
  uniprot_id: string | null;
  basis: "rhea" | "ec";
  detail: string;
  source: string;
}
export interface Dismissal {
  id: number;
  gap_type: GapType;
  reason: DismissReason;
  note: string;
  user_id: string;
  user_name: string;
  created_at: string;
}
export interface ReactionQuality {
  checks: ModelCheck[];
  upstream: { change: string; detail: string; upstream_ref: string } | null;
  hints: EnzymeHint[];
  absence: { kind: string; symbol: string | null; detail: string } | null;
  dismissals: Dismissal[];
  /** Why this reaction's gaps are kept off the gap list, if they are (migration 017). */
  leftOut: { reason: LeftOutReason; gap_types: string[]; detail: string; detail_name: string | null } | null;
}

const EMPTY: ReactionQuality = { checks: [], upstream: null, hints: [], absence: null, dismissals: [], leftOut: null };

export async function getReactionQuality(reactionId: string): Promise<ReactionQuality> {
  if (!(await hasQualityTables())) return EMPTY;
  const [checks, upstream, hints, absence, dismissals] = await Promise.all([
    query(
      `SELECT c.check_name, c.detail, c.cluster_id, c.source_version,
              (SELECT count(*)::int FROM model_check x WHERE x.cluster_id = c.cluster_id) AS cluster_size
       FROM model_check c WHERE c.reaction_id = $1 ORDER BY c.check_name`,
      [reactionId],
    ),
    queryOne(`SELECT change, detail, upstream_ref FROM upstream_change WHERE reaction_id = $1`, [reactionId]),
    query(
      `SELECT symbol, gene_id, uniprot_id, basis, detail, source FROM enzyme_hint WHERE reaction_id = $1
       ORDER BY basis DESC, symbol`,
      [reactionId],
    ),
    queryOne(`SELECT kind, symbol, detail FROM human_absence WHERE reaction_id = $1`, [reactionId]),
    listDismissals({ reactionId }),
  ]);
  const leftOut = await getLeftOut(reactionId);
  // Turn "MAM01968c;MAM02039c" and "MAR11433" into links with names.
  const metIds = new Set<string>();
  const rxnIds = new Set<string>();
  for (const c of checks) {
    for (const part of String(c.detail).split(/[;,\s]+/)) {
      if (/^MAM\d+[a-z]+$/.test(part)) metIds.add(part.replace(/[a-z]+$/, ""));
      if (/^MAR\d+$/.test(part)) rxnIds.add(part);
    }
  }
  const names = new Map<string, string>();
  if (metIds.size) {
    for (const m of await query(`SELECT id, name FROM molecule WHERE id = ANY($1)`, [[...metIds]])) names.set(m.id, m.name);
  }
  if (rxnIds.size) {
    for (const r of await query(`SELECT id, name FROM reaction WHERE id = ANY($1)`, [[...rxnIds]])) names.set(r.id, r.name);
  }
  return {
    leftOut,
    checks: checks.map((c) => ({
      check_name: c.check_name,
      detail: c.detail,
      cluster_id: c.cluster_id,
      cluster_size: c.cluster_size,
      source_version: c.source_version,
      links: String(c.detail)
        .split(/[;,\s]+/)
        .filter(Boolean)
        .map((part) => {
          const met = part.match(/^(MAM\d+)([a-z]+)$/);
          if (met) return { href: `/molecules/${met[1]}`, label: `${names.get(met[1]) ?? met[1]} (${met[2]})` };
          if (/^MAR\d+$/.test(part)) return { href: `/reactions/${part}`, label: `${part}${names.has(part) ? ` ${names.get(part)}` : ""}` };
          return null;
        })
        .filter((x): x is { href: string; label: string } => !!x),
    })),
    upstream: upstream as ReactionQuality["upstream"],
    hints: hints as EnzymeHint[],
    absence: absence as ReactionQuality["absence"],
    dismissals,
  };
}

/** For the gap list: everything that changes how a gap should be read, for many gaps at once. */
export interface GapNotes {
  upstream?: { change: string; detail: string };
  absence?: { symbol: string | null; detail: string };
  hints?: string[];
  hintCount?: number;
  deadEndCluster?: { id: number; size: number };
}
export async function gapNotes(reactionIds: string[]): Promise<Map<string, GapNotes>> {
  const out = new Map<string, GapNotes>();
  if (!reactionIds.length || !(await hasQualityTables())) return out;
  const get = (id: string) => {
    let n = out.get(id);
    if (!n) out.set(id, (n = {}));
    return n;
  };
  const [up, abs, hints, clusters] = await Promise.all([
    query(`SELECT reaction_id, change, detail FROM upstream_change WHERE reaction_id = ANY($1)`, [reactionIds]),
    query(`SELECT reaction_id, symbol, detail FROM human_absence WHERE reaction_id = ANY($1)`, [reactionIds]),
    query(
      `SELECT reaction_id, array_agg(DISTINCT symbol) AS symbols FROM enzyme_hint WHERE reaction_id = ANY($1) GROUP BY reaction_id`,
      [reactionIds],
    ),
    query(
      `SELECT c.reaction_id, c.cluster_id, (SELECT count(*)::int FROM model_check x WHERE x.cluster_id = c.cluster_id) AS size
       FROM model_check c WHERE c.reaction_id = ANY($1) AND c.check_name = 'dead_end'`,
      [reactionIds],
    ),
  ]);
  for (const r of up) get(r.reaction_id).upstream = { change: r.change, detail: r.detail };
  for (const r of abs) get(r.reaction_id).absence = { symbol: r.symbol, detail: r.detail };
  for (const r of hints) {
    const symbols = (r.symbols as string[]).sort();
    get(r.reaction_id).hints = symbols.slice(0, 4);
    get(r.reaction_id).hintCount = symbols.length;
  }
  for (const r of clusters) get(r.reaction_id).deadEndCluster = { id: r.cluster_id, size: r.size };
  return out;
}

export function upstreamLabel(change: string, detail: string): string {
  switch (change) {
    case "removed":
      return "Removed in Human-GEM's development version";
    case "genes_added":
      return `Human-GEM's development version adds ${detail || "an enzyme gene"}`;
    case "chemistry_mapped":
      return `Human-GEM's development version maps it (${detail})`;
    default:
      return "Changed in Human-GEM's development version";
  }
}

export { FOCUSED_HINTS };

/** Good-first-gap rule, as SQL over `gap g LEFT JOIN reaction r`. */
export function goodGapSql(quality: boolean): string {
  const completeEc = `EXISTS (SELECT 1 FROM unnest(r.ec_codes) e WHERE e ~ '^[0-9]+\\.[0-9]+\\.[0-9]+\\.[0-9]+$')`;
  const unsupported = `(g.gap_type = 'unsupported_reaction' AND EXISTS (
     SELECT 1 FROM claim c WHERE c.reaction_id = g.reaction_id AND c.predicate = 'catalyzed_by' AND c.status = 'accepted'))`;
  if (!quality) {
    return `(${unsupported} OR (g.gap_type IN ('orphan_reaction', 'unmapped_reaction') AND ${completeEc}))`;
  }
  // An orphan is a quick lookup only when a few specific human candidates are already known.
  return `((${unsupported}
      OR (g.gap_type = 'orphan_reaction'
          AND (SELECT count(DISTINCT h.symbol) FROM enzyme_hint h WHERE h.reaction_id = g.reaction_id) BETWEEN 1 AND ${FOCUSED_HINTS})
      OR (g.gap_type = 'unmapped_reaction' AND ${completeEc}))
    AND NOT EXISTS (SELECT 1 FROM upstream_change u WHERE u.reaction_id = g.reaction_id)
    AND NOT EXISTS (SELECT 1 FROM human_absence a WHERE a.reaction_id = g.reaction_id))`;
}

/** Gaps to keep out of the list unless asked: already fixed upstream. */
export function notFixedUpstreamSql(quality: boolean): string {
  return quality ? `NOT EXISTS (SELECT 1 FROM upstream_change u WHERE u.reaction_id = g.reaction_id)` : "true";
}

export async function countFixedUpstream(): Promise<number> {
  if (!(await hasQualityTables())) return 0;
  const row = await queryOne(
    `SELECT count(*)::int AS n FROM gap g JOIN upstream_change u ON u.reaction_id = g.reaction_id`,
  );
  return (row?.n as number) ?? 0;
}

// ------------------------------------------------------------------ dead-end clusters

export interface DeadEndCluster {
  id: number;
  size: number;
  pathways: { id: string; name: string; n: number }[];
  metabolites: { id: string; name: string; compartment: string }[];
  reactions: { id: string; name: string; dead: string }[];
}

export async function listDeadEndClusters(opts: { minSize?: number; limit?: number } = {}): Promise<{
  clusters: DeadEndCluster[];
  totalReactions: number;
  totalClusters: number;
  version: string | null;
}> {
  if (!(await hasQualityTables())) return { clusters: [], totalReactions: 0, totalClusters: 0, version: null };
  const minSize = opts.minSize ?? 2;
  const [summary, rows] = await Promise.all([
    queryOne(
      `SELECT count(*)::int AS reactions, count(DISTINCT cluster_id)::int AS clusters, max(source_version) AS version
       FROM model_check WHERE check_name = 'dead_end'`,
    ),
    query(
      `WITH sizes AS (
         SELECT cluster_id, count(*)::int AS size FROM model_check
         WHERE check_name = 'dead_end' AND cluster_id IS NOT NULL GROUP BY cluster_id HAVING count(*) >= $1
         ORDER BY count(*) DESC, cluster_id LIMIT $2)
       SELECT s.cluster_id, s.size, c.reaction_id, r.name, c.detail,
              (SELECT json_agg(json_build_object('id', p.id, 'name', p.name, 'kind', p.kind)) FROM pathway_reaction pr
                 JOIN pathway p ON p.id = pr.pathway_id WHERE pr.reaction_id = c.reaction_id) AS pathways
       FROM sizes s
       JOIN model_check c ON c.cluster_id = s.cluster_id AND c.check_name = 'dead_end'
       JOIN reaction r ON r.id = c.reaction_id
       ORDER BY s.size DESC, s.cluster_id, c.reaction_id`,
      [minSize, opts.limit ?? 40],
    ),
  ]);
  const metIds = new Set<string>();
  for (const r of rows) for (const m of String(r.detail).split(";")) if (/^MAM\d+[a-z]+$/.test(m)) metIds.add(m.replace(/[a-z]+$/, ""));
  const names = new Map<string, string>();
  if (metIds.size) for (const m of await query(`SELECT id, name FROM molecule WHERE id = ANY($1)`, [[...metIds]])) names.set(m.id, m.name);

  const byId = new Map<number, DeadEndCluster & { pw: Map<string, { id: string; name: string; n: number; metabolic: boolean }>; mets: Map<string, { id: string; name: string; compartment: string }> }>();
  for (const r of rows) {
    let c = byId.get(r.cluster_id);
    if (!c) {
      c = { id: r.cluster_id, size: r.size, pathways: [], metabolites: [], reactions: [], pw: new Map(), mets: new Map() };
      byId.set(r.cluster_id, c);
    }
    c.reactions.push({ id: r.reaction_id, name: r.name, dead: r.detail });
    for (const p of (r.pathways as { id: string; name: string; kind: string }[] | null) ?? []) {
      const e = c.pw.get(p.id) ?? { id: p.id, name: p.name, n: 0, metabolic: p.kind === "metabolic" };
      e.n++;
      c.pw.set(p.id, e);
    }
    for (const m of String(r.detail).split(";")) {
      const mm = m.match(/^(MAM\d+)([a-z]+)$/);
      if (mm && !c.mets.has(m)) c.mets.set(m, { id: mm[1], name: names.get(mm[1]) ?? mm[1], compartment: mm[2] });
    }
  }
  const clusters = [...byId.values()].map(({ pw, mets, ...c }) => ({
    ...c,
    pathways: [...pw.values()]
      .sort((a, b) => Number(b.metabolic) - Number(a.metabolic) || b.n - a.n)
      .map(({ id, name, n }) => ({ id, name, n })),
    metabolites: [...mets.values()],
  }));
  return {
    clusters,
    totalReactions: (summary?.reactions as number) ?? 0,
    totalClusters: (summary?.clusters as number) ?? 0,
    version: (summary?.version as string) ?? null,
  };
}

export async function countByCheck(): Promise<Record<string, number>> {
  if (!(await hasQualityTables())) return {};
  const rows = await query(`SELECT check_name, count(*)::int AS n FROM model_check GROUP BY check_name`);
  return Object.fromEntries(rows.map((r) => [r.check_name, r.n]));
}

// ------------------------------------------------------------------ "not a gap" dismissals

export async function listDismissals(opts: { reactionId?: string; moleculeId?: string; limit?: number } = {}): Promise<Dismissal[]> {
  if (!(await hasQualityTables())) return [];
  const params: unknown[] = [];
  const where: string[] = [];
  if (opts.reactionId) {
    params.push(opts.reactionId);
    where.push(`d.reaction_id = $${params.length}`);
  }
  if (opts.moleculeId) {
    params.push(opts.moleculeId);
    where.push(`d.molecule_id = $${params.length}`);
  }
  const rows = await query(
    `SELECT d.id::int AS id, d.gap_type, d.reason, d.note, d.user_id, u.name AS user_name, d.created_at::text AS created_at
     FROM gap_dismissal d JOIN app_user u ON u.id = d.user_id
     ${where.length ? `WHERE ${where.join(" AND ")}` : ""}
     ORDER BY d.created_at DESC LIMIT ${opts.limit ?? 100}`,
    params,
  );
  return rows as Dismissal[];
}

export async function dismissGap(
  user: Viewer,
  input: { gapType: GapType; reactionId?: string | null; moleculeId?: string | null; compartmentId?: string | null; reason: DismissReason; note: string },
): Promise<void> {
  if (!isCurator(user.role)) throw new CurationError("Only curators can mark something as not a gap.");
  if (!(await hasQualityTables())) throw new CurationError("This isn't switched on yet. Please try again after the next data sync.");
  const note = input.note.trim().slice(0, 2000);
  if (note.length < 5) throw new CurationError("Say why in a sentence, so others can check it.");
  if (!GAP_TYPES[input.gapType]) throw new CurationError("Unknown gap type.");
  await transaction(async (q) => {
    const [open] = await q(
      `SELECT 1 FROM gap WHERE gap_type = $1 AND reaction_id IS NOT DISTINCT FROM $2
         AND molecule_id IS NOT DISTINCT FROM $3 AND compartment_id IS NOT DISTINCT FROM $4`,
      [input.gapType, input.reactionId ?? null, input.moleculeId ?? null, input.compartmentId ?? null],
    );
    if (!open) throw new CurationError("That gap isn't open any more.");
    const [row] = await q(
      `INSERT INTO gap_dismissal (gap_type, reaction_id, molecule_id, compartment_id, reason, note, user_id)
       VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING id`,
      [input.gapType, input.reactionId ?? null, input.moleculeId ?? null, input.compartmentId ?? null, input.reason, note, user.id],
    );
    await q(`INSERT INTO moderation_log (actor_id, action, gap_dismissal_id, note) VALUES ($1, 'dismiss_gap', $2, $3)`, [
      user.id,
      row.id,
      `${input.gapType} ${input.reactionId ?? `${input.moleculeId}[${input.compartmentId}]`}: ${DISMISS_REASONS[input.reason]}. ${note}`,
    ]);
    await q(`REFRESH MATERIALIZED VIEW gap`);
  });
}

export async function restoreGap(user: Viewer, dismissalId: number): Promise<void> {
  if (!isCurator(user.role)) throw new CurationError("Only curators can reopen a gap.");
  await transaction(async (q) => {
    const [d] = await q(`SELECT gap_type, reaction_id, molecule_id, compartment_id FROM gap_dismissal WHERE id = $1`, [dismissalId]);
    if (!d) throw new CurationError("That has already been reopened.");
    await q(`INSERT INTO moderation_log (actor_id, action, note) VALUES ($1, 'restore_gap', $2)`, [
      user.id,
      `${d.gap_type} ${d.reaction_id ?? `${d.molecule_id}[${d.compartment_id}]`}`,
    ]);
    await q(`DELETE FROM gap_dismissal WHERE id = $1`, [dismissalId]);
    await q(`REFRESH MATERIALIZED VIEW gap`);
  });
}

// ------------------------------------------------------------------ sending fixes upstream

const HUMAN_GEM_ISSUES = "https://github.com/SysBioChalmers/Human-GEM/issues/new";

/**
 * A prefilled Human-GEM issue, in the headings of their curation-proposal template, so a fix
 * confirmed here counts where modelers will use it. The contributor reviews and submits it on
 * GitHub themselves; nothing is sent from Pathways.
 */
export function humanGemIssueUrl(opts: {
  title: string;
  current: string;
  evidence: string[];
  proposal: string[];
  pageUrl: string;
}): string {
  const body = [
    opts.current,
    "",
    "### Evidence",
    ...(opts.evidence.length ? opts.evidence.map((e) => `- ${e}`) : ["- **...**"]),
    "",
    "### Proposed change",
    ...opts.proposal.map((p, i) => `${i + 1}. ${p}`),
    "",
    "### Counter-arguments considered",
    "- **\"...\"**",
    "",
    "### Expected effect",
    "",
    "### Related",
    `Found and discussed on Pathways: ${opts.pageUrl}`,
  ].join("\n");
  const url = `${HUMAN_GEM_ISSUES}?${new URLSearchParams({ template: "CURATION_PROPOSAL.md", title: opts.title, body })}`;
  // Browsers and GitHub cope with long URLs, but keep well under the ~8 KB limit some proxies have.
  return url.length > 7000 ? `${HUMAN_GEM_ISSUES}?${new URLSearchParams({ title: opts.title, body: body.slice(0, 5000) })}` : url;
}

// ------------------------------------------------------------------ left off the gap list

export type LeftOutReason = "transport" | "pseudo" | "enzyme_elsewhere" | "placeholder";

export const LEFT_OUT_REASONS: Record<LeftOutReason, { label: string; help: string }> = {
  transport: {
    label: "Transport steps filed under a metabolic pathway",
    help: "They only move a molecule from one compartment to another (sometimes spending ATP), like the reactions under \"Transport reactions\". Most are drug transport steps in Human-GEM's \"Drug metabolism\". A missing transporter is a real question, but not a missing enzyme, so these count as transport like every other transport reaction.",
  },
  pseudo: {
    label: "Lumped pseudo-reactions",
    help: "\"Protein assembly\" (charged tRNAs to a whole protein), \"Protein degradation\" (a whole protein to amino acids) and \"Dietary fiber binding\" (bile acids sticking to fibre in the gut). The model uses them as bookkeeping; no single enzyme does them.",
  },
  enzyme_elsewhere: {
    label: "Enzyme known for the same chemistry in another compartment",
    help: "Human-GEM has no gene for this copy of the reaction, but the identical reaction in another compartment has one. The enzyme is known; at most where it works is uncertain.",
  },
  placeholder: {
    label: "Dead ends on placeholder molecules",
    help: "Lipid pools, generic macromolecules ([protein], DNA, tRNA, ACP, lipoproteins, receptors) and molecules with no defined formula. The model deliberately stops following these.",
  },
};

async function hasLeftOut(): Promise<boolean> {
  const row = await queryOne(`SELECT to_regclass('public.gap_left_out') IS NOT NULL AS ok`);
  return !!row?.ok;
}

async function getLeftOut(reactionId: string): Promise<ReactionQuality["leftOut"]> {
  if (!(await hasLeftOut())) return null;
  const rows = await query(
    `SELECT l.reason, l.gap_type, l.detail, r.name AS detail_name
     FROM gap_left_out l LEFT JOIN reaction r ON r.id = l.detail
     WHERE l.reaction_id = $1 ORDER BY l.gap_type`,
    [reactionId],
  );
  if (!rows.length) return null;
  return {
    reason: rows[0].reason as LeftOutReason,
    gap_types: rows.map((r) => r.gap_type as string),
    detail: rows[0].detail as string,
    detail_name: (rows[0].detail_name as string | null) ?? null,
  };
}

export interface LeftOutSummary {
  reason: LeftOutReason;
  total: number;
  byType: Record<string, number>;
  examples: { gap_type: string; reaction_id: string | null; molecule_id: string | null; compartment_id: string | null; name: string }[];
}

/** What the gap rules keep off the list, grouped by reason, with a few examples each. */
export async function listLeftOut(): Promise<LeftOutSummary[]> {
  if (!(await hasLeftOut())) return [];
  const [counts, examples] = await Promise.all([
    query(`SELECT reason, gap_type, count(*)::int AS n FROM gap_left_out GROUP BY 1, 2`),
    query(
      // Six examples per reason with different names, spread over the list (not just the first ids).
      `SELECT * FROM (
         SELECT y.*, row_number() OVER (PARTITION BY y.reason ORDER BY md5(y.name)) AS n
         FROM (
           SELECT DISTINCT ON (l.reason, COALESCE(r.name, m.name))
                  l.reason, l.gap_type, l.reaction_id, l.molecule_id, l.compartment_id, COALESCE(r.name, m.name) AS name
           FROM gap_left_out l
           LEFT JOIN reaction r ON r.id = l.reaction_id
           LEFT JOIN molecule m ON m.id = l.molecule_id
           WHERE l.gap_type IN ('orphan_reaction', 'dead_end_metabolite')
           ORDER BY l.reason, COALESCE(r.name, m.name), COALESCE(l.reaction_id, l.molecule_id)
         ) y
       ) x WHERE n <= 6`,
    ),
  ]);
  const order: LeftOutReason[] = ["transport", "pseudo", "enzyme_elsewhere", "placeholder"];
  return order
    .map((reason) => {
      const mine = counts.filter((c) => c.reason === reason);
      return {
        reason,
        total: mine.reduce((a, c) => a + (c.n as number), 0),
        byType: Object.fromEntries(mine.map((c) => [c.gap_type as string, c.n as number])),
        examples: examples
          .filter((e) => e.reason === reason)
          .map((e) => ({
            gap_type: e.gap_type,
            reaction_id: e.reaction_id,
            molecule_id: e.molecule_id,
            compartment_id: e.compartment_id,
            name: e.name ?? e.reaction_id ?? e.molecule_id,
          })),
      };
    })
    .filter((s) => s.total > 0);
}

export async function countLeftOut(): Promise<number> {
  if (!(await hasLeftOut())) return 0;
  const row = await queryOne(`SELECT count(*)::int AS n FROM gap_left_out`);
  return (row?.n as number) ?? 0;
}
