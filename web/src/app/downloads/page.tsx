import type { Metadata } from "next";
import Link from "next/link";
import { EXPORTS, citationFor, dataVersion } from "@/lib/export";
import { HUMAN1, HUMAN2, refWithDoi } from "@/lib/citation";
import { siteUrl } from "@/lib/site";
import { Container } from "@/components/ui";

export const metadata: Metadata = {
  title: "Downloads and how to cite",
  description: "Download the whole network as TSV or SBML, and how to cite Pathways and Human-GEM.",
};

export default async function DownloadsPage() {
  const version = await dataVersion();
  const releases = "https://github.com/TheBeege/pathways/releases";
  return (
    <Container className="max-w-3xl py-10">
      <h1 className="text-3xl font-semibold tracking-tight">Downloads</h1>
      <p className="mt-2 text-muted">
        Everything on the site, free to reuse under CC BY 4.0. Files are generated from the live data, so they include
        accepted community contributions up to the last hour. Each pathway page also offers its own TSV, SBML and JSON.
      </p>
      <div className="mt-6 rounded-xl border border-line bg-surface px-4 py-3 text-sm">
        <p>
          <span className="font-medium">Current data version:</span> {version.label}.
        </p>
        <p className="mt-1 text-muted">
          Downloads carry the date in their file name, and <span className="font-mono">release.json</span> records the
          version and a checksum of every file. To cite data someone else can download again unchanged, use a{" "}
          <a className="link" href={releases}>
            dated release
          </a>
          : a fixed copy of every file, published monthly.
        </p>
      </div>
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
      <p className="mt-2 text-[15px] leading-7">
        If you use Pathways in your work, please cite both the site and the model it builds on. If you used a dated
        release, name its tag (for example <span className="font-mono">data-2027-01-01</span>) instead of the download date.
        The <Link className="link" href="/cite">how to cite</Link> page has BibTeX and RIS, and what each source
        (UniProt, the Human Protein Atlas, Reactome and others) asks for.
      </p>
      <div className="mt-4 space-y-3 text-sm">
        <blockquote className="rounded-lg border border-line bg-surface p-4">{citationFor(version, siteUrl())}</blockquote>
        <blockquote className="rounded-lg border border-line bg-surface p-4">{refWithDoi(HUMAN2)}</blockquote>
        <blockquote className="rounded-lg border border-line bg-surface p-4">{refWithDoi(HUMAN1)}</blockquote>
      </div>
      <p className="mt-3 text-sm text-muted">
        Individual community contributions are credited to their authors in <span className="font-mono">contributions.tsv</span>.
      </p>
    </Container>
  );
}
