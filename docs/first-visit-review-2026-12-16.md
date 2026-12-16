# First-visit walkthrough (16 December 2026)

Before the first researcher testers arrive (18 December), the first few screens were walked
as a newcomer would meet them, using the personas in [personas.md](personas.md): Daniel
(P2, wet-lab researcher, starts from LDHA), Tomás (P4, PhD student looking for a gap) and
Jess (P6, student, starts from the map). The earlier reviews
([ux-review-2026-12.md](ux-review-2026-12.md), [ux-review-2026-12-15.md](ux-review-2026-12-15.md))
covered whether tasks work and how accessible they are; this pass only asks "what would
puzzle someone in their first five minutes?"

Checked on a local production build of `main` at 206b110 with the bundled snapshot, and on
the live site (pathways.beege.works) for data that only exists there.

## Found and fixed here

| # | What a newcomer sees | Why it puzzles | Fix |
|---|----------------------|----------------|-----|
| 1 | Every featured pathway on the live site says "No summary yet. Write one?" | The first pathway a visitor opens looks unfinished. Cause: Reactome's ContentService returned HTTP 503/521 for over an hour during the 15 Dec sync, so only 5 of 101 matched pathways got a summary, and the old ones were deleted. | The importer now keeps a pathway's stored summary when Reactome doesn't answer, and stops asking after 3 pathways fail in a row (the sync had spent an hour retrying). Summaries come back on the next Sync data run. |
| 2 | Home says **5,667** open gaps; the gap board, one click later, says **5,004**. The per-type cards disagree too. | Numbers that don't match make researchers distrust all the numbers. The home page counted model artifacts and gaps already fixed upstream. | Home uses the gap board's own counts. |
| 3 | Glycolysis: "95% complete" beside "28 open gaps". | Reads as a contradiction. 17 of the 28 only lack a citation, which by design doesn't count against completeness. | The open-gaps figure now says "17 only need a citation" underneath. |
| 4 | The glycolysis map opens on glucose-6-phosphate, with glucose and pyruvate both off screen. | The route has no start or end; labels were about 7px. | A route too long to fit at a readable zoom is shown from its top, at a slightly larger zoom. |
| 5 | LDHA's gene page lists hydroxypyruvate reductase first; PKM's lists the GTP and CTP side variants first; HK1 lists fructose first. | Daniel came for pyruvate to lactate. Reactions were sorted by Human-GEM id. | Reactions are sorted so the ones on well-connected metabolites come first (cofactors left out), then by the usual cofactor. HK1 now opens on glucose + ATP, PKM on ATP. |
| 6 | After searching, the results page's search box is empty. | You can't refine a query without retyping it. | The box keeps the query. |
| 7 | The header search box reads "Search molecules, g" on a laptop. | Cut-off placeholder. | Now "Search, e.g. LDHA". |
| 8 | The whole-metabolism map is unlabeled dots; group names are about 7px. | Nothing tells a newcomer how to find out what a dot is. | Group names are sized to read at about 13px, and the intro says to point at a circle to see its name. |
| 9 | "Fatty acid metabolism" would show Reactome's *Sphingolipid catabolism* summary; "Vitamin E metabolism" was matched to *Complex I biogenesis*, several pathways to *Glucuronidation*. | Matching by shared enzyme genes alone picks the wrong Reactome pathway for about half of the 101 matches. A wrong summary is worse than none. | Every match was reviewed by hand (`importers/src/pathways_import/reactome_matches.py`): 48 confirmed, 6 pointed at a better Reactome pathway, 47 rejected. Only reviewed matches show a summary; rejected ones also lose their Reactome-seeded main route. |

## Seen but not changed

- **Nine header links.** Map, Pathways, Gaps, Overlay, Routes, Funding view, Review,
  Leaderboard, About. Review and Leaderboard mean little before signing in. Left as is to
  hear what testers say.
- **The gap board's intro paragraph** packs Human-GEM QC, the develop branch, UniProt and
  HGNC into one block. Fine for P1/P3, heavy for P4/P6.
