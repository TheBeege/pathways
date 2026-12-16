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

Held out for `citation_hint`: reactions that do have a recorded paper. The method never sees
`evidence`, and is scored on whether the recorded paper comes back.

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
