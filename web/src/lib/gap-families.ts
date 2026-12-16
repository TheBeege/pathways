/**
 * Families of near-identical gaps. Client-safe: no database access here.
 *
 * Human-GEM has runs of reactions that differ only in the substrate: 242 "Hydrolysis of AlaGly"
 * style peptide reactions, 105 "Steryl-ester acylhydrolase" reactions on different sterol esters,
 * fatty acid oxidation steps that differ only in chain length. Each is a real gap, but listed one
 * by one they bury everything else, and one answer (one peptidase, one esterase) usually settles
 * most of them. So the gaps list shows each family as one row that opens to list its members.
 */
import type { GapFact } from "./gap-filters";

/** A family needs at least this many gaps; smaller runs stay as separate rows. */
export const FAMILY_MIN = 5;

const AMINO = "Ala|Arg|Asn|Asp|Cys|Gln|Glu|Gly|His|Ile|Leu|Lys|Met|Phe|Pro|Ser|Thr|Trp|Tyr|Val";
const PEPTIDE = new RegExp(`(?:${AMINO}){2,}`, "g");
const PEPTIDE_ONLY = new RegExp(`^(?:${AMINO}){2,}$`);

export interface GapFamilyMember {
  reaction_id: string;
  name: string;
  /** Compartment copies listed under this member. */
  copies?: string[];
}

export interface GapFamily {
  /** Stable id for the family, also used in the URL to list it gap by gap. */
  key: string;
  /** What the members have in common, e.g. "Hydrolysis of di- and tripeptides". */
  label: string;
  members: GapFamilyMember[];
}

/** A reaction name with the parts that vary inside a family (peptide sequences, numbers) blanked out. */
export function nameStem(name: string): string | null {
  if (/^MAR\d+$/.test(name)) return null; // unnamed reactions have nothing in common but the prefix
  return name.replace(PEPTIDE, "‹peptide›").replace(/\d+/g, "#").trim();
}

function labelFor(names: string[]): string {
  if (names.every((n) => n === names[0])) return names[0];
  const peptides = names.map((n) => n.match(PEPTIDE)?.[0]).filter((p): p is string => !!p && PEPTIDE_ONLY.test(p));
  if (peptides.length === names.length) {
    const lengths = new Set(peptides.map((p) => p.length / 3));
    const kinds = [...lengths].sort().map((l) => (l === 2 ? "di" : l === 3 ? "tri" : l === 4 ? "tetra" : `${l}-`));
    const what = kinds.length === 1 ? `${kinds[0]}peptides` : `${kinds.slice(0, -1).join("-, ")}- and ${kinds.at(-1)}peptides`;
    return names[0].replace(PEPTIDE, what);
  }
  // Names that differ in a number inside brackets, e.g. "Fatty Acid Beta Oxidation (C10:2->C8:1),
  // Mitochondrial": drop the brackets that vary.
  const stem = nameStem(names[0]) ?? names[0];
  const bare = stem.replace(/\s*\([^()]*#[^()]*\)/g, "").replace(/\s+,/g, ",").trim();
  if (bare && !bare.includes("#")) return `${bare} (various substrates)`;
  return `${names[0]} and similar`;
}

/**
 * Collapse families into one row each. A family is gaps of the same type and status, in the same
 * pathway, whose reaction names match once peptide sequences and numbers are blanked out. The row
 * stands in for its first member (by name) and adds up what the filters need from all of them.
 */
export function groupFamilies(facts: GapFact[]): GapFact[] {
  const groups = new Map<string, GapFact[]>();
  const keyOf = new Map<GapFact, string>();
  for (const g of facts) {
    const stem = g.reaction_id && g.reaction_name ? nameStem(g.reaction_name) : null;
    if (!stem) continue;
    const key = `${g.gap_type}|${g.pathway_id ?? ""}|${g.dismissed ?? ""}|${g.fixed_upstream}|${g.not_human}|${g.submissions > 0}|${stem}`;
    keyOf.set(g, key);
    const list = groups.get(key);
    if (list) list.push(g);
    else groups.set(key, [g]);
  }
  const out: GapFact[] = [];
  const done = new Set<string>();
  for (const g of facts) {
    const key = keyOf.get(g);
    const list = key ? groups.get(key)! : undefined;
    if (!key || !list || list.length < FAMILY_MIN) {
      out.push(g);
      continue;
    }
    if (done.has(key)) continue;
    done.add(key);
    const sorted = [...list].sort((a, b) => a.reaction_name!.localeCompare(b.reaction_name!) || a.reaction_id!.localeCompare(b.reaction_id!));
    const head = sorted[0];
    out.push({
      ...head,
      copies: undefined,
      compartments: [...new Set(list.flatMap((m) => m.compartments))],
      submissions: list.reduce((a, m) => a + m.submissions, 0),
      good: list.some((m) => m.good),
      hint_count: Math.max(...list.map((m) => m.hint_count)),
      genes: Math.max(...list.map((m) => m.genes)),
      disease_genes: Math.max(...list.map((m) => m.disease_genes)),
      papers: list.some((m) => m.papers !== null) ? Math.max(...list.map((m) => m.papers ?? 0)) : null,
      near_reactions: [...new Set(list.flatMap((m) => m.near_reactions))],
      gene_ids: [...new Set(list.flatMap((m) => m.gene_ids))],
      family: {
        key: familyId(key),
        label: labelFor(sorted.map((m) => m.reaction_name!)),
        members: sorted.map((m) => ({ reaction_id: m.reaction_id!, name: m.reaction_name!, ...(m.copies?.length ? { copies: m.copies } : {}) })),
      },
    });
  }
  return out;
}

/** A short, stable id for a family key (FNV-1a), so links to one family stay readable. */
function familyId(key: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < key.length; i++) {
    h ^= key.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return (h >>> 0).toString(36);
}

/** How many gaps a list of rows stands for, counting every family member and compartment copy. */
export function gapsIn(rows: GapFact[]): number {
  return rows.reduce(
    (a, g) => a + (g.family ? g.family.members.reduce((b, m) => b + 1 + (m.copies?.length ?? 0), 0) : 1 + (g.copies?.length ?? 0)),
    0,
  );
}
