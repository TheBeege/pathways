# Use cases

The tasks people in [personas.md](personas.md) will come to Pathways to do. Like the
personas, these were written **without reference to the current app**. Each one says
what the person is trying to achieve and what "done" looks like, not which screen they
use, so they can be used to test any design.

**How to use this list for a UX review.** For each use case, start from the stated
entry point, try to reach the success criteria, and record: number of steps, places
you had to guess, dead ends, and anything you needed that wasn't there. The
"must-have" use cases are the bar for calling the UX good.

**Priority key.** Must = core to the primary personas or to the handoff to curators.
Should = important for secondary personas or for growth. Could = nice to have.

## Summary

| ID | Use case | Personas | Priority |
|----|----------|----------|----------|
| [UC-01](#uc-01) | Look up a gene, enzyme, metabolite or reaction | all | Must |
| [UC-02](#uc-02) | Judge how well supported a fact is | P1 P2 P3 P5 P7 | Must |
| [UC-03](#uc-03) | Explore what's around a metabolite or reaction | P1 P2 P5 P6 | Must |
| [UC-04](#uc-04) | Find dead ends and missing steps in an area | P1 P4 | Must |
| [UC-05](#uc-05) | Report an error or propose a correction | P1 P2 P3 P7 | Must |
| [UC-06](#uc-06) | Add evidence from my own paper | P2 P4 | Must |
| [UC-07](#uc-07) | Review the curation queue | P3 | Must |
| [UC-08](#uc-08) | Resolve a disputed claim | P3 | Must |
| [UC-09](#uc-09) | Download data and cite a version | P1 P2 P3 | Must |
| [UC-10](#uc-10) | Map my omics data onto the network | P2 P5 | Should |
| [UC-11](#uc-11) | Find an open gap worth working on | P4 P7 | Should |
| [UC-12](#uc-12) | Claim a gap and record progress | P4 | Should |
| [UC-13](#uc-13) | Trace a path between two metabolites | P5 P6 P2 | Should |
| [UC-14](#uc-14) | See how pathways feed into each other | P6 P2 | Should |
| [UC-15](#uc-15) | Learn one pathway step by step | P6 | Should |
| [UC-16](#uc-16) | Understand a gene variant's role, in plain language | P7 P6 | Should |
| [UC-17](#uc-17) | Follow changes to things I care about | P1 P2 P3 | Should |
| [UC-18](#uc-18) | Show my contribution record | P3 P4 P2 | Should |
| [UC-19](#uc-19) | Sync with upstream and send fixes back | P3 | Should |
| [UC-20](#uc-20) | Use the data from code | P1 | Should |
| [UC-21](#uc-21) | Make a figure for a paper or talk | P2 P6 | Could |
| [UC-22](#uc-22) | Test myself on a pathway | P6 | Could |

---

## Research and lookup

<a id="uc-01"></a>
### UC-01 — Look up a gene, enzyme, metabolite or reaction (Must)

- **Who.** Everyone. The most frequent task.
- **Trigger.** A name came up in an experiment, a paper, a lecture or a gene report.
- **Entry point.** A search box, or a link from another site (Google, UniProt, a paper).
- **They type** any of: a gene symbol (LDHA), protein name (lactate dehydrogenase A),
  synonym (LDH-A), metabolite common name (lactate, L-lactic acid), EC number
  (1.1.1.27), or an ID (UniProt P00338, ChEBI:16651, HGNC, Rhea, Human-GEM MAR/MAM IDs).
- **Success.**
  - The right thing is the top result for all of the above, including synonyms and
    stereoisomer naming (L-lactate vs lactate).
  - Its page answers within one screen: what it is, which reactions it is in, which
    compartments, which pathways, and the strength of evidence.
  - Links out to the source databases are there.
- **Watch for.** Ambiguous names (e.g. "pyruvate" as metabolite vs "pyruvate kinase"),
  isoforms (PKM vs PKLR), and metabolites that exist in several compartments.

<a id="uc-02"></a>
### UC-02 — Judge how well supported a fact is (Must)

- **Who.** P2 asks "is this really shown in human?"; P1 needs it before trusting a
  reaction; P3 needs it to decide; P5 and P7 need it in plain words.
- **Trigger.** Looking at any reaction, enzyme assignment or pathway membership.
- **Success.**
  - Without extra clicks, they can tell: is this experimentally shown in humans,
    inferred from another species, predicted, or only in a model?
  - They can see the papers or database records behind it, and open them.
  - They can see whether anyone disputes it and why.
  - The score or label is explained in words, not only a number.
- **Watch for.** Showing vote counts as if they were evidence. Hiding the fact that
  most of a model's reactions came from older models rather than direct papers.

<a id="uc-03"></a>
### UC-03 — Explore what's around a metabolite or reaction (Must)

- **Who.** P2 (neighbourhood of his gene), P1 (debugging), P5, P6.
- **Trigger.** "What makes this, and what uses it?"
- **Success.**
  - From a metabolite: all producing and consuming reactions, grouped sensibly,
    with compartment shown.
  - Expand one step at a time in a graph without losing their place.
  - Hide cofactors and currency metabolites (ATP, NADH, H2O, H+) by default, with a
    toggle, so hubs don't swallow the view.
  - Move between the graph and a list view of the same set.
- **Watch for.** Full networks that are unreadable; maps that silently merge
  compartments.

<a id="uc-13"></a>
### UC-13 — Trace a path between two metabolites (Should)

- **Who.** P5 ("what sits between the high one and the low one?"), P6 ("how does
  glucose become fat?"), P2.
- **Success.** Pick two metabolites, get the shortest sensible routes (ignoring
  cofactors), with enzymes and genes on each step, and compartment changes marked.

<a id="uc-14"></a>
### UC-14 — See how pathways feed into each other (Should)

- **Who.** P6, P2, also new visitors getting oriented.
- **Success.** An overview of human metabolism where each pathway is one node and
  arrows show shared metabolites. They can click into any pathway and back out without
  losing context.

<a id="uc-10"></a>
### UC-10 — Map my omics data onto the network (Should)

- **Who.** P2 with metabolomics or RNA-seq results, P5 with a patient metabolite panel.
- **Trigger.** Finished a differential analysis; has a table of IDs and fold changes.
- **Success.**
  - Paste or upload a table with mixed ID types; see how many matched and which didn't,
    and fix unmatched ones.
  - See matched items coloured by value on pathways and in a list.
  - Any enrichment result states the database version, the background set used (and
    asks for theirs), and multiple-testing correction.
  - Export the result with those settings recorded.
- **Watch for.** Overconfident enrichment results; hub metabolites dominating.

## Gaps and contributions

<a id="uc-04"></a>
### UC-04 — Find dead ends and missing steps in an area (Must)

- **Who.** P1 debugging a model; P4 hunting for problems.
- **Success.**
  - For a pathway, compartment or metabolite, list: reactions with no known enzyme or
    gene, metabolites with no producer or no consumer, reactions that aren't mass or
    charge balanced, and claims with weak evidence.
  - Each gap says why it's a gap and links to the facts involved.
  - Gaps that are real biology (e.g. a diet-only nutrient) can be marked as "not a
    gap", with a reason, so they stop showing up.

<a id="uc-05"></a>
### UC-05 — Report an error or propose a correction (Must)

- **Who.** P1 (wrong GPR, wrong compartment), P2 (wrong enzyme), P7 (broken link,
  typo), P3.
- **Trigger.** Spotted something wrong while doing UC-01 or UC-03.
- **Success.**
  - From the thing itself, start a correction in one click, with the context filled in.
  - A structured form for the common kinds: wrong or missing enzyme/gene, wrong
    compartment, wrong equation or stoichiometry, wrong identifier, missing reaction.
  - Evidence is a PubMed ID or DOI that is looked up automatically.
  - A low-effort "flag this" for people who see a problem but can't fix it.
  - They can see what happens next and get told when it's decided.
  - Under two minutes for a simple correction.

<a id="uc-06"></a>
### UC-06 — Add evidence from my own paper (Must)

- **Who.** P2 just published; P4 found a paper while hunting a gap.
- **Trigger.** Ideally, Pathways invites the author soon after their paper appears,
  because that's when response is highest.
- **Success.**
  - Paste a DOI or PMID; Pathways suggests which reactions, genes and metabolites the
    paper touches.
  - Confirm or add claims, each linked to the paper, in about five minutes.
  - Can hand the task to a co-author.
  - Credit appears on their ORCID-linked profile.

<a id="uc-11"></a>
### UC-11 — Find an open gap worth working on (Should)

- **Who.** P4 looking for a project; P7 looking for a way to help.
- **Success.**
  - Browse gaps filtered by type, pathway, difficulty and whether someone is on it.
  - Each gap shows a rough difficulty and what kind of work it needs (literature
    search, data analysis, lab work).
  - "Good first gaps" suitable for non-experts are marked, and are things like finding
    a paper or checking an identifier.
  - Leads to a reward that means something: credit on accepted work.

<a id="uc-12"></a>
### UC-12 — Claim a gap and record progress (Should)

- **Who.** P4.
- **Success.** Mark "I'm working on this", leave notes on searches already done (e.g.
  "BRENDA and MetaCyc have nothing, three candidate papers"), and release the claim if
  they stop. Stale claims expire.

## Curation (handoff to professional curators)

<a id="uc-07"></a>
### UC-07 — Review the curation queue (Must)

- **Who.** P3. Daily or weekly, often in short sessions.
- **Success.**
  - One queue of new proposals, flags, disputes and stale items, sortable by impact
    and age, filterable by pathway and type.
  - Each item shows the claim, evidence, contributor history and diff side by side.
  - Accept, reject (with a reason the contributor sees) or edit-and-accept in one step.
    Keyboard shortcuts for repeated work.
  - Everything is reversible and logged.
  - Bulk actions for batches of similar items.

<a id="uc-08"></a>
### UC-08 — Resolve a disputed claim (Must)

- **Who.** P3, sometimes with the original contributors.
- **Success.** See the competing claims, their evidence and who supports each. Discuss
  with contributors in one place. Record the decision and reason so it isn't reopened
  without new evidence.

<a id="uc-19"></a>
### UC-19 — Sync with upstream and send fixes back (Should)

- **Who.** P3, especially if she maintains Human-GEM or WikiPathways.
- **Success.**
  - Re-import a new upstream release and see what changed, without losing local
    curation.
  - Export accepted corrections in a form upstream can take (a list per release, or a
    ready-made issue or pull request for Human-GEM).

<a id="uc-18"></a>
### UC-18 — Show my contribution record (Should)

- **Who.** P3 reporting to funders, P4 for a CV, P2 for visibility.
- **Success.** A public profile listing accepted contributions, linked to ORCID, that
  they can cite or export. Counts reflect accepted, correct work, not raw activity.

<a id="uc-17"></a>
### UC-17 — Follow changes to things I care about (Should)

- **Who.** P1 (reactions in her model), P2 (his enzymes), P3 (her pathways).
- **Success.** Follow an entity or pathway, get a digest (not a flood) when claims,
  evidence or disputes change.

## Data and reuse

<a id="uc-09"></a>
### UC-09 — Download data and cite a version (Must)

- **Who.** P1, P2, P3.
- **Success.** Download a pathway, a selection or everything in common formats (SBML,
  TSV), with a version and date. A citation is offered for that version. A page can
  be cited with a stable link.

<a id="uc-20"></a>
### UC-20 — Use the data from code (Should)

- **Who.** P1.
- **Success.** A documented API that returns the same IDs as the model, with
  batch lookups, so she can check hundreds of reactions from a script.

<a id="uc-21"></a>
### UC-21 — Make a figure for a paper or talk (Could)

- **Who.** P2, P6 (presentations), instructors.
- **Success.** Arrange a pathway or neighbourhood, optionally with data overlay,
  and export it as SVG or PNG with a caption naming the data version.

## Learning

<a id="uc-15"></a>
### UC-15 — Learn one pathway step by step (Should)

- **Who.** P6, P7.
- **Success.**
  - A simplified view first (main metabolites only), with the option to show the full
    detail.
  - Each step says in plain words what happens, which enzyme does it, and why it
    matters (regulation, disease, drugs).
  - Shows the neighbouring pathways at the edges, so it doesn't feel like a dead end.

<a id="uc-16"></a>
### UC-16 — Understand a gene variant's role, in plain language (Should)

- **Who.** P7 (MTHFR from a gene report), P6.
- **Success.**
  - From a gene, see which reactions its enzyme does, what the inputs and outputs are,
    and what pathways depend on it, in plain language.
  - Evidence strength is visible in words.
  - A clear note that Pathways describes biochemistry, not personal health effects, and
    doesn't interpret individual variants.

<a id="uc-22"></a>
### UC-22 — Test myself on a pathway (Could)

- **Who.** P6.
- **Success.** Blank out enzymes or intermediates in a pathway and fill them in; see
  answers and explanations.

---

## Cross-cutting requirements

These come up in many use cases, so check them everywhere:

1. **Plain language by default, detail on demand.** Students and biohackers see
   names and explanations first; researchers can switch on IDs, compartments and
   stoichiometry.
2. **Every fact shows its evidence and version.** Nothing is shown without a way to see
   where it came from.
3. **Identifiers just work.** Any common ID or synonym finds the thing; every page
   lists the cross-references.
4. **Fast for experts.** Short paths for frequent tasks (lookup, correction, review),
   keyboard support, links that can be shared.
5. **Contributions are small, structured and credited.** Five minutes, not an
   afternoon. Credit is tied to ORCID and counts accepted work.
6. **Nothing reads as medical advice.**
