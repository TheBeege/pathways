/**
 * Seen in humans (migration 024): molecules reported in people that the model doesn't have, and
 * Rhea reactions human enzymes run that the model lacks. Built each sync by `pathways-import seen`
 * from ChEBI, Rhea and UniProt (all CC BY 4.0).
 *
 * These are leads, not gaps in the model's own sense: the molecules aren't model entities yet, so
 * they can't be claimed or closed the usual way, and they're kept off the main gap list so its
 * few thousand items aren't buried under tens of thousands.
 *
 * Production only migrates when Sync data runs, so every read works on a database without these
 * tables: it returns nothing instead of failing.
 */
import { query, tableExists } from "./db";

export type RheaStatus = "human_enzyme" | "class_reaction" | "other_enzyme" | "no_enzyme" | "none";
export type Evidence = "detected" | "reported";
export type ReactionKind = "small_molecule" | "macromolecule" | "transport";

/** Ordered from easiest to place to hardest. */
export const RHEA_STATUS: Record<RheaStatus, { label: string; help: string }> = {
  human_enzyme: {
    label: "A human enzyme makes or uses it",
    help: "A reviewed human protein in UniProt catalyses a Rhea reaction with this exact molecule. Adding that reaction would place it.",
  },
  class_reaction: {
    label: "Only its chemical class is covered",
    help: "No Rhea reaction names this molecule, but a human enzyme's reaction covers its class (for example 'a long-chain fatty acid'). The specific reaction is probably missing.",
  },
  other_enzyme: {
    label: "Known chemistry, no human enzyme",
    help: "Rhea has a reaction for it, but only enzymes from other organisms are known to run it. Either a human enzyme is undiscovered, or the molecule comes from food, drugs or gut microbes.",
  },
  no_enzyme: {
    label: "Known chemistry, no enzyme at all",
    help: "Rhea records a reaction for it but no protein known to catalyse it.",
  },
  none: {
    label: "No known reaction",
    help: "No reaction in Rhea makes or uses this molecule. Its origin is unexplained: unknown human chemistry, diet, drugs, microbes, or an artefact of the measurement.",
  },
};

export const EVIDENCE: Record<Evidence, { label: string; help: string }> = {
  detected: {
    label: "Detected in a study",
    help: "A MetaboLights study measured it in human samples (mass spectrometry or NMR), as curated into ChEBI.",
  },
  reported: {
    label: "Reported",
    help: "ChEBI records it in humans from a paper or another database, or tags it as a human metabolite, without a MetaboLights study behind it.",
  },
};

export const REACTION_KIND: Record<ReactionKind, string> = {
  small_molecule: "Metabolic",
  transport: "Transport",
  macromolecule: "On proteins, RNA or polymers",
};

export const SEEN_SOURCES = [
  { name: "ChEBI", href: "https://www.ebi.ac.uk/chebi", licence: "CC BY 4.0" },
  { name: "MetaboLights (via ChEBI)", href: "https://www.ebi.ac.uk/metabolights", licence: "EMBL-EBI terms" },
  { name: "Rhea", href: "https://www.rhea-db.org", licence: "CC BY 4.0" },
  { name: "UniProt", href: "https://www.uniprot.org", licence: "CC BY 4.0" },
];

export interface HumanMolecule {
  chebi_id: string;
  name: string;
  formula: string | null;
  evidence: Evidence;
  study_count: number;
  components: string[];
  origins: { source: string; accession: string | null; component: string | null }[];
  exogenous: boolean;
  family_id: string | null;
  family_name: string | null;
  molecule_id: string | null;
  matched_by: string | null;
  rhea_status: RheaStatus;
  rhea_ids: string[];
  genes: string[];
}

export interface MissingReaction {
  rhea_id: string;
  equation: string;
  ec_codes: string[];
  chebi_ids: string[];
  enzymes: { accession: string; symbol: string | null; experimental: boolean; pmids: string[] }[];
  experimental: boolean;
  kind: ReactionKind;
  participants: number;
  in_model: number;
  new_molecules: { chebi_id: string; name: string }[];
}

export function hasSeen(): Promise<boolean> {
  return tableExists("human_molecule");
}

export interface MoleculeFilter {
  status?: string;
  evidence?: string;
  family?: string;
  q?: string;
  /** Include drugs, pollutants and other compounds from outside the body (default: hide). */
  exogenous?: boolean;
  /** Include molecules already in the model (default: only the ones it lacks). */
  inModel?: boolean;
}

function moleculeWhere(f: MoleculeFilter): { sql: string; params: unknown[] } {
  const where: string[] = [];
  const params: unknown[] = [];
  const add = (sql: string, value: unknown) => {
    params.push(value);
    where.push(sql.replaceAll("$?", `$${params.length}`));
  };
  if (!f.inModel) where.push("h.molecule_id IS NULL");
  if (!f.exogenous) where.push("NOT h.exogenous");
  if (f.status && f.status in RHEA_STATUS) add("h.rhea_status = $?", f.status);
  if (f.evidence && f.evidence in EVIDENCE) add("h.evidence = $?", f.evidence);
  if (f.family) add("h.family_id = $?", f.family);
  if (f.q?.trim()) add("(h.name ILIKE $? OR h.chebi_id = upper($?))", `%${f.q.trim()}%`);
  return { sql: where.length ? ` WHERE ${where.join(" AND ")}` : "", params };
}

const STATUS_ORDER = `CASE h.rhea_status WHEN 'human_enzyme' THEN 0 WHEN 'class_reaction' THEN 1
  WHEN 'other_enzyme' THEN 2 WHEN 'no_enzyme' THEN 3 ELSE 4 END`;

export async function listHumanMolecules(
  f: MoleculeFilter & { limit?: number; offset?: number } = {},
): Promise<{ rows: HumanMolecule[]; total: number }> {
  if (!(await hasSeen())) return { rows: [], total: 0 };
  const { sql, params } = moleculeWhere(f);
  const limit = Math.min(f.limit ?? 50, 200);
  const [rows, counted] = await Promise.all([
    query<HumanMolecule>(
      `SELECT h.* FROM human_molecule h${sql}
       ORDER BY ${STATUS_ORDER}, (h.evidence = 'detected') DESC, h.study_count DESC, h.name
       LIMIT ${limit} OFFSET ${Math.max(f.offset ?? 0, 0)}`,
      params,
    ),
    query<{ total: number }>(`SELECT count(*)::int AS total FROM human_molecule h${sql}`, params),
  ]);
  return { rows, total: counted[0]?.total ?? 0 };
}

export interface SeenSummary {
  total: number;
  inModel: number;
  exogenous: number;
  byStatus: Record<string, number>;
  byEvidence: Record<string, number>;
  families: { id: string; name: string; n: number }[];
  reactions: Record<string, number>;
  reactionsReady: number;
}

/** Counts for the page header and filter chips. Status/evidence counts follow the other filters. */
export async function seenSummary(f: MoleculeFilter = {}): Promise<SeenSummary | null> {
  if (!(await hasSeen())) return null;
  const base = moleculeWhere({ exogenous: f.exogenous, inModel: f.inModel, q: f.q, family: f.family });
  const [totals, status, evidence, families, reactions, ready] = await Promise.all([
    query<{ total: number; in_model: number; exogenous: number }>(
      `SELECT count(*)::int AS total, count(molecule_id)::int AS in_model,
              count(*) FILTER (WHERE exogenous AND molecule_id IS NULL)::int AS exogenous FROM human_molecule`,
    ),
    query<{ k: string; n: number }>(
      `SELECT h.rhea_status AS k, count(*)::int AS n FROM human_molecule h${base.sql} GROUP BY 1`,
      base.params,
    ),
    query<{ k: string; n: number }>(
      `SELECT h.evidence AS k, count(*)::int AS n FROM human_molecule h${base.sql} GROUP BY 1`,
      base.params,
    ),
    query<{ id: string; name: string; n: number }>(
      `SELECT family_id AS id, max(family_name) AS name, count(*)::int AS n FROM human_molecule
       WHERE molecule_id IS NULL AND NOT exogenous AND family_id IS NOT NULL
       GROUP BY family_id ORDER BY n DESC, name LIMIT 30`,
    ),
    query<{ k: string; n: number }>(`SELECT kind AS k, count(*)::int AS n FROM missing_reaction GROUP BY 1`),
    query<{ n: number }>(
      `SELECT count(*)::int AS n FROM missing_reaction WHERE kind = 'small_molecule' AND in_model = participants`,
    ),
  ]);
  const map = (rows: { k: string; n: number }[]) => Object.fromEntries(rows.map((r) => [r.k, r.n]));
  return {
    total: totals[0]?.total ?? 0,
    inModel: totals[0]?.in_model ?? 0,
    exogenous: totals[0]?.exogenous ?? 0,
    byStatus: map(status),
    byEvidence: map(evidence),
    families,
    reactions: map(reactions),
    reactionsReady: ready[0]?.n ?? 0,
  };
}

export interface ReactionFilter {
  kind?: string;
  /** Only reactions whose every participant is already in the model. */
  ready?: boolean;
  experimental?: boolean;
  q?: string;
}

export async function listMissingReactions(
  f: ReactionFilter & { limit?: number; offset?: number } = {},
): Promise<{ rows: MissingReaction[]; total: number }> {
  if (!(await hasSeen())) return { rows: [], total: 0 };
  const where: string[] = [];
  const params: unknown[] = [];
  const kind = f.kind && f.kind in REACTION_KIND ? f.kind : "small_molecule";
  params.push(kind);
  where.push(`kind = $1`);
  if (f.ready) where.push("in_model = participants");
  if (f.experimental) where.push("experimental");
  if (f.q?.trim()) {
    params.push(`%${f.q.trim()}%`);
    where.push(
      `(equation ILIKE $${params.length} OR rhea_id = upper($${params.length}) OR enzymes::text ILIKE $${params.length})`,
    );
  }
  const sql = ` WHERE ${where.join(" AND ")}`;
  const limit = Math.min(f.limit ?? 50, 200);
  const [rows, counted] = await Promise.all([
    query<MissingReaction>(
      `SELECT * FROM missing_reaction${sql}
       ORDER BY (participants - in_model), experimental DESC, jsonb_array_length(enzymes) DESC, rhea_id
       LIMIT ${limit} OFFSET ${Math.max(f.offset ?? 0, 0)}`,
      params,
    ),
    query<{ total: number }>(`SELECT count(*)::int AS total FROM missing_reaction${sql}`, params),
  ]);
  return { rows, total: counted[0]?.total ?? 0 };
}

/** What ChEBI says about a model molecule being seen in people, for its page. */
export async function seenForMolecule(moleculeId: string): Promise<HumanMolecule[]> {
  if (!(await hasSeen())) return [];
  return query<HumanMolecule>(
    `SELECT * FROM human_molecule WHERE molecule_id = $1 ORDER BY (evidence = 'detected') DESC, study_count DESC LIMIT 5`,
    [moleculeId],
  );
}

export function chebiHref(id: string): string {
  return `https://www.ebi.ac.uk/chebi/${encodeURIComponent(id)}`;
}

export function rheaHref(id: string): string {
  return `https://www.rhea-db.org/rhea/${encodeURIComponent(id.replace(/^RHEA:/, ""))}`;
}

export function originHref(o: { source: string; accession: string | null }): string | null {
  if (!o.accession) return null;
  if (/^MTBLS\d+$/i.test(o.accession)) return `https://www.ebi.ac.uk/metabolights/${o.accession.toUpperCase()}`;
  if (/^\d{5,9}$/.test(o.accession) && /pubmed|citation|europe pmc/i.test(o.source)) {
    return `https://europepmc.org/article/MED/${o.accession}`;
  }
  return null;
}
