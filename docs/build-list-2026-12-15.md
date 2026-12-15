# Build list from the tool walkthrough (2026-12-15)

One brief per feature, written so each can be built in its own thread. The reasons and screenshots are in [tool-walkthrough-2026-12-15.md](tool-walkthrough-2026-12-15.md); personas and use cases are in [personas.md](personas.md) and [use-cases.md](use-cases.md). Beege has limited biochemistry background, so user-facing text should stay plain (grade 6–8, see [ux-review-2026-12-15.md](ux-review-2026-12-15.md)).

## Ground rules for every brief

- **Branch, PR, squash-merge after CI**, as usual. Run Sync data after merging if the brief adds an importer step (Beege allowed this).
- **Migrations**: the latest is `db/migrations/011_gap_quality.sql`. Several briefs add one, so take the next free number when you open your PR and renumber if another thread merged first. Update the PGlite snapshot (`pnpm snapshot:copy`, see `web/data/`) so the site works without a database.
- **Licences**: only open data. UniProt CC BY 4.0, Reactome CC0 (website text CC BY 4.0), WikiPathways CC0, Human Protein Atlas CC BY-SA 3.0, Human-GEM CC BY 4.0, Rhea CC BY 4.0, ChEBI CC BY 4.0. Show the source and licence next to imported text, like the gene page does for UniProt. **Never copy KEGG or BioCyc content.**
- **Cloud sandbox limits**: rest.uniprot.org, reactome.org, proteinatlas.org and pathways.beege.works are blocked from the sandbox. Write importers with fixture tests and let GitHub Actions (Sync data) do the real download, as earlier importers did (`importers/src/*/enrich.py`).
- **Tests**: add Playwright e2e for the new UI (`web/e2e/*.spec.ts`) and keep `a11y.spec.ts` passing. Keep the map keyboard and contrast issues from the 2026-12-15 review in mind.
- **Shared files**: briefs 3, 4, 6 and 11 all change `web/src/components/pathway-map.tsx`. Run them one after another, or have each thread merge main often.

## Suggested order

| Order | Brief | Size | Depends on |
|---|---|---|---|
| 1 | B1 Compartment labels and same reaction elsewhere | S | none |
| 1 | B2 Diseases on gene and reaction pages | S | none |
| 1 | B8 Credit on pathway pages | S | none |
| 2 | B3 Pathway summaries and main-route view | M | none |
| 2 | B5 Overlay results upgrades | M | none |
| 2 | B7 Trust badge and evidence type | M | none |
| 3 | B4 Tissue view on maps | M | best after B3 (same map controls) |
| 3 | B6 Map navigation | M | best after B3 |
| 3 | B10 Enzyme speed, regulation and subunits | M | none |
| 4 | B11 Flux as arrow thickness | S | B5 |
| 4 | B9 Route between two molecules | L | B3 (main-route drawing), hub list from overlay |
| any | B12 Polish bundle | S each | none |

---

## B1. Compartment labels and "same reaction elsewhere" (S)

**Goal.** Make it obvious where in the cell each reaction happens, so rows that look like duplicates (LDHA page: MAR04281 and MAR04388) are clearly different.

**Build.**
- A compartment badge on every reaction row: `web/src/components/reaction-table.tsx` (used on gene, molecule and pathway pages). Reuse the compartment colours from the map legend.
- Reaction page (`web/src/app/reactions/[id]/page.tsx`): a line "Happens in: Cytosol" (or "Moves X from Cytosol to Mitochondria" for transport), and a section "Same reaction elsewhere in the cell" listing reactions with the same participants in other compartments.
- Same-reaction matching: same set of `(molecule_id, stoichiometry)` in `reaction_participant`, ignoring `compartment_id`; fall back to same `rhea_id` + EC. Compute in SQL in `web/src/lib/data.ts` (`getReaction`).

**Data.** Already in `reaction_participant.compartment_id` and `compartment`.

**Done when.** LDHA's gene page shows "Peroxisome" vs "Cytosol" on the two lactate rows; MAR04388's page links MAR04280 and MAR04281; e2e test covers both.

**Reference.** Metabolic Atlas reaction page "Compartment(s)" and "Related reaction(s)": https://metabolicatlas.org/explore/Human-GEM/gem-browser/reaction/MAR04388

## B2. Diseases on gene and reaction pages (S)

**Goal.** Show which diseases a gene is linked to, where people look first (UC-16, P5, P7).

**Build.**
- Gene page (`web/src/app/genes/[id]/page.tsx`): "Linked diseases" section with disease name, OMIM link (`https://omim.org/entry/{mim_id}`), and "From UniProt (CC BY 4.0)".
- Reaction page: "Diseases linked to its enzymes" (union over the reaction's genes, saying which gene).
- Pathway page: count of reactions with a disease-linked enzyme, and a map toggle "Outline disease-linked reactions".
- Optional (ask Beege before importing more): UniProt's one-line disease description. The importer already reads `cc_disease` in `importers/src/*/enrich.py` (`parse_diseases`); extend it to keep the description text in a new `gene_disease.description` column.

**Data.** `gene_disease` (migration 009) is already filled by Sync data but only used in `web/src/lib/landscape.ts`.

**Done when.** LDHA shows "Glycogen storage disease 11"; the reaction page for MAR04388 lists it via LDHA.

**Reference.** UniProt "Disease & Variants": https://www.uniprot.org/uniprotkb/P00338/entry#disease_variants ; VMH disease pages: https://www.vmh.life/#diseases

**Later (separate brief if wanted).** "If this enzyme is broken, these molecules build up / run short", worked out from the reaction's substrates and products. Needs a careful plain-language wording review.

## B3. Pathway summaries and a "main route" view (M)

**Goal.** Every pathway page opens with a short readable paragraph, and the map can show just the backbone (UC-15, P6, P8–P10).

**Build.**
- Summary text: map each Human-GEM pathway (subsystem) to its best Reactome pathway by gene overlap (`xref_pathway` already links genes to Reactome pathways), then import Reactome's "summation" for that pathway. Reactome ContentService: `https://reactome.org/ContentService/data/query/{stId}` (field `summation[].text`). WikiPathways as a fallback (descriptions in their data dumps, https://data.wikipathways.org/). Store in a new `pathway_summary (pathway_id, source_id, source_pathway_id, text, url)` table. Show the source and a "read more at Reactome" link.
- Where there's no match, show "No summary yet. Write one?" linking to a contribution form (curator-reviewed, like other claims).
- Detail level switch on the map: **Main route / All reactions / With cofactors** (cofactors toggle already exists). Main route = reactions flagged in a new `pathway_reaction.main_route boolean`. Seed it from a curator-editable list; for a first pass, pick reactions whose genes are in the matched Reactome pathway. Curators can edit it.

**Done when.** Glycolysis shows a paragraph from Reactome with attribution, and "Main route" draws roughly the ten textbook steps without the ethanol/acetate side reactions.

**References.** Reactome summation (Glycolysis R-HSA-70171): https://reactome.org/content/detail/R-HSA-70171 ; HumanCyc detail levels: https://humancyc.org/HUMAN/NEW-IMAGE?type=PATHWAY&object=PWY66-400 (look only, don't copy text); WikiPathways WP534: https://www.wikipathways.org/pathways/WP534.html

## B4. Tissue view on maps (M)

**Goal.** Pick a tissue and see which reactions that tissue can actually run (UC-10, UC-04, P2, P5, P1).

**Build.**
- "Tissue" picker on the pathway map (and the overview map if cheap). Colour or fade reactions by the highest nTPM among their enzyme genes (respect `gene_rule`: for "and" rules use the minimum, for "or" the maximum). Grey out reactions below a threshold (HPA's own "not detected" cut-off is nTPM < 1).
- Legend: "Faded = barely made in this tissue (HPA RNA, nTPM < 1)".
- Gap board filter "only gaps in reactions active in [tissue]".
- Optional: compare two tissues (colour by which is higher).
- Optional: cell types from HPA single-cell data (`rna_single_cell_type.tsv.zip` from https://www.proteinatlas.org/about/download), new table `gene_cell_expression`.

**Data.** `gene_expression` (migration 007) already holds 51 tissues per gene.

**Done when.** On glycolysis, picking "liver" vs "skeletal muscle" visibly changes the map, and the legend explains it.

**Reference.** Metabolic Atlas map viewer Data Overlay: https://metabolicatlas.org/explore/Human-GEM/map-viewer/glycolysis_gluconeogenesis?dim=2d

## B5. Overlay results upgrades (M)

**Goal.** Make pasted-data results as readable as Reactome's (UC-10, P2, P5).

**Build** (in `web/src/components/overlay-tool.tsx`, `web/src/lib/overlay.ts`, `web/src/lib/overlay-store.ts`):
- **Results by area**: group the ranked pathways by the existing process groups (`web/src/lib/grouping.ts`), each group showing hits/total and its best q-value, expandable.
- **Colour legend on maps** whenever an overlay is active: the diverging scale with min/max values, and what grey means.
- **Compare two lists**: second textarea; colour "only in list 1", "only in list 2", "in both" (iPath3 ID overlap).
- **Several samples**: accept extra value columns; a ◀ ▶ stepper on maps switches columns.
- **Share link (opt-in)**: a "Create a share link" button that stores the list server-side with a random token and an expiry; keep the "stays in your browser" default and say clearly when sharing stores it.
- **Download results** as TSV.
- The not-found list and did-you-mean suggestions already exist; keep them.

**Done when.** e2e covers two-list compare and the stepper; legend visible on maps with an overlay.

**References.** Reactome analysis (paste a list): https://reactome.org/PathwayBrowser/#TOOL=AT ; iPath3 helper tools (ID overlap, numeric data): https://pathways.embl.de/tools.cgi ; Escher data menu: https://escher.github.io/

## B6. Map navigation (M)

**Goal.** Make maps easier to move around (UC-03, UC-14, P2, P6).

**Build** (`web/src/components/pathway-map.tsx`):
- **Search inside the map**: box over the map, highlights matches, "1 of 17" with ◀ ▶, keyboard accessible.
- **Exits to neighbouring pathways**: for molecules shared with other pathways, a small "→ Pentose phosphate pathway" label/node that links there. Limit to the top 1–3 neighbours by shared reactions; skip hub molecules (`isCurrency` in `web/src/lib/domain.ts`).
- **Say what isn't drawn**: if the map ever hides reactions (e.g. main route from B3), show "N reactions not drawn, see the list".
- Also fixes from the 2026-12-15 review if not yet done: keyboard use of the map, contrast of dots/arrows, scroll trapping.

**Done when.** Searching "LDH" on glycolysis steps through matches; clicking an exit opens the neighbour pathway.

**References.** Metabolic Atlas in-map search and "not shown on the map" notice (link in B4); WikiPathways edge links (WP534 above).

## B7. Trust badge and evidence type (M)

**Goal.** A one-glance answer to "how sure are we?" on reactions and pathways (UC-02, P1, P3, P8).

**Build.**
- Add an evidence type to evidence/claims: *measured in humans*, *measured in another species*, *inferred (similarity/model only)*, *review article*. Use ECO codes where possible (https://www.evidenceontology.org/). Populate from what we know: MeSH species tags and review flags (migration 010), origin (`human-gem`, `database`, `literature`, `human`).
- Badge on reaction pages and rows: e.g. **Strong** (≥1 human study), **Moderate** (other species only), **Inferred** (model only). One sentence under it saying what it counts. Pathway-level badge: share of reactions in each band, with denominators (Funding view rule 7).
- This is the open "evidence type" item from the first UX review.

**Done when.** MAR04388 shows "Strong: 2 human studies"; reactions with no paper show "Inferred from the model".

**References.** UniProt annotation score and evidence labels: https://www.uniprot.org/help/annotation_score , https://www.uniprot.org/help/evidences ; Reactome review status: https://reactome.org/content/detail/R-HSA-70171

## B8. Credit on pathway pages (S)

**Goal.** Show who improved a pathway and who used it, to motivate curators (UC-18, P3, P4).

**Build.**
- Pathway page: "People who improved this pathway" (accepted contributions on its reactions, linking `/contributors/[id]`, with ORCID iD where known), and "Last changed" date.
- Later: "Cited in" via Europe PMC full-text search for the site URL or data DOI (`EUROPEPMC_SEARCH` is already in the importer).

**Done when.** A pathway with an accepted contribution lists that contributor.

**Reference.** WikiPathways authors and "Cited In" (WP534 above).

## B9. Route between two molecules (L)

**Goal.** "How does the body get from A to B?" (UC-13, P5, P6, P2).

**Build.**
- `/route?from=&to=` page with two molecule pickers (reuse search).
- Shortest paths on the reaction graph (molecule → reaction → molecule), skipping hub molecules (`isCurrency`, plus the overlay hub list), respecting reaction direction (`reaction.reversible`), allowing transport between compartments. Return the top 3 routes by length, then by evidence strength (B7 if available).
- Draw each route with the main-route style from B3; list steps with enzymes in plain words.
- Server-side, with a step limit (e.g. 8) to keep it fast on Neon.

**Done when.** glucose → lactate returns the glycolysis route plus LDH as its top answer.

**Reference.** BioCyc "Metabolic Route Search" (description only; it's subscription-based): https://biocyc.org/

## B10. Enzyme speed, regulation and subunits (M)

**Goal.** Numbers modelers need and "what switches it on or off" for lab scientists (P1, P2).

**Build.**
- Extend the UniProt import (`importers/src/*/enrich.py`, `UNIPROT_URL` fields) with `cc_biophysicochemical_properties` (Km, Vmax, pH, temperature), `cc_activity_regulation` and `cc_subunit`. New table `gene_kinetics` and columns `gene.activity_regulation`, `gene.subunit`.
- Reaction page: "How fast and what controls it" with Km per substrate, regulation text, and subunit text, each credited "From UniProt (CC BY 4.0)" with the PubMed IDs UniProt gives.
- Plain-language helper: one sentence explaining Km ("lower Km = the enzyme grabs this molecule more readily").

**Done when.** MAR04388 shows Km for pyruvate 53.91 µM from LDHA, the FLCN inhibition note, and "homotetramer".

**References.** UniProt LDHA function section: https://www.uniprot.org/uniprotkb/P00338/entry#function ; UniProt REST field list: https://rest.uniprot.org/configure/uniprotkb/result-fields ; BRENDA and SABIO-RK for later (check licences first: BRENDA is CC BY 4.0, SABIO-RK has its own terms).

## B11. Flux as arrow thickness (S, after B5)

**Goal.** Let modelers paste reaction values (flux) and see them as line width (P1).

**Build.** Accept reaction IDs (MAR, BiGG, Rhea, MetaNetX) in the overlay; draw edge width by |value| and arrow direction by sign; legend for width.

**Reference.** Escher "Load reaction data": https://escher.github.io/ ; iPath3 numeric data width option: https://pathways.embl.de/tools.cgi

## B12. Polish bundle (S each)

- **Gene search shows its reactions**: a search for "LDHA" also lists the reactions it catalyses (`search` in `web/src/lib/data.ts`).
- **Group long molecule lists**: pyruvate has 67 "Made by" rows; group by pathway or compartment, collapsed (`web/src/app/molecules/[id]/page.tsx`).
- **Guided tour**: a 5-step dismissible tour of the map and gap board for first-time visitors (P6).
- **Abbreviation pass**: show full names for abbreviations like "AKG" (2-oxoglutarate) in equations; keep the abbreviation as a tooltip.
- **Text size control** (low priority): A / A / A in the header.

## Not building

Gut microbes, diet design, whole-body organ models (VMH); 3D maps (Metabolic Atlas); other species (KEGG/iPath3/BioCyc). Reasons in the walkthrough doc.
