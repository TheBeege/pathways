import type { Metadata } from "next";
import Link from "next/link";
import { CiteThis } from "@/components/cite-this";
import { RELEASES, REPO, SOURCES, conceptDoi, plainCitation, type SourceCitation } from "@/lib/citation";
import { dataVersion } from "@/lib/export";
import { siteUrl } from "@/lib/site";
import { Container } from "@/components/ui";

export const metadata: Metadata = {
  title: "How to cite",
  description: "How to cite Pathways, a dated data release, a single pathway or reaction, and the databases Pathways draws on.",
  alternates: { canonical: "/cite" },
};

const ASK = {
  required: { label: "Credit required", className: "bg-gap-soft text-gap-strong" },
  requested: { label: "Citation requested", className: "bg-accent-soft text-accent-strong" },
  links: { label: "Links only", className: "bg-surface text-muted" },
} as const;

export default async function CitePage() {
  const version = await dataVersion();
  const base = siteUrl();
  const doi = conceptDoi();
  const exampleTag = `data-${new Date().toISOString().slice(0, 8)}01`;

  return (
    <Container className="max-w-3xl py-10">
      <h1 className="text-3xl font-semibold tracking-tight">How to cite</h1>
      <p className="mt-3 text-[15px] leading-7">
        If Pathways helped your work, please cite it, and cite the databases its data comes from. Citations are how the
        people who build and curate these resources keep their funding. In short:
      </p>
      <ol className="mt-3 list-decimal space-y-1.5 pl-5 text-[15px] leading-7">
        <li>
          Cite <a href="#site" className="link">Pathways</a>, naming the data version or, better, a{" "}
          <a href="#release" className="link">dated data release</a> so others can get exactly the same data.
        </li>
        <li>
          Cite <a href="#human-gem" className="link">Human-GEM</a>, which every reaction comes from. Its licence requires it.
        </li>
        <li>
          Cite any other <a href="#sources" className="link">source</a> whose data you used, such as UniProt for enzyme
          details or the Human Protein Atlas for tissue expression.
        </li>
      </ol>

      <h2 id="site" className="mt-12 scroll-mt-24 text-xl font-semibold tracking-tight">
        Citing the site
      </h2>
      <p className="mt-2 text-[15px] leading-7">
        Use this when you looked things up on the site. The data changes as contributions are accepted, so the citation
        names the data version (currently <span className="font-medium">{version.label}</span>) and the date you accessed it.
      </p>
      <div className="mt-4">
        <CiteThis target={{ kind: "site", url: base, version: version.label, doi }} />
      </div>

      <h2 id="release" className="mt-12 scroll-mt-24 text-xl font-semibold tracking-tight">
        Citing a data release
      </h2>
      <p className="mt-2 text-[15px] leading-7">
        On the 1st of each month, every download is frozen as a{" "}
        <a className="link" href={RELEASES}>
          dated release
        </a>{" "}
        on GitHub, tagged like <span className="font-mono">{exampleTag}</span>, with a SHA-256 checksum of every file in{" "}
        <span className="font-mono">pathways-release.json</span>. Cite a release when you analysed downloaded data: anyone
        can fetch the identical files later. The release notes include a ready-made citation.
      </p>
      {doi ? (
        <p className="mt-3 text-[15px] leading-7" data-testid="release-doi">
          Releases are archived on Zenodo. Each has its own DOI, listed in its release notes; to cite Pathways data in
          general, use the DOI that always points to the newest release:{" "}
          <a className="link font-mono" href={`https://doi.org/${doi}`}>
            {doi}
          </a>
          .
        </p>
      ) : (
        <p className="mt-3 rounded-lg border border-line bg-surface p-3 text-sm leading-6 text-muted" data-testid="release-doi">
          <span className="font-medium text-ink">DOIs are coming.</span> Releases will be archived on Zenodo, which gives
          each one a permanent DOI. Until then, cite the release tag and its GitHub address.
        </p>
      )}
      <p className="mt-3 text-sm text-muted">For example:</p>
      <blockquote className="mt-1 rounded-lg border border-line bg-surface p-4 text-sm">
        {plainCitation({
          kind: "release",
          id: exampleTag,
          url: `${RELEASES}/tag/${exampleTag}`,
          version: version.label,
          accessed: exampleTag.slice(5),
          doi: null,
        })}
      </blockquote>

      <h2 id="pages" className="mt-12 scroll-mt-24 text-xl font-semibold tracking-tight">
        Citing a pathway or reaction
      </h2>
      <p className="mt-2 text-[15px] leading-7">
        Every pathway and reaction page has a <span className="font-medium">Cite this</span> box with the page&apos;s own
        citation in plain text, BibTeX or RIS (for Zotero, EndNote and Mendeley), stamped with the data version and
        today&apos;s date.
      </p>

      <h2 id="contributions" className="mt-12 scroll-mt-24 text-xl font-semibold tracking-tight">
        Crediting contributors
      </h2>
      <p className="mt-2 text-[15px] leading-7">
        Accepted community contributions are published under{" "}
        <a className="link" href="https://creativecommons.org/licenses/by/4.0/">
          CC BY 4.0
        </a>{" "}
        and credited to their authors, with ORCID iDs where available, on each pathway page and in{" "}
        <Link className="link font-mono" href="/downloads">
          contributions.tsv
        </Link>
        . If one person&apos;s contribution matters to your work, name them in your acknowledgements.
      </p>

      <h2 id="sources" className="mt-12 scroll-mt-24 text-xl font-semibold tracking-tight">
        Citing the sources
      </h2>
      <p className="mt-2 text-[15px] leading-7">
        Pathways brings together open data from these resources. Each asks to be cited in its own way. Cite the ones
        whose data you used.
      </p>
      <ul className="mt-5 space-y-5">
        {SOURCES.map((s) => (
          <SourceCard key={s.id} source={s} />
        ))}
      </ul>
      <p className="mt-4 text-sm text-muted">
        KEGG and BioCyc are not sources: Pathways copies nothing from them, so their content stays free of their licences.
        Links to them are for convenience. See <Link className="link" href="/about">sources and licences</Link>.
      </p>

      <h2 id="software" className="mt-12 scroll-mt-24 text-xl font-semibold tracking-tight">
        Citing the software
      </h2>
      <p className="mt-2 text-[15px] leading-7">
        The code is MIT-licensed on{" "}
        <a className="link" href={REPO}>
          GitHub
        </a>
        . Its{" "}
        <a className="link font-mono" href={`${REPO}/blob/main/CITATION.cff`}>
          CITATION.cff
        </a>{" "}
        powers GitHub&apos;s &ldquo;Cite this repository&rdquo; button, which gives the same citation in APA and BibTeX.
      </p>
    </Container>
  );
}

function SourceCard({ source: s }: { source: SourceCitation }) {
  const ask = ASK[s.ask];
  return (
    <li id={s.id} className="scroll-mt-24 rounded-xl border border-line p-4">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h3 className="text-base font-semibold">
          <a className="hover:underline" href={s.url}>
            {s.name}
          </a>
        </h3>
        <span className={`rounded-full px-2.5 py-0.5 text-xs font-medium ${ask.className}`}>{ask.label}</span>
      </div>
      <p className="mt-1 text-xs text-muted">
        Licence:{" "}
        {s.licenseUrl ? (
          <a className="underline" href={s.licenseUrl}>
            {s.license}
          </a>
        ) : (
          s.license
        )}
      </p>
      <p className="mt-2 text-sm leading-6">
        <span className="font-medium">What Pathways uses:</span> {s.use}
      </p>
      <p className="mt-1 text-sm leading-6">
        <span className="font-medium">What they ask:</span> {s.rule}
        {s.policyUrl && (
          <>
            {" "}
            <a className="link" href={s.policyUrl}>
              Their policy
            </a>
            .
          </>
        )}
      </p>
      <ul className="mt-3 space-y-2">
        {s.references.map((r) => (
          <li key={r.short} className="rounded-lg bg-surface p-3 text-sm leading-6">
            {r.text}{" "}
            {r.doi && (
              <a className="link break-all" href={`https://doi.org/${r.doi}`}>
                doi:{r.doi}
              </a>
            )}
          </li>
        ))}
      </ul>
    </li>
  );
}
