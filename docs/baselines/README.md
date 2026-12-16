# Gap baselines

Dated, reproducible records of the gap analysis, for before/after comparisons (for example the
BioCuration 2027 abstract: the gap list before beta testers, and after).

| Record | What it is |
|---|---|
| [2026-12-16-before-testers](2026-12-16-before-testers/summary.md) | Live database before any outside contributor signed in. Human-GEM 2.1.1, all cleanup rules up to migration 017. |

Each folder holds `summary.md` (tables), `baseline.json` (every count), `gaps.tsv` (every open gap
with a stable key), `left_out.tsv` (each false gap and the rule that removed it), `pathways.tsv`
(per Human-GEM subsystem) and `community.tsv` (accepted contributions and curator dismissals).

## Making a new record

Run the **Gap baseline** workflow (Actions tab, "Run workflow") with a folder name such as
`2027-01-08-after-testers` and an existing branch to commit to. It only reads the database.

## Comparing two records

```sh
cd importers
uv run pathways-import baseline compare ../docs/baselines/2026-12-16-before-testers ../docs/baselines/<after>
```

This prints gaps by type before and after, how many closed, how many of those a contributor
closed (an accepted contribution or a curator dismissal for that exact gap), and how many are new.
Gaps can also close or appear because Human-GEM released a new version or a cleanup rule changed;
the table says so when the Human-GEM version differs, and `left_out.tsv` shows rule changes.
