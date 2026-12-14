# Pathways spec

## Goal

Pathways is a free, open website and API for human metabolism. It supersedes iPath and similar tools in three ways:

1. **Open data only.** Everything we show can be redistributed.
2. **Gaps are first-class.** The site shows what is *not* known as clearly as what is.
3. **Community curation.** Researchers fill gaps by submitting cited evidence, others review it, and contributors earn reputation linked to their ORCID.

The primary audience is researchers. Students and biohackers come second, so pages should read well without jargon while still exposing identifiers and raw data.

## Data sources

| Source | What we take | License | Status |
| --- | --- | --- | --- |
| [Human-GEM](https://github.com/SysBioChalmers/Human-GEM) | Reactions, metabolites, genes, subsystems (pathways), gene rules, references | CC BY 4.0 | Imported |
| [Reactome](https://reactome.org) | Curated human pathways, literature | CC0 | Planned |
| [Rhea](https://www.rhea-db.org) / [ChEBI](https://www.ebi.ac.uk/chebi) / [UniProt](https://www.uniprot.org) | Reaction, molecule, and protein details | CC BY 4.0 | Cross-references stored, detail import planned |
| [Europe PMC](https://europepmc.org) | New literature for the review queue | API, per-article licenses | Planned |

**Not used:** KEGG, and therefore iPath, which draws its maps from KEGG. KEGG is copyrighted and needs a license for any service built on it. We may *link* to KEGG IDs, but we don't copy KEGG content.

Importers are Python scripts in `importers/`. They are idempotent: re-running one replaces that source's rows. A scheduled GitHub Action keeps the data in sync, so the base data maintains itself.

## Data model

Postgres. The schema lives in `db/migrations/`.

- **source**: where a fact came from (an import like Human-GEM, or later a user submission), with version and license.
- **molecule**: a compound independent of location, keyed by the Human-GEM id (`MAM…`). Stores ChEBI, KEGG, HMDB, MetaNetX ids, formula, InChI and SMILES.
- **compartment**: cytosol, mitochondria, and so on.
- **gene**: keyed by Ensembl gene id, with symbol, name, UniProt and Entrez ids.
- **reaction**: the core unit. It stores name, reversibility, EC codes, cross-references (Rhea, Reactome, KEGG, BiGG, MetaNetX), the original gene rule, and whether the reaction is spontaneous.
- **reaction_participant**: a molecule *in a compartment* with signed stoichiometry. Negative means substrate and positive means product.
- **pathway** and **pathway_reaction**: a named set of reactions. Reactions can belong to many pathways. Each pathway has a kind: `metabolic`, `transport`, `exchange`, or `other`.
- **claim**: an assertion that can be supported, disputed, or voted on. Current predicates:
  - `catalyzed_by` (reaction → gene)
  - `occurs` (reaction exists in humans)

  Each claim has a source and a status (`accepted`, `proposed`, `rejected`).
- **evidence**: citations (PMID or DOI) attached to a claim.

Planned for curation: `app_user` (ORCID id, display name, reputation), `submission`, and `vote`.

### Gaps

Gaps are computed with SQL views, so they update automatically as data changes.

| Gap | Definition |
| --- | --- |
| `orphan_reaction` | A metabolic, non-spontaneous reaction with no accepted `catalyzed_by` claim, meaning no known enzyme or gene. |
| `dead_end_metabolite` | A molecule in a compartment that the network can produce but never consume, or the reverse, counting reversibility. Exchange reactions count. |
| `unsupported_reaction` | A metabolic reaction whose `occurs` claim has no literature evidence. |
| `unmapped_reaction` | A metabolic reaction with no Rhea or EC identifier, so its chemistry isn't pinned to a reference database. |

Each gap is a potential bounty.

## Product

### Milestone 1 (this PR)

- Human-GEM imported in full: about 12.7k reactions, 8.4k metabolites, 2.9k genes, 140+ pathways.
- Website:
  - Home: stats, search, featured pathways.
  - Pathway list.
  - Pathway page: interactive map, reaction table, gaps.
  - Reaction, molecule, and gene pages.
  - Gap board.
  - About page with sources and licenses.
- Read-only JSON API under `/api`.

### Milestone 2: curation and gamification

- Sign in with ORCID (OpenID Connect), with Auth.js storing users in Postgres.
- On any gap, "Submit evidence": a DOI or PMID plus a short statement. This creates a `proposed` claim.
- Reviewers vote. A claim becomes `accepted` at a threshold weighted by reputation. Contributors earn reputation for accepted claims and accurate reviews.
- Leaderboards per pathway and overall. Contribution history lives on the ORCID-linked profile.

### Milestone 3: literature crawler and more sources

- A nightly Europe PMC search per open gap. An extraction step (LLM-assisted) proposes candidate claims into a review queue. **Nothing enters the graph without human acceptance.**
- Reactome importer, plus enrichment of molecule and protein details from ChEBI, Rhea, and UniProt.
- A whole-metabolism overview map like iPath's, built from open data.

## Hosting

- **Web:** Next.js on Vercel (Hobby, free). The project root directory is `web/`.
- **Database:** Neon Postgres through the Vercel integration (free plan).
- **Importers and crawlers:** GitHub Actions on a schedule, connecting with `DATABASE_URL`.

## Handoff

The goal is that no one has to hand-maintain the base data. Upstream sources sync automatically, and people only curate the gaps. Candidate long-term stewards include the Human-GEM / Metabolic Atlas team at Chalmers, WikiPathways, and volunteers recruited through the International Society for Biocuration.
