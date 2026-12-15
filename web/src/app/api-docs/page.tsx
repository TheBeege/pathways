import type { Metadata } from "next";
import Link from "next/link";
import { Container } from "@/components/ui";

export const metadata: Metadata = { title: "API" };

const ENDPOINTS = [
  ["/api/search?q=glucose", "Search pathways, genes, metabolites and reactions. Optional limit (max 25)."],
  ["/api/pathways", "All pathways with reaction and gap counts."],
  ["/api/pathways/glycolysis-gluconeogenesis", "A pathway with every reaction, participant, enzyme gene and gap."],
  ["/api/reactions/MAR04394", "One reaction with enzymes, evidence, identifiers and gaps."],
  ["/api/molecules/MAM01965", "One metabolite with identifiers and the reactions it takes part in."],
  ["/api/genes/ENSG00000156515", "One gene and the reactions it catalyzes."],
  ["/api/gaps?type=orphan_reaction&page=1&pageSize=50", "Gaps, with the same filters as the gaps page: type, status, ease, cands, mol, does, where, disease, papers, pathway and q. Comma-separate values to match any of them. Includes counts for each filter value."],
  ["/api/pathways/glycolysis-gluconeogenesis?format=sbml", "A pathway as SBML (also ?format=tsv)."],
  ["/api/contributors/0000-0002-1825-0097/credit", "A contributor's credit record: one event per accepted contribution, fixed report or confirmed review, with points (also ?format=csv)."],
  ["/api/export/reactions.tsv", "Bulk downloads; see the Downloads page for all files."],
];

export default function ApiDocsPage() {
  return (
    <Container className="max-w-3xl py-10">
      <h1 className="text-3xl font-semibold tracking-tight">JSON API</h1>
      <p className="mt-2 text-muted">
        Free, read-only, no key needed. Responses are JSON. Data is CC BY 4.0; please credit Human-GEM and Pathways.
      </p>
      <p className="mt-3 text-sm">
        Machine-readable spec:{" "}
        <Link className="link font-mono" href="/api/openapi.json">
          /api/openapi.json
        </Link>{" "}
        (OpenAPI 3.1). Bulk files are on the{" "}
        <Link className="link" href="/downloads">
          Downloads
        </Link>{" "}
        page.
      </p>
      <ul className="mt-8 divide-y divide-line rounded-xl border border-line">
        {ENDPOINTS.map(([path, desc]) => (
          <li key={path} className="px-4 py-3">
            <Link className="font-mono text-sm text-accent hover:underline" href={path}>
              GET {path}
            </Link>
            <p className="mt-1 text-sm text-muted">{desc}</p>
          </li>
        ))}
      </ul>
      <h2 className="mt-10 text-xl font-semibold tracking-tight">Overlay your data</h2>
      <p className="mt-2 text-sm text-muted">
        <span className="font-mono">POST /api/overlay</span> with a plain-text list (one gene or metabolite per line,
        optional value) or JSON <span className="font-mono">{`{"items": [{"id": "HK2", "value": 2.1}]}`}</span>. Returns
        the matches and a ranked list of enriched pathways.
      </p>
      <pre className="mt-3 overflow-x-auto rounded-lg bg-ink p-4 text-xs text-white">{`curl -X POST --data-binary $'HK2\t2.1\nPKM\t2.4\nL-lactate\t3.1' \\
  https://<this site>/api/overlay`}</pre>
    </Container>
  );
}
