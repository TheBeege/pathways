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
| `missing_step` | Dead-end metabolite | One metabolite can only be made here, another can only be used up: a step between them is a candidate, if the model already does that chemistry somewhere. | Human-GEM (CC BY 4.0), RDKit |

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

Held out for `unassigned_enzyme`: only reactions whose enzyme catalyzes nothing else. For any other
reaction the enzyme stays assigned while the reaction is hidden, so the method would never offer
it. Those cases are hidden, their enzymes count as unassigned, and the method is scored on whether
the real one comes back. The numbers need a UniProt download, so they appear after a data sync, not
from a sandbox.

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
