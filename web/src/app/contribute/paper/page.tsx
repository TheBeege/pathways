import type { Metadata } from "next";
import Link from "next/link";
import { getUser } from "@/lib/auth";
import { citationUrl } from "@/lib/domain";
import { lookupPaper, suggestReactions } from "@/lib/papers";
import { siteUrl } from "@/lib/site";
import { PaperStatements } from "@/components/paper-statements";
import { Container } from "@/components/ui";

export const metadata: Metadata = {
  title: "Add evidence from a paper",
  description: "Paste a PubMed ID or DOI, see which reactions the paper is about, and confirm what it shows.",
};

const inputCls =
  "w-full rounded-lg border border-line bg-white px-3 py-2 text-sm focus:border-accent focus:outline-none focus:ring-2 focus:ring-accent/20";

export default async function PaperContributionPage({ searchParams }: PageProps<"/contribute/paper">) {
  const sp = await searchParams;
  const ref = typeof sp.ref === "string" ? sp.ref.trim().slice(0, 300) : "";
  const added = (typeof sp.add === "string" ? sp.add : "")
    .split(/[\s,]+/)
    .map((s) => s.trim())
    .filter(Boolean)
    .slice(0, 10);
  const [user, paper] = await Promise.all([getUser(), ref ? lookupPaper(ref) : null]);
  const suggestions = paper ? await suggestReactions(paper, added) : [];
  const self = `/contribute/paper?${new URLSearchParams({ ref, ...(added.length ? { add: added.join(",") } : {}) })}`;

  return (
    <Container className="max-w-4xl py-10">
      <h1 className="text-3xl font-semibold tracking-tight">Add evidence from a paper</h1>
      <p className="mt-2 max-w-3xl text-muted">
        Published something about a human metabolic reaction, or found a paper that settles one? Paste its PubMed ID or
        DOI. Pathways reads the title and abstract, suggests the reactions it&apos;s about, and you tick what the paper
        shows. Other contributors review each statement, and accepted ones are credited to your ORCID-linked profile.
      </p>

      <form action="/contribute/paper" className="mt-6 flex flex-wrap items-end gap-3">
        <div className="min-w-64 flex-1">
          <label htmlFor="paper-ref" className="mb-1 block text-sm font-medium">
            PubMed ID or DOI
          </label>
          <input id="paper-ref" name="ref" defaultValue={ref} className={inputCls} placeholder="e.g. 25709564 or 10.1038/nature12345" required />
          {added.length > 0 && <input type="hidden" name="add" value={added.join(",")} />}
        </div>
        <button className="rounded-lg bg-accent px-4 py-2 text-sm font-medium text-white hover:bg-accent-strong">Find reactions</button>
      </form>

      {ref && !paper && (
        <p role="alert" className="mt-6 text-red-700">
          That isn&apos;t a PubMed ID, DOI or link we recognize.
        </p>
      )}

      {paper && (
        <div className="mt-8 space-y-8">
          <section className="rounded-xl border border-line bg-surface p-5">
            {paper.title ? (
              <>
                <h2 className="text-lg font-semibold leading-snug">{paper.title}</h2>
                <p className="mt-1 text-sm text-muted">
                  {[paper.authors, paper.year, paper.journal].filter(Boolean).join(" · ")}
                </p>
              </>
            ) : (
              <h2 className="text-lg font-semibold">
                {paper.citation.kind === "pmid" ? `PMID ${paper.citation.ref}` : paper.citation.ref}
              </h2>
            )}
            <p className="mt-2 text-sm">
              <a className="link" href={citationUrl(paper.citation.kind, paper.citation.ref)} target="_blank" rel="noreferrer">
                Open the paper
              </a>
              {paper.source === "local" && <span className="text-muted"> · Details from papers already cited here; no abstract.</span>}
              {paper.source === "none" && (
                <span className="text-muted"> · We couldn&apos;t fetch its title or abstract, so add reactions by ID below.</span>
              )}
            </p>
            {paper.abstract && (
              <details className="mt-3 text-sm">
                <summary className="cursor-pointer text-muted">Abstract</summary>
                <p className="mt-2 leading-relaxed">{paper.abstract}</p>
              </details>
            )}
          </section>

          <section>
            <h2 className="text-xl font-semibold tracking-tight">What does it show?</h2>
            <p className="mt-1 text-sm text-muted">
              {suggestions.length
                ? paper.title || paper.abstract
                  ? "Reactions whose genes or metabolites the title and abstract mention, best match first, plus any you added. Tick only what the paper itself shows."
                  : "The reactions you added. Tick only what the paper itself shows."
                : "We didn't find genes or metabolites from the map in the title or abstract. Add the reactions it's about by ID."}
            </p>
            <PaperStatements
              citation={`${paper.citation.kind === "pmid" ? "PMID:" : ""}${paper.citation.ref}`}
              suggestions={suggestions}
              signedIn={!!user}
              next={self}
            />
          </section>

          <section className="grid gap-6 sm:grid-cols-2">
            <form action="/contribute/paper" className="text-sm">
              <input type="hidden" name="ref" value={ref} />
              <label htmlFor="paper-add" className="mb-1 block font-medium">
                Add a reaction by ID
              </label>
              <div className="flex gap-2">
                <input id="paper-add" name="add" defaultValue={added.join(", ")} className={inputCls} placeholder="e.g. MAR04388" />
                <button className="rounded-lg border border-line px-3 py-2 hover:bg-surface">Add</button>
              </div>
              <p className="mt-1 text-faint">
                Find IDs with{" "}
                <Link className="link" href="/search">
                  search
                </Link>
                ; they&apos;re on each reaction page.
              </p>
            </form>
            <div className="text-sm">
              <p className="font-medium">Hand this to a co-author</p>
              <p className="mt-1 text-muted">Send them this page&apos;s link. They see the same suggestions and can file their own.</p>
              <p className="mt-2 break-all rounded-md border border-line bg-surface px-2 py-1.5 font-mono text-xs">{siteUrl() + self}</p>
            </div>
          </section>
        </div>
      )}
    </Container>
  );
}
