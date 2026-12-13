# Pathways

A free, open map of human metabolism that shows what's known, what's missing, and lets researchers fill the gaps.

- **Browse** every reaction, metabolite and enzyme gene in [Human-GEM](https://github.com/SysBioChalmers/Human-GEM), with interactive pathway maps and the citations behind each fact.
- **See the gaps.** These are computed from the data: reactions with no known enzyme, dead-end metabolites, unmapped chemistry, and reactions with no supporting literature.
- **Fill them.** Contributors sign in (ORCID), submit evidence, and peers review it. Accepted work updates the map and earns reputation.

The design and roadmap are in [docs/spec.md](docs/spec.md).

## Layout

| Path | What |
| --- | --- |
| `web/` | Next.js site and JSON API. Deployed on Vercel. |
| `importers/` | Python importers that load open data into Postgres. |
| `db/migrations/` | Postgres schema, shared by both. |
| `docs/` | Spec and notes. |

## Run it locally

You need Node 22+, pnpm, [uv](https://docs.astral.sh/uv/) and Postgres 15+.

```shell
createdb pathways
export DATABASE_URL=postgresql://localhost/pathways

# Load the data (about 10 seconds after download)
cd importers && uv sync && uv run pathways-import human-gem && cd ..

# Run the site
cd web && pnpm install && pnpm dev
```

Then open http://localhost:3000.

**No Postgres?** Run `pnpm dev` in `web/` without `DATABASE_URL`. The site falls back to an embedded database (PGlite) loaded from `web/data/snapshot.tar.gz`. In that mode, contributions last only until the server restarts. Rebuild the snapshot after an import with `pnpm snapshot`.

## Configuration (web)

| Variable | Purpose |
| --- | --- |
| `DATABASE_URL` | Postgres connection string. Unset = demo mode with the bundled snapshot. |
| `AUTH_SECRET` | Signs session cookies. Required in production. |
| `ORCID_CLIENT_ID`, `ORCID_CLIENT_SECRET` | Enable "Sign in with ORCID". Register at https://orcid.org/developer-tools with redirect URI `https://<your-domain>/auth/orcid/callback`. |
| `ORCID_ENV` | `sandbox` to use sandbox.orcid.org while testing. |
| `ALLOW_DEMO_SIGNIN` | `true` keeps the name-only demo sign-in available after ORCID is enabled. |

## License

Code: MIT. Data: Human-GEM is CC BY 4.0 (Robinson et al., *Sci. Signal.* 2020). Community contributions are CC BY 4.0.
