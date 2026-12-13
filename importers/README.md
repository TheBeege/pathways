# Importers

Python scripts that load open data into the Pathways Postgres database. Each importer replaces everything from its source in one transaction, so it is safe to re-run.

```shell
export DATABASE_URL=postgresql://pathways:pathways@localhost/pathways
uv sync
uv run pathways-import migrate      # apply db/migrations
uv run pathways-import human-gem    # download and import Human-GEM (about a minute)
```

`human-gem --ref v2.1.1` pins a Human-GEM release, and `--model-dir DIR` uses files you've already downloaded.
