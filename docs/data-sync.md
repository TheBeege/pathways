# Data sync: freshness, history and conflicts

Sync data (weekly, `.github/workflows/sync-data.yml`) can run at any time without overwriting
community work. Migration 023 adds the tables behind this; `/data` shows the state.

## Who wins

| Situation | What the sync does |
| --- | --- |
| Community claims, evidence, summaries, layouts, main-route edits | Stored apart from imported rows; never touched. |
| A contribution changed an imported field (a reaction's Rhea id or EC number) and upstream still has the value the contributor saw | The edit is put back after every import (`community_override`). |
| Upstream now has the same value as the edit | The edit is marked `upstream_has_it`; nothing to do. |
| Upstream changed that field since the edit | Upstream's newer value shows and a `data_conflict` waits for a curator (`/review?tab=conflicts`): keep the community value (it then sticks against that upstream value) or use upstream's. |
| A Human-GEM release drops an entity with community work | The import stops before changing anything, keeps the release already loaded, files one conflict per entity (with a likely replacement: same equation, symbol, compound, or a pathway sharing most reactions), and the rest of Sync runs. Once a curator lets a removal go, the next Sync removes it. |

## History

- `source_load`: every load of every source, with its release and row count (or, for Human-GEM,
  counts of what changed).
- `data_change`: field-level changes between Human-GEM imports (added, removed, changed fields,
  equations, enzymes, pathway membership). A re-import of the same release stores nothing, so this
  grows only when a release changes; enrichment sources (UniProt, HPA, ...) keep only the load
  record, not row-level history, to stay within Neon's free storage.
- Community work keeps its own history already: submissions, votes, the moderation log, summary
  proposals.

## Freshness

Each load stores the source's release in `source.version`: Human-GEM's model version, UniProt's
`X-UniProt-Release` header, Reactome's database version, and the download file date for HPA and
NCBI. `pathways-import freshness` (the "Data freshness check" workflow, Thursdays, and at the end
of every Sync) asks each source for its current release and stores it in `source.latest_version`.
`/data` compares the two. Human-GEM is pinned (`human_gem.RELEASE`), so a newer Human-GEM release is
shown but only loaded after an upgrade on purpose (docs/human-gem-upgrades.md).
