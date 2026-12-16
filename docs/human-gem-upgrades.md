# Upgrading Human-GEM

Sync data imports one pinned Human-GEM release, `RELEASE` in
`importers/src/pathways_import/human_gem.py` (currently **v2.2.0**). It never follows Human-GEM's
`main` branch, so a new upstream release can't land unseen.

## Why it matters

When a release drops a reaction, metabolite or gene, or renames a subsystem (pathway ids are slugs
of subsystem names), the import deletes that row, and the database deletes everything hanging off
it (`ON DELETE CASCADE`): submissions and their votes, community claims, saved layouts, community
summaries, summary proposals and curator route edits.

The import now checks for this first. If anything it would delete has community work, it stops
before changing anything and lists what it found, e.g.

    reaction MAR04394: 2 submissions
    pathway glycolysis-gluconeogenesis: 1 saved layouts

During Sync data, a blocked release no longer fails the whole sync: the release already loaded
stays, each blocked removal goes to the curators' conflicts queue (`/review?tab=conflicts`) with a
likely replacement where one is obvious, and the other sources still update. See
docs/data-sync.md.

## How to upgrade

1. Check what the new release removes (read-only, no migrations), against production:
   Actions → **Human-GEM upgrade check** → Run workflow, with the new tag (e.g. `v2.3.0`).
   Locally: `DATABASE_URL=... uv run pathways-import human-gem --ref v2.3.0 --dry-run`.
2. If it lists community work, deal with it first: re-file submissions on the replacement
   reaction, or accept that they go. A renamed subsystem's layout and summary can be copied to the
   new pathway id by hand.
3. Change `RELEASE` in `human_gem.py`, open a PR, merge, then run Sync data.
4. If losing the listed work is intended, let each removal go in the conflicts queue (the next
   Sync then removes them), or run the import once by hand with `--allow-deleting-community-data`.

Also add any new pathways to `reactome_matches.py` so they get a summary.

## History

- 2026-12-16: v2.2.0 (released that morning) was imported by an unpinned Sync data run at
  08:55 UTC, before this guard existed. It dropped 90 reactions, 47 metabolites and 24 genes from
  v2.1.1; no subsystem was renamed. Pinned to v2.2.0 afterwards.
