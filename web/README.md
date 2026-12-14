# Pathways web

Next.js (App Router) site and JSON API. See the [root README](../README.md) for setup.

- `src/lib/db.ts`: Postgres via `DATABASE_URL`, or PGlite from `data/snapshot.tar.gz` when unset.
- `src/lib/data.ts`: read queries. `src/lib/curation.ts`: submissions, votes, reputation.
- `src/lib/auth.ts`: signed-cookie sessions and ORCID OAuth (`src/app/auth/orcid/*`).
- `src/components/pathway-map.tsx`: the interactive map (Cytoscape.js + dagre).
- `scripts/build-snapshot.ts`: copies a Postgres database into the PGlite snapshot (`pnpm snapshot`).
