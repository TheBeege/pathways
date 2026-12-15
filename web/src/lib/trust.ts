/**
 * "How sure are we?" for reactions and pathways: a trust level worked out from what the cited
 * papers studied (db/migrations/012_evidence_type.sql). Kept apart from data.ts so pages still
 * load, without badges, on a database that hasn't had migration 012 yet.
 */
import { query } from "./db";

export type TrustLevel = "strong" | "moderate" | "cited" | "inferred";
export type EvidenceType = "human" | "other_species" | "review" | "unknown" | "inferred";

export interface Trust {
  level: TrustLevel;
  human: number;
  other_species: number;
  review: number;
  unknown: number;
  inferred: number;
}

export const TRUST_LEVELS: Record<TrustLevel, { label: string; meaning: string }> = {
  strong: { label: "Strong", meaning: "At least one cited paper studied humans." },
  moderate: { label: "Moderate", meaning: "Cited papers studied other species, such as rat or mouse, but not humans." },
  cited: { label: "Cited", meaning: "Papers are cited, but they are reviews or we don't know yet what they studied." },
  inferred: {
    label: "Inferred",
    meaning: "No paper is attached. The reaction comes from the Human-GEM model, which fills in steps from similar enzymes and pathways.",
  },
};

export const TRUST_ORDER: TrustLevel[] = ["strong", "moderate", "cited", "inferred"];

/** Evidence types with the closest Evidence & Conclusion Ontology (ECO) term, as in the evidence_type table. */
export const EVIDENCE_TYPES: Record<EvidenceType, { label: string; eco: string | null }> = {
  human: { label: "Studied in humans", eco: "ECO:0000269" },
  other_species: { label: "Studied in another species", eco: "ECO:0000250" },
  review: { label: "Review article", eco: "ECO:0000304" },
  unknown: { label: "Not yet classified", eco: null },
  inferred: { label: "Inferred (similarity or model only)", eco: "ECO:0000305" },
};

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/** The short text on the badge, e.g. "Strong: 2 human studies". */
export function trustHeadline(t: Trust): string {
  switch (t.level) {
    case "strong":
      return `Strong: ${plural(t.human, "human study", "human studies")}`;
    case "moderate":
      return `Moderate: ${plural(t.other_species, "study", "studies")} in other species`;
    case "cited":
      return `Cited: ${plural(t.review + t.unknown, "paper")}`;
    case "inferred":
      return "Inferred from the model";
  }
}

/** One sentence on what the level counts. */
export function trustDetail(t: Trust): string {
  const total = t.human + t.other_species + t.review + t.unknown;
  if (!total) return TRUST_LEVELS.inferred.meaning;
  const parts = [
    t.human && `${t.human} studied humans`,
    t.other_species && `${t.other_species} studied only other species`,
    t.review && `${t.review} ${t.review === 1 ? "is a review" : "are reviews"}`,
    t.unknown && `${t.unknown} not yet classified`,
  ].filter(Boolean);
  return `${TRUST_LEVELS[t.level].meaning} Of ${plural(total, "cited paper")}: ${parts.join(", ")}. Based on PubMed's subject tags (MeSH).`;
}

function missingSchema(err: unknown): boolean {
  const code = (err as { code?: string }).code;
  return code === "42P01" || code === "42703" || /does not exist/.test(String(err));
}

/** Trust per reaction id. Empty if the database predates migration 012. */
export async function getTrust(reactionIds: string[]): Promise<Map<string, Trust>> {
  if (!reactionIds.length) return new Map();
  try {
    const rows = await query(
      `SELECT reaction_id, level, human, other_species, review, unknown, inferred
       FROM reaction_trust WHERE reaction_id = ANY($1::text[])`,
      [reactionIds],
    );
    return new Map(rows.map(({ reaction_id, ...t }) => [reaction_id as string, t as Trust]));
  } catch (err) {
    if (missingSchema(err)) return new Map();
    throw err;
  }
}

/** Adds `trust` (or null) to each reaction. */
export async function withTrust<T extends { id: string }>(rows: T[]): Promise<(T & { trust: Trust | null })[]> {
  const trust = await getTrust(rows.map((r) => r.id));
  return rows.map((r) => ({ ...r, trust: trust.get(r.id) ?? null }));
}

/** Evidence type of each citation on a reaction, keyed by `${kind}:${ref}` (strongest if cited twice). */
export async function getEvidenceTypes(reactionId: string): Promise<Map<string, EvidenceType>> {
  try {
    const rows = await query(
      `SELECT t.kind, t.ref, t.evidence_type
       FROM evidence_typed t JOIN evidence_type et ON et.id = t.evidence_type
       WHERE t.reaction_id = $1
       ORDER BY et.rank DESC`,
      [reactionId],
    );
    return new Map(rows.map((r) => [`${r.kind}:${r.ref}`, r.evidence_type as EvidenceType]));
  } catch (err) {
    if (missingSchema(err)) return new Map();
    throw err;
  }
}

/** How many reactions fall in each level, for a pathway-level summary. */
export function trustCounts(rows: { trust: Trust | null }[]): { counts: Record<TrustLevel, number>; total: number } {
  const counts: Record<TrustLevel, number> = { strong: 0, moderate: 0, cited: 0, inferred: 0 };
  let total = 0;
  for (const r of rows) {
    if (!r.trust) continue;
    counts[r.trust.level]++;
    total++;
  }
  return { counts, total };
}
