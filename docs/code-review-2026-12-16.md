# Code review: stability and maintainability (2026-12-16)

Whole repo: the Next.js web app, the Python importers, the SQL migrations and the GitHub workflows,
two days before beta testers arrive. Ranked by risk. **Fixed** items are in PR 62 (web) or PR 63
(Sync data); everything else is still open.

At review time: importer tests 46/46 pass, `ruff check` clean, web `lint` clean, `tsc` clean once
Next has generated its route types (`next typegen`; CI's `next build` does this itself).

## High

1. **Each Sync data run deleted citations contributors had added to known enzyme links.** Fixed (PR 63).
   `human_gem.load` deletes all Human-GEM claims and `evidence` cascades. The web app attaches a new
   paper for an existing enzyme link to the existing (usually Human-GEM) claim, so an accepted
   "No paper cited" fix vanished the next Monday and the gap came back. The import now sets that
   evidence aside and re-attaches it. Test added.
2. **No error page anywhere.** Fixed (PR 62). Any thrown error, including "Server Action not found"
   in a tab opened before a deploy, showed Next's bare "Application error" screen with no header.
   Added `app/error.tsx` and `app/global-error.tsx`.
3. **A new Human-GEM release can cascade-delete community work.** Open.
   Sync imports Human-GEM `main`, which floats. Reactions, genes or pathways that disappear (pathway
   ids are slugs of names, so a renamed subsystem counts) take their submissions, votes, layouts,
   summaries and route edits with them (`ON DELETE CASCADE`). Suggested: pin `--ref` to a release
   tag and upgrade on purpose, and abort the load if anything to be deleted has community data.
4. **Sync data had no concurrency group or timeout; the literature crawler also migrates production.**
   Fixed (PR 63): shared `production-db` concurrency group, timeouts (240 and 90 minutes),
   read-only token, crawler secrets scoped to one step.

## Medium

5. **One Europe PMC 500 failed the whole Sync data run** (today, 07:06 UTC). Fixed (PR 63): retries
   on 5xx, 429 and dropped connections.
6. **Human-GEM download had no timeout or retry and could leave a truncated file.** Fixed (PR 63).
7. **The Human-GEM import held a Neon connection idle while downloading and parsing.** Fixed (PR 63):
   download and parse first, then connect.
8. **A source that parses to zero rows wiped its table** (HPA expression, Reactome links, publication
   counts). Fixed for those three (PR 63): a load that would shrink the stored rows by more than half
   is refused. Still open for `checks.py` (model_check, enzyme hints, human absence).
9. **Postgres client on Vercel had no idle, connect or lifetime timeouts.** Fixed (PR 62).
   Also worth checking: that Vercel's `DATABASE_URL` is Neon's `-pooler` host.
10. **Failed promises cached forever** (DB connect, `gap_dismissal` table check). Fixed (PR 62).
11. **Client code didn't catch failed server-action calls** (map route/layout saves, overlay share,
    overview enrichment). Fixed (PR 62).
12. **Literature crawler:** holds a transaction open across Europe PMC and Claude calls, no
    reconnect, and one Claude error aborts the run. Open (the crawler is off until there's an
    Anthropic key).
13. **Unauthenticated overlay share links** store up to 800 KB each with no rate limit. Open.
    Require sign-in or a per-IP limit like the beta form.
14. **Migration 017 seeds `transport_driver` from molecules present at migration time**, so a fresh
    database (rebuild, CI) gets an empty table. Open: add a migration that inserts the 12 ids.
15. **Migration runner** tracks by filename with no lock. Partly fixed (PR 63): a test now fails on
    duplicate migration numbers. Open: `pg_advisory_lock` in `db.migrate`.
16. **`REFRESH MATERIALIZED VIEW gap`** runs inside write transactions (every accept and dismissal,
    and the whole Human-GEM import), locking gap readers. Open, not a small fix (CONCURRENTLY needs a
    unique index). Measure on Neon after the beta.

## Low (security and edge cases)

17. **Open redirect after login via `/\evil.com`.** Fixed (PR 62).
18. **Malformed ids gave 500s** (`/review?id=1.5`, form ids). Fixed (PR 62). Still open:
    `createSubmission` doesn't check reaction, molecule or compartment ids exist (FK error page).
19. **Demo sign-in, if `ALLOW_DEMO_SIGNIN=true` in production**, lets three throwaway accounts
    auto-accept a submission. Open; only matters with that env var set.
20. **Beta feedback limits are per IP** (10 per sender, 500 total per day): a conference NAT shares 10,
    and anyone can use up the 500. Open; consider raising for the beta.
21. **ORCID callback has no try/catch**, so an ORCID outage is a raw 500. Open.
22. **`AUTH_SECRET` falls back to a public constant when ORCID is off.** Open; configuration-dependent.
23. Workflows: actions pinned by tag, not SHA; `gap-baseline` inputs not validated; Neon preview
    cleanup doesn't paginate past 100 open PRs; data release on the 1st can overlap a Monday sync.
    Open, all small.
24. The test fixtures run `DROP SCHEMA public CASCADE` on `TEST_DATABASE_URL`; nothing stops it being
    pointed at Neon. Open: refuse unless the database name ends in `_test`.

## Maintainability (after the beta)

- **Duplicated helpers:** six "does this table exist yet?" checks with four caching styles, three
  `missingTable` copies, three banned-user checks, two action `run()` wrappers, three CSV escapers
  (only one guards against spreadsheet formula injection; the credit CSV includes display names).
  On the Python side: two Europe PMC clients, two `CURRENCY` sets, two connection-liveness helpers,
  about six urllib call sites with different retry rules. A shared `http.py` and one `tableExists()`
  in `db.ts` would remove most of this.
- **Large files:** `components/pathway-map.tsx` (1,060 lines), `lib/data.ts` (970 lines),
  `checks.find_enzymes`, `enrich.load_uniprot`.
- **Dead code:** `countFixedUpstream`, `notFixedUpstreamSql` (`lib/quality.ts`), `getGapCounts`
  (`lib/data.ts`), unreachable line in `enrich.py`, unused `genes_changed` constraint value.
- **Duplicate loads per request:** `generateMetadata` and the page both fetch (landscape, pathway,
  reaction, molecule, gene); wrap the getters in React `cache()`. The contributor page builds the
  whole leaderboard to find one rank.
- **Test gaps:** e2e runs only against the PGlite snapshot, never postgres.js or a Neon schema that
  lags behind migrations. No negative permission tests (banned user, non-curator moderation, beta
  responses as non-admin), no ORCID callback test, no unit tests for vote thresholds or credit.
  Importers: no tests for re-import keeping submissions, the CLI, or the literature error paths.
- **Snapshot privacy:** `scripts/build-snapshot.ts` copies `app_user`, `notification` and `watch`.
  Clean today, but regenerating it from production would publish user data.
