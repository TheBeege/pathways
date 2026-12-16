# Importers

Python scripts that load open data into the Pathways Postgres database. Each importer replaces everything from its source in one transaction, so it is safe to re-run.

```shell
export DATABASE_URL=postgresql://pathways:pathways@localhost/pathways
uv sync
uv run pathways-import migrate      # apply db/migrations
uv run pathways-import human-gem    # download and import Human-GEM (about a minute)
```

`human-gem --ref v2.1.1` pins a Human-GEM release, and `--model-dir DIR` uses files you've already downloaded.

```shell
uv run pathways-import checks       # gap quality, after human-gem (and ideally enrich)
```

`checks` brings in what other tools already know about each gap:

- `qc`: Human-GEM's own QC results for the same ref (`data/testResults/macaw_results.tsv` and
  `balance_results.csv`): MACAW dead-end and duplicate flags and mass/charge imbalance. Dead ends
  are grouped into clusters of reactions that share a (non-hub) metabolite, as MACAW does.
- `upstream`: diffs our reactions against Human-GEM's `develop` branch (`--upstream-ref`) and
  records gaps it already fixes (gene added, chemistry mapped, reaction removed).
- `enzymes`: candidate human enzymes for orphan reactions (UniProt: same Rhea reaction or complete
  EC; HGNC: same EC), and orphan reactions whose enzyme humans lost (another mammal has it, HGNC
  says the human gene is a pseudogene, e.g. CMAH) or never had. Without UniProt it falls back to
  HGNC plus a short list of well-known losses, each still confirmed by HGNC.

`--only qc,upstream,enzymes` runs a subset.

## Pathway summaries and main routes

`enrich` has a `summaries` step (after `reactome`; run it alone with `enrich --only summaries`).
For each Human-GEM pathway it picks the Reactome pathway under "Metabolism" that shares the most enzyme genes (Dice
overlap, at least 3 shared genes), stores that pathway's Reactome summation (CC0) in
`pathway_summary` with a link back, and seeds `pathway_route_step`, the "main route" the map draws:
reactions whose enzymes are in the Reactome pathway and whose main metabolites (cofactors left out)
mostly appear in it too. Curator edits to the route (origin `curator`) are kept on every re-run.
The log lists each match, so a bad one is easy to spot.

## Gap baselines

`pathways-import baseline snapshot <dir>` records the gap analysis as it stands (read-only): gap
counts by type and subsystem, the false gaps each cleanup rule removed, dead ends and how they
compare with MACAW, orphan leads, and community activity, plus every open gap in `gaps.tsv`.
`pathways-import baseline compare <before> <after>` turns two records into a before/after table
that credits closed gaps to contributors when an accepted contribution or dismissal matches.
Run the "Gap baseline" workflow to record the live database; records live in `docs/baselines/`.
