/** Shared, client-safe vocabulary: gap types, categories, currency metabolites, labels. */

export type GapType = "orphan_reaction" | "unsupported_reaction" | "unmapped_reaction" | "dead_end_metabolite";

export const GAP_TYPES: Record<
  GapType,
  { label: string; short: string; description: string; help: string; contribution: "enzyme" | "citation" | "note" }
> = {
  orphan_reaction: {
    label: "No known enzyme",
    short: "No enzyme",
    description: "The reaction happens in human metabolism, but no gene or enzyme is known to carry it out.",
    help: "Know which human gene encodes the enzyme? Suggest it with a paper that shows it.",
    contribution: "enzyme",
  },
  unsupported_reaction: {
    label: "Needs a citation",
    short: "No citation",
    description:
      "No paper is attached here yet. Most of these came from the model without a reference, which doesn't mean the reaction is in doubt, so they don't count against completeness.",
    help: "Add a PubMed ID or DOI for a paper that demonstrates this reaction.",
    contribution: "citation",
  },
  unmapped_reaction: {
    label: "Chemistry not mapped",
    short: "Unmapped",
    description: "The reaction isn't linked to a Rhea reaction or an EC number, so its exact chemistry is unconfirmed.",
    help: "Point to the matching Rhea reaction or EC number, with a source.",
    contribution: "citation",
  },
  dead_end_metabolite: {
    label: "Dead-end metabolite",
    short: "Dead end",
    description:
      "In this compartment the molecule is only ever produced, or only ever consumed. Some reaction or transporter is probably missing.",
    help: "Describe the missing reaction or transporter, with a paper if you have one.",
    contribution: "note",
  },
};

/**
 * Gaps that make a reaction count as incomplete: nobody knows the enzyme, or the chemistry isn't
 * pinned down. A missing citation is a to-do for the evidence trail, not a hole in the map, so it
 * isn't one of them.
 */
export const COMPLETENESS_GAPS: GapType[] = ["orphan_reaction", "unmapped_reaction"];
export const blocksCompleteness = (t: GapType) => COMPLETENESS_GAPS.includes(t);

export const GAP_ORDER: GapType[] = ["orphan_reaction", "dead_end_metabolite", "unmapped_reaction", "unsupported_reaction"];

export function isGapType(value: string | undefined | null): value is GapType {
  return !!value && value in GAP_TYPES;
}

/** Small molecules that take part in hundreds of reactions. Hidden on maps by default. */
export const CURRENCY = new Set(
  [
    "H2O", "H+", "ATP", "ADP", "AMP", "GTP", "GDP", "UTP", "UDP", "CTP", "CDP", "NAD+", "NADH", "NADP+", "NADPH",
    "Pi", "PPi", "CO2", "O2", "CoA", "H2O2", "NH3", "FAD", "FADH2", "HCO3-", "Na+", "K+", "sodium", "potassium",
    "chloride", "superoxide", "acetyl-CoA", "ferricytochrome C", "ferrocytochrome C", "ubiquinol", "ubiquinone",
  ].map((s) => s.toLowerCase()),
);

export function isCurrency(name: string): boolean {
  return CURRENCY.has(name.toLowerCase());
}

export const COMPARTMENT_COLORS: Record<string, string> = {
  c: "#0f766e",
  m: "#7c3aed",
  e: "#475569",
  r: "#b45309",
  x: "#be185d",
  l: "#1d4ed8",
  g: "#4d7c0f",
  n: "#0369a1",
  i: "#6d28d9",
};

export const CATEGORIES: { id: string; name: string; match: RegExp }[] = [
  { id: "energy", name: "Energy", match: /oxidative phosphorylation|ros detox/i },
  {
    id: "carbohydrate",
    name: "Carbohydrates",
    match:
      /glycolysis|pentose|fructose|galactose|starch|amino sugar|pyruvate|tricarboxylic|glyoxylate|propanoate|butanoate|inositol|ascorbate|c5-branched|dietary fiber/i,
  },
  {
    id: "amino-acid",
    name: "Amino acids",
    match:
      /alanine|arginine|cysteine|glycine|histidine|lysine|phenylalanine|tryptophan|tyrosine|valine|glutathione|urea cycle|other amino acids|serotonin|sulfur|hippurate/i,
  },
  { id: "nucleotide", name: "Nucleotides", match: /purine|pyrimidine|nucleotide/i },
  {
    id: "cofactor",
    name: "Cofactors & vitamins",
    match: /vitamin|folate|biotin|thiamine|riboflavin|nicotinate|pantothenate|porphyrin|heme|biopterin|retinol|lipoic/i,
  },
  {
    id: "glycan",
    name: "Glycans",
    match: /glycan|chondroitin|heparan|keratan|blood group|gpi\)|glycosylphosphatidylinositol/i,
  },
  {
    id: "lipid",
    name: "Lipids & steroids",
    match:
      /fatty|beta oxidation|carnitine|cholesterol|steroid|bile|sphingo|glycero|acyl|eicosanoid|leukotriene|prostaglandin|arachidonic|linoleate|omega|ether lipid|androgen|estrogen|glucocorticoid|terpenoid|ubiquinone|phosphatidylinositol/i,
  },
  { id: "protein", name: "Proteins & peptides", match: /protein|peptide|aminoacyl/i },
  { id: "xenobiotic", name: "Drugs & xenobiotics", match: /drug|xenobiotic|toluene|octane|alkaloid|insect/i },
];

export function categoryOf(pathwayName: string, kind: string): { id: string; name: string } {
  if (kind === "transport") return { id: "transport", name: "Transport" };
  if (kind === "exchange") return { id: "exchange", name: "Exchange" };
  if (kind === "other") return { id: "other", name: "Other" };
  const c = CATEGORIES.find((c) => c.match.test(pathwayName));
  return c ? { id: c.id, name: c.name } : { id: "other", name: "Other" };
}

export const COMPARTMENT_NAMES: Record<string, string> = {
  c: "Cytosol",
  e: "Extracellular",
  g: "Golgi apparatus",
  i: "Inner mitochondria",
  l: "Lysosome",
  m: "Mitochondria",
  n: "Nucleus",
  r: "Endoplasmic reticulum",
  x: "Peroxisome",
};

export interface Participant {
  molecule_id: string;
  name: string;
  compartment_id: string;
  stoichiometry: number;
}

/** A readable reaction name. Many model reactions are named only by id; for those, describe the chemistry. */
export function reactionTitle(name: string, id: string, participants?: Participant[]): string {
  if (name && name !== id && !/^MAR\d+$/.test(name)) return name;
  if (!participants?.length) return id;
  const main = participants.filter((p) => !isCurrency(p.name));
  const use = main.length >= 2 ? main : participants;
  const left = use.filter((p) => p.stoichiometry < 0).map((p) => p.name);
  const right = use.filter((p) => p.stoichiometry > 0).map((p) => p.name);
  return `${left.join(" + ") || "∅"} → ${right.join(" + ") || "∅"}`;
}

export function compartmentName(id: string): string {
  return COMPARTMENT_NAMES[id] ?? id;
}

/**
 * Where a reaction happens. A reaction whose participants all sit in one compartment
 * happens there. When a molecule is used up in one compartment and made in another,
 * the reaction moves it across a membrane (transport).
 */
export function reactionLocation(participants: Participant[]): {
  compartments: string[];
  moves: { names: string[]; from: string; to: string }[];
} {
  const compartments = [...new Set(participants.map((p) => p.compartment_id))].sort((a, b) =>
    compartmentName(a).localeCompare(compartmentName(b)),
  );
  const moves = new Map<string, { names: string[]; from: string; to: string }>();
  for (const a of participants) {
    if (a.stoichiometry >= 0) continue;
    const b = participants.find(
      (p) => p.molecule_id === a.molecule_id && p.stoichiometry > 0 && p.compartment_id !== a.compartment_id,
    );
    if (!b) continue;
    const key = `${a.compartment_id}>${b.compartment_id}`;
    const m = moves.get(key) ?? { names: [], from: a.compartment_id, to: b.compartment_id };
    m.names.push(a.name);
    moves.set(key, m);
  }
  // Show the main molecules first; cofactors like H+ ride along.
  for (const m of moves.values()) m.names.sort((x, y) => Number(isCurrency(x)) - Number(isCurrency(y)));
  return { compartments, moves: [...moves.values()] };
}

export function formatCoefficient(n: number): string {
  const a = Math.abs(n);
  return a === 1 ? "" : `${Number.isInteger(a) ? a : a.toFixed(2)} `;
}

export function citationUrl(kind: string, ref: string): string {
  if (kind === "pmid") return `https://pubmed.ncbi.nlm.nih.gov/${ref}/`;
  if (kind === "doi") return `https://doi.org/${ref}`;
  return ref;
}

/** Normalize what a contributor typed into a citation. */
export function parseCitation(raw: string): { kind: "pmid" | "doi" | "url"; ref: string } | null {
  const s = raw.trim();
  if (!s) return null;
  const pmid = s.match(/^(?:pmid:?\s*)?(\d{4,9})$/i) ?? s.match(/pubmed\.ncbi\.nlm\.nih\.gov\/(\d+)/i);
  if (pmid) return { kind: "pmid", ref: pmid[1] };
  const doi = s.match(/(10\.\d{4,9}\/\S+)/);
  if (doi) return { kind: "doi", ref: doi[1].replace(/[.,;]+$/, "") };
  if (/^https?:\/\/\S+$/i.test(s)) return { kind: "url", ref: s };
  return null;
}

/**
 * What earns credit, and how much. Only outcomes count: accepted work (lost again if reverted),
 * resolved reports, accepted summaries, upheld flags, and reviews that matched the final
 * decision. Harder gaps are worth more. See docs/gamification-design.md.
 */
export const CREDIT_ACTIVITIES = {
  enzyme_assigned: { points: 20, label: "Enzyme assigned to an orphan reaction", when: "contribution accepted" },
  chemistry_mapped: { points: 10, label: "Chemistry mapped (Rhea or EC)", when: "contribution accepted" },
  dead_end_explained: { points: 10, label: "Dead-end metabolite explained", when: "contribution accepted" },
  citation_added: { points: 5, label: "Citation added to a reaction", when: "contribution accepted" },
  report_fixed: { points: 10, label: "Error reported and fixed", when: "a curator resolved the report" },
  summary_written: { points: 10, label: "Pathway summary written", when: "a curator accepted the summary" },
  flag_upheld: { points: 5, label: "Flag upheld", when: "a curator agreed and removed the contribution" },
  review_confirmed: { points: 2, label: "Review confirmed", when: "your vote matched the final decision" },
} as const;
export type CreditActivity = keyof typeof CREDIT_ACTIVITIES;

/** Points an accepted contribution on this kind of gap earns. */
export function pointsForGap(t: GapType): number {
  const a: CreditActivity =
    t === "orphan_reaction"
      ? "enzyme_assigned"
      : t === "unmapped_reaction"
        ? "chemistry_mapped"
        : t === "dead_end_metabolite"
          ? "dead_end_explained"
          : "citation_added";
  return CREDIT_ACTIVITIES[a].points;
}
/** A submission is accepted when its weighted score reaches ACCEPT_SCORE, and closed at REJECT_SCORE. */
export const ACCEPT_SCORE = 3;
export const REJECT_SCORE = -3;

export type Role = "member" | "curator" | "admin" | "banned";
export const ROLES: Role[] = ["member", "curator", "admin", "banned"];
export const isCurator = (role: string | null | undefined) => role === "curator" || role === "admin";

/** How much one review counts. Trusted contributors have TRUSTED_AFTER accepted contributions. */
export const VOTE_WEIGHT = { member: 1, trusted: 2, curator: 3 } as const;
export const TRUSTED_AFTER = 3;

/** Per-user limits over a rolling 24 hours. New accounts (nothing accepted yet) get the lower one. */
export const RATE_LIMITS = {
  submissions: { newcomer: 10, member: 40 },
  votes: { newcomer: 60, member: 300 },
  flags: 20,
  reports: 20,
} as const;

/** What can be reported about a reaction, metabolite or gene. Problem reports go to curators. */
export type ReportTarget = "reaction" | "molecule" | "gene";
export type ReportProblem =
  | "wrong_enzyme"
  | "missing_enzyme"
  | "wrong_compartment"
  | "wrong_equation"
  | "wrong_identifier"
  | "wrong_pathway"
  | "not_in_humans"
  | "duplicate"
  | "other";

export const REPORT_PROBLEMS: Record<ReportProblem, { label: string; targets: ReportTarget[]; placeholder: string }> = {
  wrong_enzyme: {
    label: "Wrong enzyme or gene",
    targets: ["reaction", "gene"],
    placeholder: "e.g. LDHC is testis-specific and doesn't do this reaction in the liver",
  },
  missing_enzyme: {
    label: "Missing enzyme or gene",
    targets: ["reaction", "gene"],
    placeholder: "e.g. GPT2 also catalyzes this in mitochondria",
  },
  wrong_compartment: {
    label: "Wrong place in the cell",
    targets: ["reaction", "molecule"],
    placeholder: "e.g. This happens in the mitochondrial matrix, not the cytosol",
  },
  wrong_equation: {
    label: "Wrong equation, direction or balance",
    targets: ["reaction"],
    placeholder: "e.g. The reaction uses NADPH, not NADH, and is irreversible",
  },
  wrong_identifier: {
    label: "Wrong identifier or name",
    targets: ["reaction", "molecule", "gene"],
    placeholder: "e.g. ChEBI should be the (S) form, CHEBI:16651",
  },
  wrong_pathway: {
    label: "In the wrong pathway",
    targets: ["reaction"],
    placeholder: "e.g. This is part of ethanol metabolism, not glycolysis",
  },
  not_in_humans: {
    label: "Doesn't happen in humans",
    targets: ["reaction", "molecule", "gene"],
    placeholder: "e.g. Humans lost this enzyme; CMAH is a pseudogene",
  },
  duplicate: {
    label: "Duplicate of another entry",
    targets: ["reaction", "molecule", "gene"],
    placeholder: "e.g. Same as MAR04388",
  },
  other: { label: "Something else", targets: ["reaction", "molecule", "gene"], placeholder: "What's wrong?" },
};

export function isReportProblem(value: string | null | undefined): value is ReportProblem {
  return !!value && value in REPORT_PROBLEMS;
}

/** Why a curator closed a gap without filling it (migration 011). */
export const DISMISS_REASONS = {
  not_in_humans: "Not in humans (the enzyme or reaction doesn't exist in people)",
  spontaneous: "Happens on its own, no enzyme needed",
  model_artifact: "Modeling artifact (a pool, lumped or placeholder reaction)",
  fixed_upstream: "Already fixed in Human-GEM",
  known_elsewhere: "Answered elsewhere (cite it in the note)",
  other: "Other (explain in the note)",
} as const;
export type DismissReason = keyof typeof DISMISS_REASONS;
export const isDismissReason = (v: string): v is DismissReason => v in DISMISS_REASONS;

/**
 * Most candidates for one EC number means the EC is a family-wide one (cytochrome P450s,
 * phospholipases): a hint, not a quick answer.
 */
export const FOCUSED_HINTS = 5;
