# Predicting gap fills

Pathways guesses at what might fill a gap, and says so every time. This note is the design: the
rules a prediction lives under, how a method is added, and how each one is measured.

## Rules

1. **A prediction is never a claim.** It lives in its own table (`prediction`, migration 022),
   never in `claim`/`evidence`. It carries no trust level, no votes and no credit.
2. **A prediction closes nothing.** The gap stays open. Gap counts, pathway completeness, the
   trust badge and the leaderboard don't know predictions exist.
3. **Nothing predicted goes upstream.** The "Draft a Human-GEM issue" gate (`web/src/lib/upstream.ts`)
   reads accepted claims with citations and approvals. A prediction can't satisfy it, and a
   curator who acts on one still has to file the normal way, with a paper.
4. **A prediction always shows its method and its reasoning.** Each row carries `method`, a `score`
   from 0 to 1 and a `why` sentence written for a curator to judge, not to trust.
5. **Predictions are disposable.** Every data sync deletes a method's rows and writes them again,
   so nothing stale survives and a method can be changed freely.
6. **Every method is measured, and the numbers are published**, good or bad, on
   /predictions/methods and in `/api/predictions`.

## How a curator acts on one

The only route from a prediction to the model is the ordinary human one. A citation hint links to
"Add evidence from a paper" with the PubMed id filled in; an enzyme hint links to the reaction's
contribute form. The curator reads the paper, files the submission under their own name, and peers
review it. If nobody does that, the prediction stays a prediction.

## Measuring a method

Each method is run again over cases whose answer we already have, with the answer hidden, and
scored on how often it comes back. The metrics are stored in `prediction_benchmark`:

| Metric | Meaning |
| --- | --- |
| `coverage` | Share of held-out cases where the method suggested anything at all. |
| `hit_rate` | Of the cases it answered, how often the known answer was among its suggestions. |
| `top_hit_rate` | Of the cases it answered, how often its first suggestion was the known answer. |
| `precision` | Share of all suggestions that match a known answer. |

`precision` is a floor, not a ceiling: our "known answers" are rarely exhaustive (Human-GEM cites
one or two papers for a reaction, not every paper), so a suggestion can be right without being
recorded. Say so wherever the number is shown.

## Methods

| Method | Fills | Idea | Data |
| --- | --- | --- | --- |
| `citation_hint` | Needs a citation | The model already names the enzyme; UniProt cites papers for that enzyme's catalytic activities. Where an activity is the same Rhea reaction or the same EC number, those papers are the obvious candidates. | UniProt (CC BY 4.0), Rhea (CC BY 4.0) |
| `reaction_similarity` | Enzyme unknown | Describe a reaction by what it changes (Morgan substructures that appear on one side and not the other) and carry the enzyme over from the reactions whose changes look the same. BridgIT's idea, from Human-GEM's own structures. | Human-GEM (CC BY 4.0), RDKit |
| `unassigned_enzyme` | Enzyme unknown | A reviewed human protein that catalyzes nothing in the model shares InterPro domains with the enzyme of the most chemically similar reaction. The weakest method here, and scored as such. | UniProt (CC BY 4.0), InterPro (CC0), Human-GEM (CC BY 4.0) |
| `flux_consistency` | Dead-end metabolite | A stranded metabolite blocks every reaction that touches it. Find the single reaction — a transporter, a copy of a reaction from another compartment, an exchange — that would let them carry flux again, and solve the model to check that it would. | Human-GEM (CC BY 4.0), HiGHS |
| `rule_step` | Dead-end metabolite | Fire RetroRules' reaction templates — the atoms that change in a known biochemical reaction — on a stranded metabolite, and keep the hits that land on a molecule the compartment already has. The only method that proposes chemistry the model doesn't contain. | RetroRules (CC BY 4.0), Human-GEM (CC BY 4.0), RDKit |
| `missing_step` | Dead-end metabolite | One metabolite can only be made here, another can only be used up: a step between them is a candidate, if the model already does that chemistry somewhere. | Human-GEM (CC BY 4.0), RDKit |
| `molecule_chemistry` | Seen in humans, no reaction | A molecule reported in humans that the model has no row for. Find the molecule the model does know whose structure is closest, and suggest the reactions that act on it. | ChEBI (CC BY 4.0), Human-GEM (CC BY 4.0), RDKit |
| `foreign_enzyme` | Seen in humans, no reaction | Rhea records a reaction on this molecule that an enzyme somewhere runs, but no human one. Suggest the EC number, and the human genes that already carry it. | ChEBI (CC BY 4.0), Rhea (CC BY 4.0), Human-GEM (CC BY 4.0) |

Held out for `citation_hint`: reactions that do have a recorded paper. The method never sees
`evidence`, and is scored on whether the recorded paper comes back.

Held out for `reaction_similarity`: every Nth reaction that does have an enzyme, with the index
rebuilt without it. Measured on 2026-12-16 over 312 cases: 99% coverage, 65% hit rate in the top
three, 54% as the first suggestion, 53% once near-identical reactions (the same chemistry in
another compartment) are thrown out, and 88% matched to a reaction doing the same kind of
chemistry. The family it points at is much more reliable than the gene, and the method card says
so.

Held out for `missing_step`: reactions are taken out of the model one at a time. The dead ends are
recomputed as if the reaction had never existed, the reaction is hidden from the chemistry index
too, and the method is scored on whether it proposes a step between that reaction's own
metabolites. Measured on 2026-12-16: of 400 removals, 28 stranded two metabolites this method
could join back up, and all 28 were re-derived correctly. Low coverage, high precision.

Held out for `flux_consistency`: transport reactions whose removal strands the metabolite they
move. The reaction is hidden, the method runs on the smaller model, and it is scored on whether it
proposes transport back to the compartment the removed reaction connected. Proposing *a*
transporter is the method's whole shape and therefore the easy part, so the numbers are also
reported over the cases where the metabolite exists in three or more other compartments and the
method has to choose between them. Measured on 2026-12-17 over 120 held-out transporters: 97%
coverage, 99% hit rate, 91% as the first suggestion, 91% on the 33 cases with three or more
compartments to choose from, and 57% precision — of 200 suggestions, 115 name the compartment pair
of the reaction that was removed. The precision number is the one to read: where several
compartments would balance the metabolite, the method offers several and cannot tell which.

Held out for `molecule_chemistry`: molecules the model does have, and that reactions do act on, are
treated as if they were unexplained. The molecule is taken out of the index, its own reactions are
hidden, and the method is scored on whether it proposes one of them. Morgan fingerprints compared
as sets call heptanoate and behenic acid identical — the same substructures, different counts — so
the shortlist is set-based but every candidate is rescored with a count-aware MinMax similarity
before anything is suggested. Measured locally on 2026-12-17 over 120 cases against 3,009 known
molecules: 92% coverage, 66% hit rate in the top three, 47% as the first suggestion, and 64% once
near-identical molecules are thrown out.

Held out for `foreign_enzyme`: molecules whose Rhea reactions do have a human enzyme. The human
enzyme is hidden and the method is scored on whether the EC number it proposes is that enzyme's.
This is a ceiling rather than an expectation: in the held-out cases a human enzyme for the EC
exists by construction, which is exactly what is in doubt for a real unexplained molecule. The
method card says so.

Held out for `rule_step`: simple one-substrate, one-product reactions of the model, one at a time.
The templates are fired on the substrate and scored on whether the real product comes back, in the
top three and as the first suggestion. The test is kinder than production — any molecule in the
model may be the partner, not only those in the same compartment — so the precision figure next to
it is the one to read.

Held out for `unassigned_enzyme`: only reactions whose enzyme catalyzes nothing else. For any other
reaction the enzyme stays assigned while the reaction is hidden, so the method would never offer
it. Those cases are hidden, their enzymes count as unassigned, and the method is scored on whether
the real one comes back. The numbers need a UniProt download, so they appear after a data sync, not
from a sandbox.

### Flux consistency, in more detail

The flux model is the usual one: S·v = 0 with bounds from each reaction's reversibility, the same
problem COBRApy would build from the same data. COBRApy was the obvious tool and is what this
method is modelled on, but the solver that comes with it here (GLPK) needs about 0.4 s per
flux-variability test and took over ten minutes for one consistency scan of the 12,748-reaction
model, so the LPs are handed to HiGHS directly. A cheap structural pass runs first — drop every
metabolite nothing can make or nothing can use, and the reactions that need it, until nothing
changes — which finds most blocked reactions in a fraction of a second; the LP then confirms the
rest and prices every candidate, because structural pruning cannot see a reaction blocked by a
cofactor nobody can regenerate.

Over the whole model on 2026-12-17 (12,748 reactions, 932 stranded metabolites, 580 reactions
blocked by structural pruning alone): 1,505 candidates tested, 984 thrown out by the solver, 396
predictions on 257 gaps. The other 675 gaps got nothing — no candidate that balances, usually
because the metabolite exists nowhere else in the model. Building the predictions takes about
seven minutes and measuring them about four, on top of a data sync.

Two things this method is not. It is not evidence that a transporter exists: a model is not a
cell. And it is not MILP gap filling against a universal reaction database, which is the textbook
version; everything offered here comes from the model's own chemistry, one reaction at a time, so
that the reason fits in a sentence a curator can judge.

### Reaction templates, in more detail

RetroRules (CC BY 4.0) is served as a tar.gz of flat CSVs from the Zenodo record its own
download page points at (`zenodo.org/record/5828017`, the rr02 RP2 explicit-hydrogen set);
the file is read by header rather than by column position, and an unfamiliar header fails loudly
rather than quietly mis-parsing. Only diameters 12 to 16 are used (radius 6 to 8 around the
reaction centre): the small diameters match almost anything. The rr02 RP2 set names hydrogen atoms
in its patterns, so a template that does is fired on the hydrogenated molecule, as RetroPath2 does
with the same rules — without that step not one of the 131,889 templates matches anything, which is
exactly what the first run found. Hydrogen-only fragments among the products are dropped, because
the model balances protons separately. Templates are applied with RDKit, the
products matched to the model's molecules by InChIKey — exact first, then on the skeleton (first
block), which ignores stereochemistry and protonation and is said out loud in the suggestion.

Applying tens of thousands of templates to hundreds of metabolites takes hours, so it does not run
during a sync: the `Rule candidates refresh` workflow enumerates, measures itself against held-out
reactions, and commits `data/rule_candidates/candidates.tsv`, `benchmark.tsv` and `meta.json` to a
branch. `predict` reads the candidates, drops any whose gap has closed, and writes the predictions,
so the sync cost is a file read. The enumeration has a time budget and several caps (hits per
template, candidates per gap, at most two molecules on the other side); `meta.json` records what
was reached and what was cut off, because a gap with no candidate may only mean the run ran out of
time. Templates are tried most specific first, so a run that reaches its limit has spent the time
on the templates worth trusting rather than on whichever the file happens to list early, and
`templates_tried` says how far it got.

The run of 17 December 2026 reached 68,588 of the 131,889 templates in four hours: 24,657 firings,
1,354 candidates, 157 kept across 113 of the 930 dead ends. It is the weakest method here by its
own held-out test — 25 of 60 hidden reactions answered, the real product in the top three for 11 of
those 25, first for 7, and 11 of 45 suggestions right. That is the point of the method rather than a
failure of it: it is the only one that proposes chemistry the model does not already contain, so its
suggestions are for reading, not for trusting, and the page says so.

### Thermodynamic screening

eQuilibrator (MIT) estimates the Gibbs energy of a reaction from its component groups. Two uses:
reactions the model has get an energy on their page, and reactions nobody has recorded — the steps
`missing_step` proposes — get judged. A step that has to climb more than 30 kJ/mol at 1 mM cannot
run in a cell without something paying for it, so it is marked against and scored down; above
40 kJ/mol of uncertainty the screen says nothing rather than guessing. Settings are human
physiology: pH 7.4, ionic strength 0.15 M, pMg 3, 37 °C.

The compound cache behind this is 1.5 GB and lives on Zenodo, so nothing downloads it during a
sync. The `Thermodynamics refresh` workflow computes two files — `data/thermodynamics/compounds.tsv`
(per-metabolite formation energies) and `reactions.tsv` (per-reaction energies) — and commits them
to a branch; `pathways-import thermo load` puts them in `molecule_energy` and `reaction_energy`
(migration 024), and `predict` reads the compound file to screen steps. Run it again after a
Human-GEM upgrade adds metabolites. Metabolites are looked up by MetaNetX id, then ChEBI; KEGG ids
are deliberately not used, licence being the reason.

Per-reaction energies are computed properly by eQuilibrator. A *proposed* step has no reaction to
hand it, so its energy is added up from per-compound formation energies, which is coarser and
pretends the errors are independent. Good enough to tell uphill from downhill, not good enough to
quote.

How it is tested: against Human-GEM's own curated directions, which eQuilibrator never sees — a
reaction the model marks irreversible should come out downhill in the direction the model writes
it (`direction_agreement`), and the ones it flatly contradicts (`direction_conflict`) are worth a
curator's eye whichever side is wrong. For `missing_step` the held-out test is run a second time
with uphill steps thrown out (`hit_rate_with_thermodynamics`), so the screen can be compared with
no screen at all.

Measured on 2026-12-17 against the first real run (2,840 metabolites and 4,110 reactions priced,
1,256 metabolites unresolved for want of a MetaNetX or ChEBI id): **79% of the 1,738 reactions
Human-GEM marks irreversible come out downhill in the direction the model writes them**, 5% (88
reactions) are estimated at more than 30 kJ/mol uphill as written, and 77% of the 455 reactions the
model marks reversible sit within 30 kJ/mol of equilibrium. That is the evidence that these
estimates say something about this model.

**The screen does not help the held-out test, and is not pretended to.** Throwing out uphill steps
in that test removed two of the twenty-eight answers it got right and no wrong ones (26 of 26,
against 28 of 28). So uphill steps are marked and scored down, never dropped. What the screen does
buy is a number in front of the curator: of the 595 `missing_step` predictions in the current
model, 73 are called downhill, 83 uphill, 4 near equilibrium, and the remaining 439 get nothing —
269 because the estimate's own error is larger than 40 kJ/mol, 166 because a metabolite has no
energy at all.

Transport is left out of all of it: the energy of moving a molecule across a membrane is about
gradients and charge, which none of this covers.

### Tissue support (re-ranking)

Candidate enzymes from `reaction_similarity` and `unassigned_enzyme` are re-ordered by whether the
Human Protein Atlas finds the gene switched on (RNA ≥ 1 nTPM) in the tissues where the pathway's
known enzymes are. Agreement adds 0.05 to the score, finding it in none of those tissues takes 0.05
away, and the reason goes into the suggestion either way. Chemistry picks the candidates; this only
reorders them, and the method card says it is a weak signal (RNA across whole tissues, not protein
in a cell). Whether it helps is itself measured: `top_hit_rate_with_tissues` is the first-guess hit
rate after the re-ranking, next to the plain one, over the cases where the data covers both the
candidate and the pathway.

### What was tried and dropped

A looser `missing_step` that paired a stranded metabolite with *any* metabolite in the compartment
answered nearly every dead-end gap (98% coverage) but found the right partner only 7% of the time,
and 10% even with 25 suggestions per gap. Ranking carried almost no signal, so the open-partner
variant was dropped rather than shipped with a bad number. Keep it dropped unless something
narrows the partner set — pathway membership, expression, or a thermodynamic filter.

Signed, count-weighted fingerprints were tried against plain set-difference fingerprints for
`reaction_similarity` and scored identically (65% hit rate either way), so the simpler one stayed.

## Adding a method

1. Write the predictor in `importers/src/pathways_import/predict.py` as a pure function over plain
   data, plus a loader. Add its id to `METHODS`.
2. Write its held-out evaluation in the same module and return `Metric` rows.
3. Describe it for readers in `web/src/lib/predictions.ts` (`METHODS`): what it does, where it goes
   wrong, which sources with which licences. The site and the API both read that entry, so a method
   with no honest description can't ship.
4. Add it to the `predict` step in `.github/workflows/sync-data.yml` if it needs its own download.

Sources must be open and free of a licence that would bind users: Rhea, ChEBI, UniProt, MetaNetX
and the GEMs are CC BY, Reactome and InterPro are CC0. KEGG and MetaCyc/BioCyc are out.

## The forecast game

Players can stake game points on whether curators will accept a prediction. It is a game only, separate from credit, trust and evidence: see `docs/forecasts.md`.
