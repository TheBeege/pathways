# Hands-on walkthrough of similar tools (2026-12-15)

**What this is.** I used ten tools that overlap with Pathways, doing the same few tasks in each, and then did the same tasks on [pathways.beege.works](https://pathways.beege.works). This document lists what they offer that Pathways doesn't, ranked by how much it would help the people in [personas.md](personas.md) and the jobs in [use-cases.md](use-cases.md). Nothing here has been built yet. Each item says how big the job is, so you can pick.

**The test tasks.** The same small example throughout, so the tools can be compared like for like:

1. Look up the enzyme **LDHA** (lactate dehydrogenase A, the enzyme muscle uses to turn pyruvate into lactate during hard exercise).
2. Open its main reaction, **pyruvate + NADH ⇌ lactate + NAD+**.
3. Open the **glycolysis** pathway it belongs to (how cells break sugar down for energy).
4. Look at the molecule **pyruvate**, the hub where glycolysis ends.
5. Paste a small list of genes (a made-up "this tumour sample uses more sugar" result) and see what the tool tells me.

**Tools used:** UniProt, iPath3, Metabolic Atlas (Human-GEM's own site), Reactome (pathway browser and analysis), KEGG (looked at only; its data is licensed and must not be copied), HumanCyc/BioCyc, WikiPathways, Escher and VMH (Virtual Metabolic Human). Rhea put up a "verify you are human" check that I'm not allowed to get past, so it's covered from earlier notes only. Things I didn't try myself are marked *(not tried)*.

**Already covered elsewhere and not repeated here:** gap-quality checks against Human2/MACAW, candidate enzymes, map layout and PNG download, overlay background set, paper-first contributions, versioned downloads, the flat filtered pathway list. The earlier finding that others are ahead on map polish, overlay statistics, enzyme prediction and curation quality still stands; this document goes past it.

---

## Summary: what to build next

| # | What's missing | Who it helps | Learned from | Size |
|---|---|---|---|---|
| 1 | Say *where in the cell* on every reaction list, and link the same reaction in other places | everyone (UC-01, UC-03) | Metabolic Atlas | Small |
| 2 | Show diseases on gene and reaction pages, using data we already import | P5, P7, P2 (UC-16) | UniProt, VMH, Reactome | Small |
| 3 | A plain-language summary at the top of each pathway, and a "main route only" view | P6, P8–P10, P2 (UC-15) | Reactome, HumanCyc, WikiPathways | Medium |
| 4 | Tissue view on maps: grey out what a chosen tissue doesn't make | P2, P5, P1 (UC-10, UC-04) | Metabolic Atlas, VMH | Medium |
| 5 | Better overlay results: scores by area of metabolism, colour legend on maps, compare two lists, several samples, share link | P2, P5 (UC-10) | Reactome, iPath3, Escher | Medium |
| 6 | Map navigation: search inside the map, arrows out to neighbouring pathways, say what isn't drawn | P2, P6 (UC-03, UC-14) | Metabolic Atlas, KEGG, WikiPathways | Medium |
| 7 | A trust score you can read at a glance, and "how we know" for each statement | P1, P3, P8 (UC-02) | UniProt, Reactome, HumanCyc | Medium |
| 8 | Credit on pathway pages: who curated it, which papers used it | P3, P4 (UC-18) | WikiPathways, HumanCyc | Small |
| 9 | Find a route from one molecule to another | P5, P6, P2 (UC-13) | HumanCyc *(not tried)* | Large |
| 10 | Enzyme speed and regulation on reaction pages | P1, P2 | UniProt | Medium |
| 11 | Draw flux (how much flows) as arrow thickness | P1 | Escher, iPath3 | Small after #5 |

Smaller polish items and things to deliberately skip are at the end.

---

## What Pathways already does as well or better

Worth knowing before the gaps, so these don't get redone:

- **Report a problem and Follow on every page.** UniProt ("Entry feedback", "Add a publication") and Metabolic Atlas ("Report an issue") have the same idea. Ours is just as visible.
- **Honest completeness.** "Needs a citation ... doesn't count against completeness" is clearer than anything I saw elsewhere. No other tool shows gaps as a first-class thing at all; they show what's known.
- **Species tags on papers** ("2 of 4 papers studied humans") is a nice touch none of the others have.
- **Tissue bars on gene pages** read faster than UniProt's one-line "Predominantly expressed in skeletal muscle and liver".
- **One search box for everything**, like VMH and UniProt, and much simpler than iPath3 or BioCyc.

---

## 1. Say where in the cell, and link the same reaction elsewhere (Small)

**What I saw.** On the LDHA gene page, two rows look identical: *(S)-Lactate:NAD+ oxidoreductase, pyruvate + H+ + NADH ⇌ L-lactate + NAD+* (MAR04281 and MAR04388). They're not duplicates. One happens in the cytosol (the cell's main fluid) and one inside peroxisomes (small compartments that break down certain fats and toxins). Nothing on the page says so. The reaction page doesn't say "Cytosol" in words either; you have to know the subscript convention.

Metabolic Atlas puts **Compartment: Cytosol** in the reaction's fact table, and lists **Related reactions**: the same chemistry in the mitochondria and in peroxisomes, one click away.

![Metabolic Atlas map with the LDH reaction selected, search stepping "1 of 17", and the "9 reactions are not shown on the map" notice](tool-walkthrough-2026-12-15/metabolic-atlas-map-search.jpg)

*Metabolic Atlas (Human-GEM, CC BY 4.0). Note the in-map search on top and the left-panel notice that some reactions aren't drawn.*

**Offer.** Add a compartment badge to every reaction row (gene, molecule and pathway pages), say "Happens in: cytosol" on the reaction page, and add "Same reaction elsewhere in the cell" with links. Human-GEM already has the data.

**Why it matters.** Without it a modeler (P1) can't tell real duplicates from compartment copies, and a curator (P3) may "fix" something that isn't broken.

## 2. Show diseases on gene and reaction pages (Small)

**What I saw.** UniProt's LDHA page has a "Disease & Variants" section: *Glycogen storage disease 11*, a one-line plain description ("exertional myoglobinuria, pain, cramps and easy fatigue"), and links to OMIM and Orphanet. VMH is built around this: inborn errors of metabolism, the molecules that pile up or run short in each, and a decision-support tool for clinicians. Reactome has a whole "Disease" branch where broken versions of reactions are drawn on the map.

Pathways already imports gene–disease links for the Funding view, but the LDHA gene page doesn't show any disease.

![Pathways gene page for LDHA: identifiers, function and tissue bars, no disease section](tool-walkthrough-2026-12-15/pathways-gene-ldha.jpg)

**Offer.** A "Linked diseases" section on gene pages (from the data we have), the same on the reactions those genes run, and a "diseases" filter on maps that outlines affected reactions. Later, for UC-16: "If this enzyme is broken, *pyruvate* builds up and *lactate* runs short", which can be worked out from the reaction itself.

**Why it matters.** It's the first thing a biochemical geneticist (P5) or biohacker (P7) looks for, and it also tells a gap hunter (P4) which gaps touch real patients.

## 3. Plain-language summaries and a "main route only" view (Medium)

**What I saw.** Every pathway site except ours opens with a paragraph a student can read:

- Reactome: a "Summation" box ("The reactions of glycolysis convert glucose 6-phosphate to pyruvate..."), plus a 5/5 review badge.
- HumanCyc: "General Background" and "About this Pathway", with citations inline, and a **Detail Level** menu: *Minimal / Main compounds only / All compounds, enzymes / Structures*. One drawing serves both a first-year student and an expert.
- WikiPathways: a short description plus a legend link.

Pathways' glycolysis page opens straight into counts and a 43-reaction map. Human-GEM's "Glycolysis / Gluconeogenesis" group also contains ethanol and acetate reactions, so the textbook ten steps are hard to find in the drawing.

![Pathways glycolysis map: accurate but every side reaction is drawn, and there's no summary text](tool-walkthrough-2026-12-15/pathways-map-glycolysis.jpg)

**Offer.**
- A summary paragraph on each pathway page, taken from Reactome or WikiPathways where the pathway maps to one (both have open licences; check the exact terms when importing), with the source named. Where none exists, mark it as a contribution opportunity.
- A **detail level** switch on the map: *Main route* (just the backbone, e.g. glucose → pyruvate), *All reactions* (today's view), *With cofactors*. The main route could start as a curator-picked list of reactions per pathway.

**Why it matters.** It's the biggest single step towards UC-15 (learn a pathway) and makes the Funding view's areas understandable to P8–P10.

## 4. Tissue view on maps (Medium)

**What I saw.** In Metabolic Atlas's map viewer, the **Data Overlay** panel lets you pick one of 43 tissues or cell types from the Human Protein Atlas and colours every enzyme by how much that tissue makes it. You can also load your own file. VMH goes further with organ-by-organ whole-body models (too heavy for us; see "Skip").

![Metabolic Atlas Data Overlay panel: pick a tissue from Human Protein Atlas and the map's enzymes are coloured by expression](tool-walkthrough-2026-12-15/metabolic-atlas-tissue-overlay.jpg)

Pathways already has HPA tissue numbers (they're on gene pages) but they never reach the maps.

**Offer.** A "Tissue" picker on pathway maps. Reactions whose enzymes are barely made in that tissue fade to grey. Gap lists could filter by tissue too ("dead ends in liver"), which also cuts false alarms: a dead end may simply be a pathway that only runs in another organ.

**Why it matters.** "Does this happen in my cell type?" is the first question a wet-lab researcher (P2) asks, and it makes gap lists more trustworthy for P1 and P4.

## 5. Better overlay results (Medium)

**What I saw.** I sent the same 13-gene list to Reactome. Things it does that ours doesn't:

- **Results inside the pathway tree.** Every branch of the hierarchy shows "(6/111) FDR 3.5E-7" next to its name, so you see *where* in metabolism your hits cluster, not just a ranked list.
- **A colour scale with a legend** and the value of whatever you hover.
- **Multiple samples**: a ◀ ▶ player steps through columns (time points, patients).
- **"Not found" tab**: which of your IDs it couldn't match.
- **A share link** (a token in the URL) and downloadable results.

![Reactome analysis: hit counts and FDR in the left tree, results table below, expression colour scale on the diagram](tool-walkthrough-2026-12-15/reactome-analysis-in-tree.jpg)

*Reactome (CC BY 4.0).*

iPath3 adds two simple ideas: **compare two lists** (colour "only in list 1", "only in list 2" and "in both" differently), and map a number to **line width** as well as colour.

Pathways already lists IDs it couldn't match, with did-you-mean suggestions. **Offer.** Add a colour legend on maps, hit counts in the pathway list grouped by area, compare-two-lists, and a multi-column stepper. A share link would need the list stored on the server, which goes against today's "your list stays in this browser" promise, so make it opt-in.

## 6. Map navigation (Medium)

**What I saw.**

- **Search inside the map.** Metabolic Atlas has a search box over the map with "1 of 17" and ◀ ▶ to jump between matches.
- **Exits to neighbouring pathways.** KEGG, WikiPathways and HumanCyc draw a labelled box at the edge ("Pentose phosphate pathway", "Glycogen metabolism") that takes you there. The Pathways map shows the shared molecule but not where it leads.
- **Say what isn't drawn.** Metabolic Atlas says "9 of the reactions in the subsystem are not shown on the map", with a link to the list. Useful honesty that fits Pathways' style.
- **Hand-drawn feel.** WikiPathways and Escher maps are drawn by people, with the main route as a straight spine and side branches off it. Our ELK layout is much better than before, but a curator-saved layout per pathway (already supported) plus the "main route" from #3 would get most of the way there.

![WikiPathways glycolysis: hand-drawn main spine, side pathways as green links at the edges, mitochondrion drawn as a box](tool-walkthrough-2026-12-15/wikipathways-hand-drawn.jpg)

*WikiPathways WP534 (CC0).*

**Offer.** In-map search with stepping, "continues in: Pentose phosphate pathway →" boxes on molecules shared with other pathways, and a "not drawn" note if we ever hide anything.

## 7. Trust you can read at a glance (Medium)

**What I saw.**

- UniProt shows an **annotation score (5/5)** at the top, and every single statement carries its support: "2 Publications", "By similarity" (inferred from a related protein, not measured), "Combined sources". It even says which *direction* of a reaction has evidence ("proceeds in the forward (1 publication) and backward (2 publications) directions").
- Reactome shows **Review status 5/5** on each pathway.
- HumanCyc gives each pathway an evidence line like "Traceable author statement to experimental support".

![UniProt entry header: status, protein existence, annotation score 5/5, and Add a publication / Entry feedback right under the title](tool-walkthrough-2026-12-15/uniprot-entry-header.jpg)

*UniProt (CC BY 4.0).*

Pathways shows a per-reaction status ("Complete", "No citation") and good evidence detail further down, but no single badge and no "measured vs inferred" label.

**Offer.** A small trust badge per reaction and pathway (e.g. "Strong: 3 human studies", "Inferred: from model only"), with one line explaining what it counts. This is the "evidence type" item already on the open list, given a visible home. It also helps the Funding view's "honest numbers" rule.

## 8. Credit on pathway pages (Small)

**What I saw.** WikiPathways lists every **author** of a pathway by name, a **"Cited in"** list of papers that used the pathway, the **communities** that look after it, and a "Discuss" link. HumanCyc shows "Created 15-Nov-2012 by ...".

Pathways has contributor profiles and a leaderboard, but a pathway page doesn't say who has worked on it.

**Offer.** A "People who improved this pathway" strip (from accepted contributions) and, later, "Cited in" (Europe PMC search for papers that mention the site or the data DOI). This is cheap and directly supports UC-18 and the curator handoff: curators want visible credit.

## 9. Find a route between two molecules (Large)

HumanCyc has a "metabolic route search" between two compounds *(not tried; it's a paid feature on BioCyc now)*. UC-13 is still missing in Pathways. It's large because hub molecules (water, ATP, NAD+) must be skipped or every route is two steps long, and we already have a hub list from the overlay work. Worth doing after #3, since showing a route well needs the "main route" style of drawing.

## 10. Enzyme speed and regulation (Medium)

UniProt's LDHA entry has **kinetics** (how strongly the enzyme grabs pyruvate, Km 54 µM, and its top speed), the **best pH**, and **activity regulation** ("inhibited when bound to folliculin FLCN"). It links BRENDA and SABIO-RK for more. Modelers (P1) need these numbers and lab scientists (P2) want "what switches this on and off". UniProt's text is CC BY 4.0, so a "How fast and what controls it" section on reaction pages, quoted with credit, is feasible. Also add the UniProt **subunit** note: LDH is made of four parts mixed from LDHA and LDHB, which explains why so many genes are listed per reaction.

## 11. Flux as arrow thickness (Small, after #5)

Escher's Data menu takes "reaction data" and draws it as arrow width and colour, which is how modelers look at flux results (how much material flows through each step). iPath3 does the same with width. Once the overlay accepts reaction IDs, drawing values as edge width is a small change.

---

## Smaller polish

- **Search for a gene should also show its reactions.** "LDHA" returns only genes in Pathways. UniProt and Metabolic Atlas also surface the reactions, so one search answers "what does LDHA do".
- **Molecule pages are long flat lists.** Pyruvate has 67 "Made by" rows. Group them by pathway or compartment (collapsed), or show a small neighbourhood picture first.
- **Guided tour.** Reactome has a "Tour" button on the browser; a 5-step tour of the map and gap board would help students (P6).
- **Text size control.** VMH has A / A / A buttons in the header. Browsers can zoom anyway, so this is low priority, but it's a visible accessibility signal.
- **Mixed naming.** The LDHA page shows "AKG" in one equation and full names elsewhere; a display-name pass on abbreviations would help non-experts.

## Deliberately skip

- **Gut microbes, diet design and whole-body organ models** (VMH): a different product.
- **3D maps** (Metabolic Atlas): impressive, but no task in the use cases needs them.
- **Other species** (KEGG, iPath3, BioCyc species comparison): Pathways is human-only by design; cross-species evidence already feeds the enzyme hints.
- **Copying KEGG or BioCyc content**: both are licence-restricted. Only interaction ideas are taken from them here.

## Method notes

- Walked on 2026-12-15 in the Claude desktop app's built-in browser, window about 800×600, so some screenshots are cropped. The overlay test used a 13-gene list (LDHA, HK2, PFKP, PKM, SLC2A1, ENO1, GAPDH, PDK1, CPT1A, ACACA, FASN, IDH1, CS with made-up fold changes); Reactome found all 13 and ranked glycolysis-related pathways top, as expected.
- Rhea (rhea-db.org) was behind a bot check and was skipped. BioCyc showed its pages, but much of it now needs a subscription.
- Third-party screenshots are of open-licence sites (UniProt, Reactome, Metabolic Atlas, WikiPathways), credited under each, and used only to illustrate the comparison.
