# UX review against the use cases (December 2026)

This review walks the app through the use cases in [use-cases.md](use-cases.md), for
the personas in [personas.md](personas.md). It checks whether a person can reach each
use case's success criteria, and where they get stuck.

**What was tested.** A production build of `main` at 59e3d3c, run locally with the
bundled Human-GEM 2.1.1 snapshot. The live site couldn't be reached from the review
environment. As a result, the UniProt function text, Human Protein Atlas expression and
ORCID sign-in seen on the live site weren't checked here. The review queue was empty,
so curation flows were read from the UI and code, not exercised with real submissions.

**Scale.** Works = success criteria met. Partial = possible, but with real friction or
missing pieces. Missing = can't be done.

## Progress since the review

- Recommendation 1 (report a problem anywhere): done. Every reaction, metabolite and gene
  page has "Report a problem". Reports go to a "Problem reports" tab in the review queue.
- Recommendation 2 (completeness): done. Only a missing enzyme or unmapped chemistry
  counts against completeness. "No supporting literature" is now "Needs a citation".
- Recommendation 4 (search): mostly done. Punctuation-insensitive gene symbols, "-ic acid"
  names, case-insensitive and bare ChEBI/HMDB/Rhea/KEGG/MetaNetX/PubChem IDs, exact matches
  ranked first, and compartments shown on same-name reactions. Still open: ChEBI acid and
  anion IDs (16651 vs 422) need ChEBI's ontology imported, and gene aliases need HGNC's.
- Recommendation 3 (evidence detail): partly done. Cited papers show title, authors, year,
  journal, "review", and the species PubMed indexed them under (MeSH), with a one-line summary
  ("3 of 4 papers studied humans"). Evidence type (direct assay vs inferred) is still open.
- Recommendation 6 (overlay): done. You can give a background set (everything the assay could
  detect), hub metabolites such as ATP and water are left out by default, merged inputs are
  named ("HMDB0000190 and L-lactate are the same"), unmatched names get "did you mean" picks,
  and results state the tested set size, the hubs left out and the Human-GEM version.
- Recommendation 5 (paper-first contributions): done. /contribute/paper takes a PMID or DOI,
  reads the title and abstract from Europe PMC, suggests reactions from the genes and
  metabolites it mentions, and files ticked statements ("happens in humans", "gene X is the
  enzyme") for review. Its link can be sent to a co-author. Inviting authors when a paper
  appears is still open.

- Recommendation 8 (versioned downloads): done. Downloads carry the date in their file name
  and an X-Pathways-Data-Version header, SBML notes state the data version, and a new
  release.json lists the version, row counts and SHA-256 checksums with a citation. A monthly
  "Data release" workflow publishes every file as a dated GitHub release (data-YYYY-MM-DD).
  Switching on Zenodo's GitHub integration would give each release a DOI.

- Recommendation 7 (gap quality): done. Curators can mark "not a gap, because…" with a reason.
  Good first gaps now need a few specific human candidate enzymes (or a complete EC number), and
  leave out gaps already fixed in Human-GEM's development version and enzymes humans lost
  (CMAH, urate oxidase). Human-GEM's MACAW dead-end and balance checks show on each reaction, and
  dead ends are grouped into clusters on /gaps/checks.

## Scorecard

| ID | Use case | Priority | Result |
|----|----------|----------|--------|
| UC-01 | Look up a gene, enzyme, metabolite or reaction | Must | Partial |
| UC-02 | Judge how well supported a fact is | Must | Partial |
| UC-03 | Explore what's around a metabolite or reaction | Must | Partial |
| UC-04 | Find dead ends and missing steps | Must | Partial (mostly works) |
| UC-05 | Report an error or propose a correction | Must | **Missing** |
| UC-06 | Add evidence from my own paper | Must | **Missing** |
| UC-07 | Review the curation queue | Must | Partial |
| UC-08 | Resolve a disputed claim | Must | **Missing** |
| UC-09 | Download data and cite a version | Must | Partial (mostly works) |
| UC-10 | Map my omics data onto the network | Should | Partial |
| UC-11 | Find an open gap worth working on | Should | Partial |
| UC-12 | Claim a gap and record progress | Should | Missing |
| UC-13 | Trace a path between two metabolites | Should | Missing |
| UC-14 | See how pathways feed into each other | Should | Works |
| UC-15 | Learn one pathway step by step | Should | Missing |
| UC-16 | Understand a gene variant's role, in plain language | Should | Partial |
| UC-17 | Follow changes to things I care about | Should | Works (digest not checked) |
| UC-18 | Show my contribution record | Should | Partial |
| UC-19 | Sync with upstream and send fixes back | Should | Missing in the UI |
| UC-20 | Use the data from code | Should | Works |
| UC-21 | Make a figure for a paper or talk | Could | Missing |
| UC-22 | Test myself on a pathway | Could | Missing |

None of the nine Must use cases fully works yet. Three of them (UC-05, UC-06 and UC-08)
can't be done at all, and all three are about contributing and curating. Those flows
are what the handoff to researchers and curators depends on.

## Top recommendations, in order

1. **Let anyone report a problem on any reaction, gene or metabolite (UC-05).** Today
   the contribute form only appears on reactions that already have a gap. A modeler who
   finds a wrong gene or compartment on a "complete" reaction has no way to say so.
   Add "Suggest a correction" (structured: gene, compartment, equation, identifier) and
   a low-effort "Flag a problem" on every entity page.
2. **Stop treating "no citation in the model" as "incomplete" (UC-02).** 3,353 of the
   6,799 open gaps are "no supporting literature". So glycolysis, one of the
   best-understood pathways in biology, shows as 56% complete, and aminoacyl-tRNA
   biosynthesis shows as 0%. Researchers (P1, P2) will read that as "this site is
   wrong" and leave. Show missing citations as a separate, softer indicator, and base
   completeness on missing enzymes, dead ends and unmapped chemistry.
3. **Show what the evidence is, not just that it exists (UC-02).** The reaction page
   lists bare PMIDs ("PMID 12042361 · supports the reaction · Human-GEM"). Show title,
   year, species or system, and evidence type (direct assay, inferred, model-only), so
   "is this shown in human?" can be answered without opening four papers.
4. **Make search forgiving (UC-01).**
   - Synonyms fail ("LDH-A", "L-lactic acid").
   - ID search is case-sensitive (`CHEBI:422` works, `chebi:422` doesn't).
   - L-lactate is stored as `CHEBI:422`, so searching another ChEBI ID in common use
     for it (16651) finds nothing. ChEBI gives acid and anion forms separate IDs, so
     search should map between them.
   - "lactate" lists six genes before the L-lactate metabolite.
   - Same-name reactions ("(S)-Lactate:NAD+ oxidoreductase" ×3) don't show their
     compartment in results, so you can't tell them apart.
5. **Give contributors a paper-first path (UC-06).** "Paste a DOI or PMID and confirm
   what it shows" is the flow with the best track record in community curation. Today
   contributions start from a gap, so an author with a new paper has nowhere to begin.
6. **Fix the enrichment defaults in the overlay (UC-10).**
   - Let people provide a background set (the metabolites their assay can measure).
     Without one, five hits give p = 1e-6 against the whole database, which is the
     known pitfall.
   - Offer to exclude hub metabolites such as ATP.
   - Say when two inputs map to the same metabolite. L-lactate and HMDB0000190 were
     merged without saying so.
   - Suggest near matches for unmatched names ("2-hydroxyglutarate" found nothing,
     although "(S)-2-hydroxyglutarate" exists).
   - State the data version with the results.
7. **Let curators mark "not a gap", and tighten "good first gaps" (UC-04, UC-11).**
   - CMP-N-acetylneuraminate monooxygenase is a "good first gap: look it up in UniProt
     for the human gene". But humans lost this enzyme (CMAH is a pseudogene), so a
     newcomer will look for something that doesn't exist.
   - Partial EC numbers (e.g. 5.4.4.-) are also tagged as good first gaps, but a
     UniProt lookup can't resolve them.
   - Curators need a "not a gap, because…" state with a reason.
8. **Version the downloads (UC-09).** Files are regenerated hourly from live data, with
   no version or date in them. The citation names Human-GEM 2.1.1, but a later reader
   can't get the same file. Publish dated releases (e.g. a Zenodo DOI per release) and
   stamp the version into every file.

## Findings by use case

### UC-01 Look up (Partial)
Works: gene symbols (LDHA, MTHFR), UniProt accession (P00338), EC number (1.1.1.27),
Human-GEM reaction IDs (MAR04388), common metabolite names, upper-case ChEBI IDs. Gene
and reaction pages put identifiers and outbound links up front. Gaps are listed under
recommendation 4.

### UC-02 Evidence (Partial)
Every reaction shows its citations and its source (Human-GEM), and accepted
contributions are listed separately. Missing: paper details, evidence type, species,
and any sign of dispute on the page. See recommendations 2 and 3.

### UC-03 Explore around (Partial)
The metabolite page lists what makes and uses it, with compartment and pathway.
Problems:
- For L-lactate, about 40 of 48 "made by" rows are transport reactions, which bury
  the handful of chemical reactions. Group or filter transports separately.
- Reversible reactions appear in both lists with no direction cue.
- "and 8 more" can't be expanded.
- There's no graph view from a metabolite or a reaction, only from a whole pathway.

The pathway map's automatic layout is hard to read for larger pathways. The reaction
table below it is sorted by ID, not in pathway order.

### UC-04 Find gaps (Partial, mostly works)
The four gap types match what modelers look for, and pathway and type filters work.
Missing:
- Mass and charge balance checks.
- A "not a gap" state (recommendation 7).

### UC-05 Report an error (Missing)
See recommendation 1. Flags exist, but only on submissions, not on data.

### UC-06 Add my paper (Missing)
See recommendation 5.

### UC-07 Review queue (Partial)
There is a queue with status tabs, a machine-suggestion filter, weighted votes, curator
override and revert. For a professional curator (P3) it lacks:
- Filters by pathway and gap type.
- Side-by-side evidence and diff.
- Bulk actions and keyboard shortcuts.

The rule that three member votes apply a change may let enthusiastic non-experts
outvote nobody on obscure reactions. Curators should be able to require a curator
decision for some areas.

### UC-08 Disputes (Missing)
There is no place to discuss a claim or record why a decision was made.

### UC-09 Download and cite (Partial, mostly works)
TSV, SBML and JSON exist for every pathway and for everything, with a clear "How to
cite". See recommendation 8 for versioning.

### UC-10 Overlay (Partial)
Good:
- Mixed identifier types work.
- Unmatched items are listed.
- Benjamini–Hochberg correction is applied.
- Data stays in the browser.

See recommendation 6 for the gaps.

### UC-11 / UC-12 Gap hunting (Partial / Missing)
The gap board filters by type and pathway and marks good first gaps (2,813 of them,
which is too many to mean "good first"). Missing:
- Difficulty, or the kind of work a gap needs.
- Whether someone is already working on a gap, or a way to claim one.

### UC-13 Path between metabolites (Missing)
There's no way to pick two metabolites and see the routes between them.

### UC-14 Pathway flow (Works)
The flow map answers "what feeds what" directly.

### UC-15 Learning (Missing)
There's no simplified view and no plain-language step descriptions. Human-GEM's
"Glycolysis / Gluconeogenesis" also contains ethanol, acetate and aldehyde reactions,
which will confuse a student who expects the textbook ten steps.

### UC-16 Plain-language gene view (Partial)
The gene page shows reactions, and on the live site the UniProt function text. Missing:
- A plain-language summary of what the enzyme does.
- A note that Pathways describes biochemistry and doesn't interpret personal variants.
  The site has no such note anywhere.

### UC-17 Follow (Works)
Follow buttons on entities and a notifications page exist. Digest behaviour wasn't
tested.

### UC-18 Contribution record (Partial)
Contributor pages and a leaderboard exist. The leaderboard gives a point per review,
which rewards volume. Curators (P3) asked for credit for accepted, correct work. There's
no ORCID-linked export of a record yet.

### UC-19 Upstream sync (Missing in the UI)
Importers re-sync Human-GEM. Nothing helps a curator send accepted corrections back to
Human-GEM as issues or pull requests.

### UC-20 API (Works)
There's a documented API and an OpenAPI spec. Batch lookups weren't checked.

### UC-21 / UC-22 Figures, quizzes (Missing)
These are "Could" priority.

## Cross-cutting

- **Plain language by default:** no. Reaction titles are systematic enzyme names
  ("(S)-Lactate:NAD+ oxidoreductase") rather than common ones ("lactate
  dehydrogenase"), and IDs appear before explanations.
- **Evidence and version on every fact:** partly. Sources are shown, but versions and
  evidence detail are not.
- **Identifiers just work:** partly (recommendation 4).
- **Fast for experts:** yes for lookup, with clean and stable URLs. No for correction.
- **Small, credited contributions:** only for gaps.
- **Nothing reads as medical advice:** there's no disclaimer, which matters for P5
  and P7.
- **Minor:** the home page says 140 pathways, while the pathways page says "Showing 146
  of 146".
