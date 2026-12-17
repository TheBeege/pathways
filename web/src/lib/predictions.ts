/**
 * Predictions (migration 022): what the system guesses might fill a gap.
 *
 * A prediction is not a claim and never counts as filling a gap. Everything the site shows about
 * one says who made it (a method, not a person), how sure the method is, and why — and how often
 * that method is right when it is tested against answers we already know.
 *
 * Production only migrates when the Sync data workflow runs, so every read here works on a
 * database without these tables: it returns nothing instead of failing.
 */
import { query, tableExists } from "./db";
import type { GapType } from "./domain";

export type Suggests = "citation" | "enzyme" | "reaction";

export interface Method {
  id: string;
  title: string;
  /** One line, for a badge or a list heading. */
  oneLiner: string;
  /** How the method works, in plain language. */
  how: string;
  /** Where the data comes from, with licences. */
  sources: { name: string; href: string; licence: string }[];
  /** What it cannot do, and where it is likely to be wrong. */
  limits: string;
  /** How the method is tested against answers we already know. */
  tested: string;
  gapTypes: GapType[];
  suggests: Suggests;
}

export const METHODS: Record<string, Method> = {
  citation_hint: {
    id: "citation_hint",
    title: "Citation hints from UniProt",
    oneLiner: "Papers UniProt already cites for this exact chemistry",
    how: "The reaction has no paper behind it, but the model does say which gene catalyzes it. UniProt's entry for that gene lists its catalytic activities, each with the papers behind them. Where one of those activities is the same reaction (the same Rhea id) or the same EC number, the papers for it are the obvious candidates for the missing citation. A Rhea match means the same reaction; an EC match means the same kind of chemistry, which the paper may have measured on a different substrate.",
    sources: [
      { name: "UniProt", href: "https://www.uniprot.org", licence: "CC BY 4.0" },
      { name: "Rhea", href: "https://www.rhea-db.org", licence: "CC BY 4.0" },
    ],
    limits:
      "It only works where the model already assigns a gene, so it says nothing about reactions with no enzyme. It proposes papers about the enzyme's chemistry, not necessarily about this reaction in this compartment or tissue, and UniProt's own annotation can be wrong. Nothing checks that the paper is about humans.",
    tested:
      "Run again over reactions that do have a recorded paper, with those papers hidden, and scored on how often the recorded paper comes back.",
    gapTypes: ["unsupported_reaction"],
    suggests: "citation",
  },
  reaction_similarity: {
    id: "reaction_similarity",
    title: "Enzymes from similar chemistry",
    oneLiner: "The enzyme of the reaction whose chemistry looks the same",
    how: "Nobody knows what catalyzes this reaction, but something else in the model does nearly the same chemistry, and that reaction has an enzyme. Each reaction is described by what it changes rather than by which molecules it uses: the circular substructures (Morgan fingerprints, radius 2) that appear on one side of the equation and not the other. Two reactions count as similar when those sets of changes overlap, measured by the Jaccard index. The enzymes of the most similar reactions become the candidates, and the score is that similarity. This is the idea behind BridgIT, built from the structures Human-GEM already carries. Candidates are then re-ordered by tissue: a gene the Human Protein Atlas finds switched on in the tissues where the pathway's known enzymes are moves up, one found in none of them moves down, and either way the reason is written into the suggestion.",
    sources: [
      { name: "Human-GEM", href: "https://github.com/SysBioChalmers/Human-GEM", licence: "CC BY 4.0" },
      { name: "RDKit", href: "https://www.rdkit.org", licence: "BSD-3-Clause" },
      { name: "Human Protein Atlas", href: "https://www.proteinatlas.org", licence: "CC BY 4.0" },
    ],
    limits:
      "It knows chemistry and little else: not the compartment, not the tissue, and the tissue check is RNA across whole tissues, not protein in a cell, so it is a weak signal in its own right. The easy hits are the same reaction in another compartment, which is why the harder number below leaves those out. Generic chemistry (adding a glucuronide, extending an acyl chain) matches many enzymes at once, so a strong score on a common transformation is weak evidence about the particular gene — the family it points at is more reliable than the gene. Reactions whose metabolites have no structure in the model get no suggestion at all.",
    tested:
      "Every Nth reaction that does have an enzyme is held out, the index is rebuilt without it, and the method is scored on whether a real enzyme of that reaction comes back. Reported twice: with and without near-identical reactions, which are the easy case.",
    gapTypes: ["orphan_reaction"],
    suggests: "enzyme",
  },
  missing_step: {
    id: "missing_step",
    title: "A missing step between two dead ends",
    oneLiner: "One reaction that would free two stranded metabolites at once",
    how: "A dead-end metabolite can only be made here, or only be used up. When one of each sits in the same compartment, and a step from the one to the other is chemistry the model already does somewhere else, that step is a candidate for the reaction nobody has recorded. Pairs are filtered by formula first, since one enzymatic step rarely rebuilds a molecule, then scored by how much the step resembles a known reaction. This is classic gap-filling, with the model itself as the pool of reactions to borrow from.",
    sources: [
      { name: "Human-GEM", href: "https://github.com/SysBioChalmers/Human-GEM", licence: "CC BY 4.0" },
      { name: "RDKit", href: "https://www.rdkit.org", licence: "BSD-3-Clause" },
    ],
    limits:
      "It speaks for few gaps: both ends have to be stranded in the same compartment, with structures, and close enough in formula. A looser version that paired a dead end with any metabolite in the compartment was tried and dropped — it answered nearly every gap and picked the right partner 7% of the time, which is a shortlist nobody should read. The direction can be the wrong way round, since it follows what each end needs rather than the thermodynamics, and a chemically tidy step is not evidence that the step happens in a human cell. Nothing here checks that an enzyme for it exists.",
    tested:
      "By taking reactions out of the model. A reaction is hidden, the dead ends are recomputed as if it had never existed, the reaction is hidden from the chemistry too, and the method is scored on whether it proposes a step between that reaction's own metabolites.",
    gapTypes: ["dead_end_metabolite"],
    suggests: "reaction",
  },
  flux_consistency: {
    id: "flux_consistency",
    title: "Reactions that would restore flux",
    oneLiner: "One reaction that lets a stranded metabolite move again, checked by solving the model",
    how: "A dead-end metabolite can only be made here, or only be used up, so mass balance forces every reaction that touches it to zero flux: in a flux-balance model those reactions are blocked. This method asks which single reaction, added to the model, would let them run again. The candidates are the dull ones that genome-scale models are usually missing: a transporter, where the same metabolite already sits in another compartment and nothing moves it between the two; a copy of a reaction that happens in another compartment, where every metabolite it needs is present here as well; or, outside the cell, an exchange with the medium. Each candidate is then tested rather than assumed — it is added to the stoichiometric model and the linear program maximises flux through it, so a candidate only appears if the solved model agrees it would carry flux. Most are thrown out. Transport candidates also carry the model’s own precedent: how often it already moves this molecule somewhere, and how busy that membrane is.",
    sources: [
      { name: "Human-GEM", href: "https://github.com/SysBioChalmers/Human-GEM", licence: "CC BY 4.0" },
      { name: "HiGHS", href: "https://highs.dev", licence: "MIT" },
    ],
    limits:
      "This is arithmetic, not evidence. A reaction that makes the model balance is a hypothesis, and flux gap-filling is well known for proposing transporters nobody has ever found; no part of it checks that a transport protein exists, that the enzyme is present in the compartment, or that the direction is thermodynamically sensible. It only speaks for dead-end metabolites that the full stoichiometry really does block, and only where the molecule already exists somewhere else in the model, which leaves most gaps untouched. Where several compartments would do, several are offered, and the model cannot tell which. Everything comes from the model’s own chemistry, one reaction at a time, so a hole that needs two new reactions, or chemistry the model has never seen, stays a hole.",
    tested:
      "By taking transporters out. A transport reaction whose removal strands the metabolite it moves is hidden, the method is run on the smaller model, and it is scored on whether it proposes transport back to the compartment the removed reaction actually connected. Proposing some transporter is the easy part, so the numbers are also reported for the cases where the metabolite exists in three or more other compartments and the method has to choose.",
    gapTypes: ["dead_end_metabolite"],
    suggests: "reaction",
  },
  rule_step: {
    id: "rule_step",
    title: "Reactions from known templates",
    oneLiner: "A reaction template of a known enzyme family, fired on a stranded metabolite",
    how: "Every other method here can only offer chemistry the model already contains: an enzyme carried over from a similar reaction, or a whole reaction borrowed from elsewhere. This one generalises instead. RetroRules turns known biochemical reactions into reaction templates — a pattern covering the atoms that change, at a chosen radius around the reaction centre, with the EC number and the reaction it came from. Applying a template to a stranded metabolite enumerates what enzymes of that family could do to it. A candidate is kept only when every molecule on the other side is one this compartment already has, because an invented metabolite is a bigger gap rather than a filled one; only specific templates are used (radius 6 to 8, which means most of the molecule has to match), and a template that fires on hundreds of metabolites is dropped as too generic to mean anything. Candidates with one molecule each side are then screened against thermodynamics like any other proposed step.",
    sources: [
      { name: "RetroRules", href: "https://retrorules.org", licence: "CC BY 4.0" },
      { name: "Human-GEM", href: "https://github.com/SysBioChalmers/Human-GEM", licence: "CC BY 4.0" },
      { name: "RDKit", href: "https://www.rdkit.org", licence: "BSD-3-Clause" },
    ],
    limits:
      "A template is a family of reactions some enzyme somewhere is known to catalyze. It says the chemistry is of a known kind, and nothing at all about whether a human enzyme does it, in this compartment, to this molecule — no gene is named, and many templates come from reactions in other organisms. Structures are matched on the molecular skeleton where the exact structure does not match, so stereochemistry or protonation can differ, and the suggestion says when that happened. Metabolites with no structure in the model get nothing. The enumeration is capped in several places for time, so a quiet gap is not evidence that no template fits it.",
    tested:
      "By hiding reactions. Simple one-substrate, one-product reactions of the model are held out one at a time, the templates are fired on the substrate, and the method is scored on whether the real product comes back — in the top three, and as the first suggestion. The test is kinder than production, because there any molecule in the model may be the partner rather than only those in the same compartment, so read the precision figure next to it.",
    gapTypes: ["dead_end_metabolite"],
    suggests: "reaction",
  },
  unassigned_enzyme: {
    id: "unassigned_enzyme",
    title: "Human proteins with no reaction",
    oneLiner: "A protein nobody has given a job, in the right family for this chemistry",
    how: "Two unexplained things are put together: a reaction nobody has an enzyme for, and a reviewed human protein that catalyzes nothing anywhere in the model. The link between them is the protein family. Pathways takes the reaction whose chemistry is closest, looks up the InterPro domains of its enzyme, and lists the unassigned human proteins that carry those same domains. A protein whose own EC number is the same kind of chemistry scores higher, and UniProt's own \"uncharacterized\" or \"putative\" proteins are shown first, since those are the ones the literature has left open.",
    sources: [
      { name: "UniProt", href: "https://www.uniprot.org", licence: "CC BY 4.0" },
      { name: "InterPro", href: "https://www.ebi.ac.uk/interpro/", licence: "CC0" },
      { name: "Human-GEM", href: "https://github.com/SysBioChalmers/Human-GEM", licence: "CC BY 4.0" },
    ],
    limits:
      "A shared domain is a family resemblance, not a job description. Proteins in one family often act on different substrates, some have no catalytic role at all, and a protein with no reaction in Human-GEM may simply be a protein Human-GEM doesn't cover. This is the weakest method here by design: it exists to put a name in front of a curator who knows the family, not to settle anything, and its scores stay low to say so.",
    tested:
      "Only reactions whose enzyme catalyzes nothing else can be tested, because any other enzyme stays assigned when the reaction is hidden and would never be offered. Those are held out and the method is scored on whether the real enzyme comes back.",
    gapTypes: ["orphan_reaction"],
    suggests: "enzyme",
  },
  molecule_chemistry: {
    id: "molecule_chemistry",
    title: "Nearest molecule the model knows",
    oneLiner: "The enzymes that handle whatever this unexplained molecule most looks like",
    how: "This one is about a molecule rather than a reaction: something ChEBI records in human samples that no reaction in the model makes or uses. Pathways breaks every model molecule into its substructures, does the same to the unexplained molecule, and finds the ones that share the most. It then names the enzymes known to act on that nearest molecule. A compound that looks like a bile acid is probably handled by the enzymes that handle bile acids, so the answer is a family to look in, not an enzyme that was shown to do anything.",
    sources: [
      { name: "ChEBI", href: "https://www.ebi.ac.uk/chebi", licence: "CC BY 4.0" },
      { name: "Human-GEM", href: "https://github.com/SysBioChalmers/Human-GEM", licence: "CC BY 4.0" },
    ],
    limits:
      "Looking alike is not being alike: one extra bond can put a molecule beyond an enzyme's reach, and enzymes that act on very different molecules share no structure to find. The molecule may also not be made by the body at all, in which case no human enzyme is the answer. Scores are capped well below a confident claim for that reason.",
    tested:
      "A molecule the model does know is hidden from the search, and the method has to name the enzymes that act on it from the other molecules alone. A second number repeats the test with near-identical neighbours thrown out, since those usually share their enzymes and flatter the method.",
    gapTypes: [],
    suggests: "enzyme",
  },
  foreign_enzyme: {
    id: "foreign_enzyme",
    title: "Enzyme known in another species",
    oneLiner: "Human proteins carrying the EC number of a reaction only other organisms are known to run",
    how: "Some molecules seen in humans do have a reaction in Rhea, but every enzyme known to run it belongs to another organism. Pathways takes that reaction's EC number, which says what kind of chemistry it is, and lists reviewed human proteins annotated with the same EC. Where the EC number is shared by more than a dozen human proteins it says nothing at all, since naming twenty candidates is not a prediction.",
    sources: [
      { name: "Rhea", href: "https://www.rhea-db.org", licence: "CC BY 4.0" },
      { name: "UniProt", href: "https://www.uniprot.org", licence: "CC BY 4.0" },
      { name: "ChEBI", href: "https://www.ebi.ac.uk/chebi", licence: "CC BY 4.0" },
    ],
    limits:
      "The honest answer for many of these molecules is that no human enzyme makes them: they come from food, medicines or gut bacteria. An EC number in common also doesn't mean an enzyme accepts the same substrate. Treat a suggestion as a question to ask, not a lead to follow blindly.",
    tested:
      "Measured on reactions where a human enzyme is already known: the enzyme is hidden and the method has to name a human protein carrying the same EC number. That is an easier question than the real one, where no human enzyme is annotated at all, so read the number as a ceiling rather than what to expect.",
    gapTypes: [],
    suggests: "enzyme",
  },
};

/**
 * A screen is not a method: it suggests nothing of its own, it only judges what the methods
 * suggest, and it is measured on its own terms.
 */
export interface Screen {
  id: string;
  title: string;
  oneLiner: string;
  how: string;
  sources: { name: string; href: string; licence: string }[];
  limits: string;
  tested: string;
  /** Which methods it is applied to. */
  applies: string[];
}

export const SCREENS: Record<string, Screen> = {
  thermodynamics: {
    id: "thermodynamics",
    title: "Thermodynamic screening",
    oneLiner: "Whether a proposed step could run at all, and what the model's own reactions cost",
    how: "eQuilibrator estimates the Gibbs energy of a biochemical reaction from its component groups, trained on the equilibrium constants measured in NIST's thermodynamics of enzyme-catalysed reactions database. Pathways uses it twice. Reactions the model already has get an energy, shown on the reaction page, at human conditions rather than the textbook standard state: pH 7.4, ionic strength 0.15 M, pMg 3, 37 °C. Reactions nobody has recorded — the steps the gap-filling methods propose — are judged: a step that would have to climb more than 30 kJ/mol at 1 mM concentrations cannot run in a cell without something paying for it, so it is marked against, scored down, and the number goes into the sentence a curator reads.",
    sources: [
      { name: "eQuilibrator", href: "https://equilibrator.weizmann.ac.il", licence: "MIT" },
      { name: "MetaNetX", href: "https://www.metanetx.org", licence: "CC BY 4.0" },
      { name: "ChEBI", href: "https://www.ebi.ac.uk/chebi/", licence: "CC BY 4.0" },
    ],
    limits:
      "An estimate from chemical groups is not a measurement, and the uncertainty is often tens of kilojoules — where it is larger than 40 kJ/mol the screen says nothing rather than guessing. For reactions the model has, the energy is computed properly; for a proposed step there is no reaction to hand eQuilibrator, so it is added up from per-compound formation energies, which is coarser and assumes the errors are independent when they are not. Transport is left out entirely: moving a molecule across a membrane is about gradients and charge, which none of this covers. Metabolites with no MetaNetX or ChEBI identifier get no energy at all, and KEGG identifiers are deliberately not used, because KEGG needs a licence.",
    tested:
      "Against Human-GEM's own curated directions, which eQuilibrator never sees: a reaction the model marks irreversible is a claim that it runs one way, and the estimate should agree. How often it does, and how often it flatly contradicts the model, are both published below. For the gap-filling methods the screen is also measured the only way that matters — the held-out test is run again with uphill steps thrown out, so its hit rate can be compared with the unscreened one. That comparison says the screen does not help: thrown-out steps included two of the twenty-eight answers the test got right and nothing it got wrong. So an uphill step is marked and scored down, never dropped, and what the screen really buys is a number in front of whoever reads the suggestion.",
    applies: ["missing_step", "rule_step"],
  },
};

export const SUGGESTS_LABELS: Record<Suggests, { label: string; help: string }> = {
  citation: { label: "Citation", help: "A paper that may be the evidence this reaction is missing." },
  enzyme: { label: "Enzyme", help: "A human gene that may catalyze this reaction." },
  reaction: { label: "Reaction", help: "A reaction that may be missing from the model." },
};

export const METRIC_LABELS: Record<string, { label: string; help: string }> = {
  coverage: { label: "Coverage", help: "Share of the held-out cases where the method suggested anything at all." },
  hit_rate: { label: "Hit rate", help: "Of the cases it answered, how often the known answer was among its suggestions." },
  top_hit_rate: { label: "First-guess hit rate", help: "Of the cases it answered, how often its first suggestion was the known answer." },
  precision: { label: "Precision", help: "Share of all suggestions that match a known answer. A floor, not a ceiling: a suggestion can be right without being recorded." },
  hit_rate_without_twins: {
    label: "Hit rate, hard cases",
    help: "The same test with near-identical reactions (the same chemistry in another compartment) thrown out, so the method has to generalise.",
  },
  top_hit_rate_with_tissues: {
    label: "First guess, with tissue data",
    help: "The same first-guess test after candidates expressed where the pathway is are moved up. Compare it with the plain first-guess number to see whether tissue data helps.",
  },
  hit_rate_without_twins_molecules: {
    label: "Hit rate, hard cases",
    help: "The same test with near-identical molecules thrown out, so the method has to generalise.",
  },
  hit_rate_with_a_choice: {
    label: "Hit rate, with a real choice",
    help: "The same test over the held-out cases where the metabolite also exists in three or more other compartments, so the method has to pick the right one rather than the only one.",
  },
  hit_rate_with_thermodynamics: {
    label: "Hit rate, with the energy screen",
    help: "The same held-out test with steps eQuilibrator calls uphill thrown out. Compare it with the plain hit rate to see whether the screen helps.",
  },
  direction_agreement: {
    label: "Agrees with the model's direction",
    help: "Of the reactions Human-GEM marks irreversible, how often the estimated energy makes that direction the downhill one. eQuilibrator never sees the annotation.",
  },
  direction_conflict: {
    label: "Contradicts the model",
    help: "Of those same reactions, how often the estimate says the model's direction is more than 30 kJ/mol uphill. Either the direction, the coupling or the estimate is wrong — all three are worth a look.",
  },
  reversible_near_equilibrium: {
    label: "Reversible and near equilibrium",
    help: "Of the reactions the model marks reversible, how many sit within 30 kJ/mol of equilibrium, which is what reversible should mean.",
  },
  ec_class_match: {
    label: "Right kind of chemistry",
    help: "How often the reaction it matched does the same kind of chemistry (the first three digits of the EC number), even where the gene itself was different.",
  },
};

export interface Prediction {
  id: number;
  method: string;
  gap_type: GapType;
  suggests: Suggests;
  value: string;
  label: string;
  why: string;
  score: number;
  reaction_id: string | null;
  reaction_name: string | null;
  molecule_id: string | null;
  molecule_name: string | null;
  compartment_id: string | null;
  /** A molecule seen in humans that the model has no row for; see lib/seen.ts. */
  chebi_id: string | null;
  chebi_name: string | null;
  gene_id: string | null;
  gene_symbol: string | null;
  detail: Record<string, unknown>;
  source_version: string | null;
}

export interface Benchmark {
  method: string;
  metric: string;
  value: number;
  sample: number;
  detail: string;
  run_at: string;
}

/** True once migration 022 has run. */
export function hasPredictions(): Promise<boolean> {
  return tableExists("prediction");
}

const BASE = `SELECT p.id, p.method, p.gap_type, p.suggests, p.value, p.label, p.why, p.score,
                     p.reaction_id, r.name AS reaction_name, p.molecule_id, m.name AS molecule_name,
                     p.compartment_id, p.gene_id, g.symbol AS gene_symbol, p.detail, p.source_version,
                     to_jsonb(p) ->> 'chebi_id' AS chebi_id`;
const FROM = `FROM prediction p
              LEFT JOIN reaction r ON r.id = p.reaction_id
              LEFT JOIN molecule m ON m.id = p.molecule_id
              LEFT JOIN gene g ON g.id = p.gene_id`;

/**
 * The read, with the name of the seen-in-humans molecule when that table is there. Both the
 * chebi_id column and human_molecule arrive with migrations production only runs on a sync, so
 * each is read defensively rather than assumed.
 */
async function select(): Promise<string> {
  if (!(await tableExists("human_molecule"))) return `${BASE}, NULL AS chebi_name ${FROM}`;
  return `${BASE}, h.name AS chebi_name ${FROM}
          LEFT JOIN human_molecule h ON h.chebi_id = to_jsonb(p) ->> 'chebi_id'`;
}

export async function listPredictions(opts: {
  method?: string;
  gapType?: string;
  suggests?: string;
  limit?: number;
  offset?: number;
} = {}): Promise<{ rows: Prediction[]; total: number }> {
  if (!(await hasPredictions())) return { rows: [], total: 0 };
  const where: string[] = [];
  const params: unknown[] = [];
  const add = (sql: string, value: unknown) => {
    params.push(value);
    where.push(sql.replace("$?", `$${params.length}`));
  };
  if (opts.method) add("p.method = $?", opts.method);
  if (opts.gapType) add("p.gap_type = $?", opts.gapType);
  if (opts.suggests) add("p.suggests = $?", opts.suggests);
  const filter = where.length ? ` WHERE ${where.join(" AND ")}` : "";
  const limit = Math.min(opts.limit ?? 50, 200);
  const [rows, counted] = await Promise.all([
    query<Prediction>(
      `${await select()}${filter} ORDER BY p.score DESC, p.method, p.id LIMIT ${limit} OFFSET ${Math.max(opts.offset ?? 0, 0)}`,
      params,
    ),
    query<{ total: number }>(`SELECT count(*)::int AS total FROM prediction p${filter}`, params),
  ]);
  return { rows, total: counted[0]?.total ?? 0 };
}

export async function predictionsForReaction(reactionId: string): Promise<Prediction[]> {
  if (!(await hasPredictions())) return [];
  return query<Prediction>(`${await select()} WHERE p.reaction_id = $1 ORDER BY p.score DESC, p.id`, [reactionId]);
}

export async function predictionsForMolecule(moleculeId: string): Promise<Prediction[]> {
  if (!(await hasPredictions())) return [];
  return query<Prediction>(`${await select()} WHERE p.molecule_id = $1 ORDER BY p.score DESC, p.id`, [moleculeId]);
}

/** How many predictions each method has, so a page can show the live methods only. */
export async function countByMethod(): Promise<Record<string, { total: number; gaps: number }>> {
  if (!(await hasPredictions())) return {};
  const rows = await query<{ method: string; total: number; gaps: number }>(
    `SELECT method, count(*)::int AS total,
            count(DISTINCT (coalesce(reaction_id, '') || '|' || coalesce(molecule_id, '') || '|' || coalesce(compartment_id, '')))::int AS gaps
     FROM prediction GROUP BY method`,
  );
  return Object.fromEntries(rows.map((r) => [r.method, { total: r.total, gaps: r.gaps }]));
}

export async function listBenchmarks(): Promise<Benchmark[]> {
  if (!(await tableExists("prediction_benchmark"))) return [];
  return query<Benchmark>(
    `SELECT method, metric, value::float8 AS value, sample, detail, run_at FROM prediction_benchmark
     ORDER BY method, metric`,
  );
}

export function methodOf(id: string): Method | undefined {
  return METHODS[id];
}

/** "85%" from 0.85. */
export function asPercent(value: number): string {
  return `${Math.round(value * 100)}%`;
}

/** How sure the method is, in words, so nobody reads 0.85 as a probability. */
export function confidenceWord(score: number): string {
  if (score >= 0.9) return "Strong";
  if (score >= 0.7) return "Moderate";
  return "Weak";
}

/** Predictions about a molecule seen in humans that the model has no row for. */
export async function predictionsForChebi(chebiId: string): Promise<Prediction[]> {
  if (!(await hasPredictions())) return [];
  return query<Prediction>(
    `${await select()} WHERE to_jsonb(p) ->> 'chebi_id' = $1 ORDER BY p.score DESC, p.id`,
    [chebiId],
  );
}

/** Predictions for a page of seen-in-humans molecules, grouped by ChEBI id. */
export async function predictionsByChebi(ids: string[]): Promise<Record<string, Prediction[]>> {
  if (!ids.length || !(await hasPredictions())) return {};
  const rows = await query<Prediction>(
    `${await select()} WHERE to_jsonb(p) ->> 'chebi_id' = ANY($1) ORDER BY p.score DESC, p.id`,
    [ids],
  );
  const out: Record<string, Prediction[]> = {};
  for (const r of rows) if (r.chebi_id) (out[r.chebi_id] ??= []).push(r);
  return out;
}
