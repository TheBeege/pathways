# Pathways

A free, open map of human metabolism that shows what's known, what's missing, and lets researchers fill the gaps.

- **Browse** every reaction, metabolite and enzyme gene in [Human-GEM](https://github.com/SysBioChalmers/Human-GEM), with interactive pathway maps and the citations behind each fact.
- **See the gaps.** These are computed from the data: reactions with no known enzyme, dead-end metabolites, unmapped chemistry, and reactions with no supporting literature.
- **Fill them.** Contributors sign in (ORCID), submit evidence, and peers review it. Accepted work updates the map and earns reputation.

Also included:

- **Moderation.** Weighted votes (trusted contributors and curators count more), flags, curator accept/reject/revert, and a public moderation log.
- **Follow and notifications.** Follow any pathway, reaction, gene or metabolite and get notified about new submissions and decisions.
- **Data overlay.** Paste gene or metabolite lists (with optional values) to colour the maps and run a pathway enrichment test. Data stays in the browser.
- **Overview map** of all pathways, and curated layouts that curators can save per pathway.
- **Good first gaps** with hints, and a [contributor guide](web/src/app/guide/page.tsx).
- **Downloads** as TSV and SBML (L3V1 + fbc), a JSON API with an OpenAPI spec, and [CITATION.cff](CITATION.cff).
- **Literature crawler.** Searches Europe PMC for each gap and asks Claude to suggest a fix. Suggestions go into the normal review queue, tagged as machine-suggested with the supporting quote.
- **Enrichment** from UniProt (protein function, enzyme speed (Km, Vmax, kcat, pH and temperature optimum), regulation and subunits, enzyme suggestions via Rhea), Human Protein Atlas (tissue expression) and Reactome (cross-links), plus 2D structure drawings.

The design and roadmap are in [docs/spec.md](docs/spec.md). Who it is for and what they need to do are in [docs/personas.md](docs/personas.md) and [docs/use-cases.md](docs/use-cases.md).

## Layout

| Path | What |
| --- | --- |
| `web/` | Next.js site and JSON API. Deployed on Vercel. |
| `importers/` | Python importers that load open data into Postgres. |
| `db/migrations/` | Postgres schema, shared by both. |
| `docs/` | Spec, personas, use cases and notes. |

## Run it locally

You need Node 26+, pnpm 12, [uv](https://docs.astral.sh/uv/) and Postgres 15+.

```shell
createdb pathways
export DATABASE_URL=postgresql://localhost/pathways

# Load the data (about 10 seconds after download)
cd importers && uv sync && uv run pathways-import human-gem && cd ..

# Run the site
cd web && pnpm install && pnpm dev
```

Then open http://localhost:3000.

**No Postgres?** Run `pnpm dev` in `web/` without `DATABASE_URL`. The site falls back to an embedded database (PGlite) loaded from `web/data/snapshot.tar.gz`. In that mode, contributions last only until the server restarts. Rebuild the snapshot after an import with `pnpm snapshot`, or run the "Refresh the bundled data" workflow, which imports everything afresh.

## Configuration (web)

| Variable | Purpose |
| --- | --- |
| `DATABASE_URL` | Postgres connection string. Unset = demo mode with the bundled snapshot. If it's set but the database can't be used (such as a Neon quota running out), the site serves the snapshot read-only and retries every minute. |
| `AUTH_SECRET` | Signs session cookies. Required in production. |
| `ORCID_CLIENT_ID`, `ORCID_CLIENT_SECRET` | Enable "Sign in with ORCID". Register at https://orcid.org/developer-tools with redirect URI `https://<your-domain>/auth/orcid/callback`. |
| `ORCID_ENV` | `sandbox` to use sandbox.orcid.org while testing. |
| `ALLOW_DEMO_SIGNIN` | `true` keeps the name-only demo sign-in available after ORCID is enabled. |
| `ADMIN_IDS` | Comma-separated user ids (ORCID iDs) that become admins at sign-in. Admins can make other users curators. |
| `SITE_URL` | Public base URL for the sitemap and share links. Defaults to the Vercel production URL. |

## Importers

```shell
cd importers && uv sync --extra llm
uv run pathways-import human-gem     # base data
uv run pathways-import enrich        # UniProt, Human Protein Atlas, Reactome
uv run pathways-import checks        # Human-GEM QC, upstream fixes, enzyme hints
uv run pathways-import predict       # gap-fill predictions, and how well each method scores
uv run pathways-import literature --gaps 20 --dry-run   # needs ANTHROPIC_API_KEY
```

`predict` suggests what might fill a gap and measures each method against answers we already
know. Nothing it produces is a claim: see `docs/predictions.md` and /predictions/methods.

GitHub Actions runs these for you once secrets are set:

| Workflow | Schedule | Secrets |
| --- | --- | --- |
| `sync-data.yml` | Weekly | `DATABASE_URL` |
| `literature.yml` | Tue and Fri | `DATABASE_URL`, `ANTHROPIC_API_KEY` (costs API credits; skipped if unset) |

## Tests

```shell
cd importers && TEST_DATABASE_URL=postgresql://localhost/pathways_test uv run pytest
cd web && pnpm test:unit                  # votes, credit, permissions (node:test)
cd web && pnpm build && pnpm test:e2e   # Playwright, runs in demo mode
```

CI runs the web tests twice: on the bundled PGlite snapshot, and on real Postgres through postgres.js.
To do the same locally, load the snapshot into an empty database whose name ends in `_test`, then
run the tests with `DATABASE_URL` set:

```shell
export DATABASE_URL=postgresql://pathways:pathways@localhost/pathways_test
cd web && pnpm snapshot:to-postgres && pnpm test:unit && pnpm build && pnpm test:e2e
```

The e2e run also starts a second app server with ORCID sign-in turned on, against a stand-in ORCID
server (`e2e/fake-orcid.mjs`), for the sign-in tests.

## License

Code: MIT. Data: Human-GEM is CC BY 4.0 (Robinson et al., *Sci. Signal.* 2020). UniProt is CC BY 4.0, Human Protein Atlas is CC BY 4.0, Reactome is CC0. Community contributions are CC BY 4.0. How to cite Pathways, a data release, and each source: the site's [/cite](https://pathways.beege.works/cite) page.
