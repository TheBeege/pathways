import type { Metadata } from "next";
import Link from "next/link";
import { search, type SearchHit } from "@/lib/data";
import { Container } from "@/components/ui";
import { SearchBox } from "@/components/search-box";

export const metadata: Metadata = { title: "Search" };

const GROUPS: [SearchHit["type"], string][] = [
  ["pathway", "Pathways"],
  ["gene", "Genes"],
  ["molecule", "Metabolites"],
  ["reaction", "Reactions"],
];

const hasExact = (hits: SearchHit[], type: SearchHit["type"]) => hits.some((h) => h.type === type && h.exact);

export default async function SearchPage({ searchParams }: PageProps<"/search">) {
  const sp = await searchParams;
  const q = typeof sp.q === "string" ? sp.q : "";
  const hits = await search(q, 25);
  return (
    <Container className="max-w-4xl py-10">
      <h1 className="text-3xl font-semibold tracking-tight">{q ? `Results for “${q}”` : "Search"}</h1>
      <div className="mt-6">
        <SearchBox large initial={q} key={q} />
      </div>
      {q && hits.length === 0 && (
        <p className="mt-8 text-muted">
          Nothing matched. Try a common name (glucose), a gene symbol (HK1), an EC number (2.7.1.1), a UniProt accession or a ChEBI,
          HMDB or KEGG ID.
        </p>
      )}
      <div className="mt-8 space-y-8">
        {/* The kind of thing the query names exactly (e.g. the metabolite "L-lactate") comes first. */}
        {[...GROUPS].sort(([a], [b]) => Number(hasExact(hits, b)) - Number(hasExact(hits, a))).map(([type, label]) => {
          const list = hits.filter((h) => h.type === type);
          if (!list.length) return null;
          return (
            <section key={type}>
              <h2 className="mb-2 text-sm font-semibold uppercase tracking-wide text-faint">{label}</h2>
              <ul className="divide-y divide-line rounded-xl border border-line">
                {list.map((h) => (
                  <li key={h.id}>
                    <Link href={h.href} className="flex items-baseline justify-between gap-4 px-4 py-3 hover:bg-surface">
                      <span className="font-medium">{h.label}</span>
                      <span className="truncate text-sm text-faint">{h.detail}</span>
                    </Link>
                  </li>
                ))}
              </ul>
            </section>
          );
        })}
      </div>
    </Container>
  );
}
