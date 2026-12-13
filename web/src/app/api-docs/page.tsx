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
  ["/api/gaps?type=orphan_reaction&page=1&pageSize=50", "Open gaps. Filter by type and pathway."],
];

export default function ApiDocsPage() {
  return (
    <Container className="max-w-3xl py-10">
      <h1 className="text-3xl font-semibold tracking-tight">JSON API</h1>
      <p className="mt-2 text-muted">
        Free, read-only, no key needed. Responses are JSON. Data is CC BY 4.0; please credit Human-GEM and Pathways.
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
    </Container>
  );
}
