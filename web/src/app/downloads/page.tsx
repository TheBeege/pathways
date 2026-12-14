import type { Metadata } from "next";
import Link from "next/link";
import { getStats } from "@/lib/data";
import { EXPORTS } from "@/lib/export";
import { Container } from "@/components/ui";

export const metadata: Metadata = {
  title: "Downloads and how to cite",
  description: "Download the whole network as TSV or SBML, and how to cite Pathways and Human-GEM.",
};

export default async function DownloadsPage() {
  const stats = await getStats();
  const year = new Date().getFullYear();
  return (
    <Container className="max-w-3xl py-10">
      <h1 className="text-3xl font-semibold tracking-tight">Downloads</h1>
      <p className="mt-2 text-muted">
        Everything on the site, free to reuse under CC BY 4.0. Files are generated from the live data, so they include
        accepted community contributions up to the last hour. Each pathway page also offers its own TSV, SBML and JSON.
      </p>
      <ul className="mt-8 divide-y divide-line rounded-xl border border-line">
        {Object.entries(EXPORTS).map(([file, desc]) => (
          <li key={file} className="flex flex-wrap items-start justify-between gap-3 px-4 py-3">
            <div className="min-w-0 flex-1">
              <p className="font-mono text-sm font-medium">{file}</p>
              <p className="mt-0.5 text-sm text-muted">{desc}</p>
            </div>
            <a
              href={`/api/export/${file}`}
              download
              className="rounded-lg border border-line px-3 py-1.5 text-sm font-medium hover:border-accent hover:text-accent"
            >
              Download
            </a>
          </li>
        ))}
      </ul>
      <p className="mt-3 text-sm text-muted">
        Prefer an API? See the <Link className="link" href="/api-docs">API docs</Link> or the{" "}
        <Link className="link font-mono" href="/api/openapi.json">
          OpenAPI spec
        </Link>
        .
      </p>

      <h2 className="mt-12 text-xl font-semibold tracking-tight">How to cite</h2>
      <p className="mt-2 text-[15px] leading-7">If you use Pathways in your work, please cite both the site and the model it builds on:</p>
      <div className="mt-4 space-y-3 text-sm">
        <blockquote className="rounded-lg border border-line bg-surface p-4">
          Pathways: an open, community-curated map of human metabolism ({year}). Data version Human-GEM{" "}
          {stats.sourceVersion} with community contributions. https://github.com/TheBeege/pathways (accessed{" "}
          {new Date().toISOString().slice(0, 10)}).
        </blockquote>
        <blockquote className="rounded-lg border border-line bg-surface p-4">
          Robinson JL, Kocabaş P, Wang H, et al. An atlas of human metabolism. <em>Sci Signal.</em> 2020;13(624):eaaz1482.
          doi:10.1126/scisignal.aaz1482
        </blockquote>
      </div>
      <p className="mt-3 text-sm text-muted">
        Individual community contributions are credited to their authors in <span className="font-mono">contributions.tsv</span>.
      </p>
    </Container>
  );
}
