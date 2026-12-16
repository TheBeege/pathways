# Gap baseline

Taken 2026-12-16T05:58:51+00:00 from the live Pathways database. Human-GEM 2.1.1 (imported 2026-12-16T05:55:31.567048+00:00). Code b48ac39b41bfae89e1a921462e41bd2583e82239.

Regenerate with `uv run pathways-import baseline snapshot <dir>` against the same data; compare two records with `uv run pathways-import baseline compare <before> <after>`.

## The model

|  | Count |
|---|---|
| Reactions | 12,748 |
|   of which metabolic (gap-checked) | 6,090 |
| Metabolites (unique molecules) | 4,102 |
| Metabolites in a compartment | 8,374 |
| Genes | 2,870 |
| Metabolic subsystems | 137 |

## Open gaps

| Gap type | Open | Counting compartment copies once |
|---|---|---|
| No known enzyme | 876 | 845 |
| No paper cited | 2,996 | 2,486 |
| Chemistry not mapped (no Rhea or EC) | 863 | 828 |
| Dead-end metabolite | 932 | – |
| **All gaps** | 5,667 |  |

3,473 of 6,090 metabolic reactions (57%) have at least one gap.

## False gaps removed by the cleanup rules

Before cleanup the rules found 7,222 candidate gaps; 1,555 were left out as model artifacts (22%).

| Rule | Gap type | Left out |
|---|---|---|
| Same chemistry has a known enzyme in another compartment | No known enzyme | 67 |
| Dead end on a pool, macromolecule or undefined molecule | Dead-end metabolite | 111 |
| Lumped pseudo-reaction (protein assembly/degradation, fibre binding) | No known enzyme | 42 |
| Lumped pseudo-reaction (protein assembly/degradation, fibre binding) | Chemistry not mapped (no Rhea or EC) | 67 |
| Lumped pseudo-reaction (protein assembly/degradation, fibre binding) | No paper cited | 58 |
| Only moves molecules across a membrane, though filed under a metabolic subsystem | No known enzyme | 337 |
| Only moves molecules across a membrane, though filed under a metabolic subsystem | Chemistry not mapped (no Rhea or EC) | 574 |
| Only moves molecules across a membrane, though filed under a metabolic subsystem | No paper cited | 299 |

Curator dismissals: none.

## Dead ends

| Cause | Metabolites |
|---|---|
| never consumed | 33 |
| never produced | 11 |
| only one reaction | 888 |

| Compartment | Dead ends |
|---|---|
| Cytosol | 435 |
| Endoplasmic reticulum | 147 |
| Mitochondria | 92 |
| Nucleus | 74 |
| Golgi apparatus | 59 |
| Peroxisome | 55 |
| Lysosome | 45 |
| Extracellular | 24 |
| Inner mitochondria | 1 |

### Agreement with MACAW (Human-GEM's own dead-end test)

|  | Metabolites |
|---|---|
| Named by MACAW | 1,344 |
| Found by Pathways | 932 |
| Both | 932 |
| Only Pathways | 0 |
| Only MACAW | 412 |
|   of which Pathways leaves out as placeholders | 111 |
| Jaccard overlap | 0.693 |

## Orphan reactions: how many have a lead

|  | Orphans |
|---|---|
| All orphan reactions | 876 |
| Candidate human enzyme, same Rhea reaction | 22 |
| Candidate human enzyme, Rhea or EC | 99 |
| Enzyme lost in humans (pseudogene) | 5 |
| Already changed on Human-GEM's development branch | 33 |
| No lead at all | 750 |

## Human-GEM QC flags imported

| Check | Reactions flagged |
|---|---|
| charge_imbalance | 172 |
| dead_end | 1,111 |
| duplicate_coefficients | 340 |
| duplicate_direction | 10 |
| mass_imbalance | 69 |

Dead-end flags form 569 connected clusters.

## Community activity

|  | Count |
|---|---|
| Signed-in contributors (ORCID) | 0 |
| Submissions | 0 |
|   accepted | 0 |
| Accepted community claims | 0 |

Per-subsystem numbers are in `pathways.tsv`; every open gap is in `gaps.tsv`.
