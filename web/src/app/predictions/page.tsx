import type { Metadata } from "next";
import Link from "next/link";
import { PredictionRow } from "@/components/predictions";
import { Breadcrumbs, Card, Container, Pagination, Stat } from "@/components/ui";
import { GAP_TYPES, type GapType } from "@/lib/domain";
import { getUser } from "@/lib/auth";
import { forecastInfo } from "@/lib/forecasts";
import { METHODS, asPercent, countByMethod, listBenchmarks, listPredictions } from "@/lib/predictions";

export const metadata: Metadata = {
  title: "Predictions",
  description:
    "What Pathways' own methods guess might fill each gap, kept apart from anything a person has decided, with the reasoning and the measured accuracy of every method.",
  alternates: { canonical: "/predictions" },
};

const PAGE_SIZE = 25;

export default async function PredictionsPage({ searchParams }: PageProps<"/predictions">) {
  const sp = await searchParams;
  const method = typeof sp.method === "string" && METHODS[sp.method] ? sp.method : undefined;
  const gapType = typeof sp.type === "string" && GAP_TYPES[sp.type as GapType] ? sp.type : undefined;
  const page = Math.max(1, Number(typeof sp.page === "string" ? sp.page : 1) || 1);

  const [{ rows, total }, counts, benchmarks] = await Promise.all([
    listPredictions({ method, gapType, limit: PAGE_SIZE, offset: (page - 1) * PAGE_SIZE }),
    countByMethod(),
    listBenchmarks(),
  ]);
  const user = await getUser();
  const forecast = { info: await forecastInfo(rows, user), signedIn: !!user };
  const live = Object.keys(METHODS).filter((id) => counts[id]?.total);
  const hitRate = benchmarks.find((b) => b.method === (method ?? live[0]) && b.metric === "hit_rate");
  const href = (next: Record<string, string | undefined>) => {
    const p = new URLSearchParams();
    const merged = { method, type: gapType, ...next };
    for (const [k, v] of Object.entries(merged)) if (v) p.set(k, v);
    const s = p.toString();
    return `/predictions${s ? `?${s}` : ""}`;
  };

  return (
    <Container className="py-10">
      <Breadcrumbs items={[{ href: "/gaps", label: "Open gaps" }, { label: "Predictions" }]} />
      <h1 className="mt-4 text-3xl font-semibold tracking-tight">Predictions</h1>
      <p className="mt-2 max-w-3xl text-muted">
        Guesses, clearly labelled as guesses. Pathways runs a few methods over the open gaps and suggests what might fill
        them. None of this is evidence: no person has checked any of it, nothing here closes a gap, nothing here can be
        cited, and nothing here goes upstream to Human-GEM. It is a shortlist for a curator, nothing more. Every method
        is measured against answers we already know, and{" "}
        <Link className="link" href="/predictions/methods">
          those numbers are published
        </Link>
        .
      </p>
      <p className="mt-2 max-w-3xl text-sm text-muted">
        Think a method got one right, or wrong? The{" "}
        <Link className="link" href="/forecasts">
          forecast game
        </Link>{" "}
        lets you stake game points on whether curators will accept it. It is a game: its points are separate from
        contributor credit and decide nothing.
      </p>

      {total === 0 ? (
        <p className="mt-8 text-muted">
          No predictions have been generated yet. They arrive with the next data sync.
        </p>
      ) : (
        <>
          <Card className="mt-6 flex flex-wrap gap-x-10 gap-y-4 p-5">
            <Stat value={total} label={method ? "Predictions from this method" : "Predictions"} />
            <Stat
              value={Object.values(counts).reduce((a, c) => a + c.gaps, 0)}
              label="Gaps with at least one"
              hint="Out of the open gaps"
            />
            <Stat value={live.length} label="Methods running" />
            {hitRate && (
              <Stat
                value={asPercent(Number(hitRate.value))}
                label="Hit rate when tested"
                hint={`Over ${hitRate.sample.toLocaleString("en-US")} cases whose answer we know`}
              />
            )}
          </Card>

          <div className="mt-6 flex flex-wrap items-center gap-2 text-sm">
            <span className="text-faint">Method:</span>
            <FilterChip href={href({ method: undefined, page: undefined })} active={!method}>
              All
            </FilterChip>
            {live.map((id) => (
              <FilterChip key={id} href={href({ method: id, page: undefined })} active={method === id}>
                {METHODS[id].title} ({counts[id].total.toLocaleString("en-US")})
              </FilterChip>
            ))}
          </div>

          <ul className="mt-6 space-y-3">
            {rows.map((p) => (
              <PredictionRow key={p.id} p={p} showGap forecast={forecast} />
            ))}
          </ul>
          <Pagination page={page} pageSize={PAGE_SIZE} total={total} href={(p) => href({ page: String(p) })} />
        </>
      )}
    </Container>
  );
}

function FilterChip({ href, active, children }: { href: string; active: boolean; children: React.ReactNode }) {
  return (
    <Link
      href={href}
      aria-current={active ? "true" : undefined}
      className={`rounded-full border px-3 py-1 ${
        active ? "border-accent bg-accent/10 font-medium text-accent" : "border-line text-muted hover:border-accent/50 hover:text-ink"
      }`}
    >
      {children}
    </Link>
  );
}
