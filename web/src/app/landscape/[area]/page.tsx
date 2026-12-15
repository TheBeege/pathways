import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import {
  CAVEATS,
  LEVELS,
  WORK,
  WORK_ORDER,
  getAreaDetail,
  getClosedGaps,
  getLandscape,
  getTrend,
  headline,
  landscapeReady,
  pct,
  share,
} from "@/lib/landscape";
import { citationUrl, reactionTitle } from "@/lib/domain";
import { Breadcrumbs, Container } from "@/components/ui";
import { Caveats, KnowledgeBar, LevelLegend, TrendTable } from "@/components/landscape";
import { LandscapePending } from "@/components/landscape-pending";

export async function generateMetadata({ params }: PageProps<"/landscape/[area]">): Promise<Metadata> {
  const { area } = await params;
  const name = (await landscapeReady()) ? (await getLandscape()).areas.find((a) => a.id === area)?.name : undefined;
  return { title: `${name ?? area.replace(/-/g, " ")}: what is still unknown` };
}

export default async function AreaPage({ params }: PageProps<"/landscape/[area]">) {
  const { area: areaId } = await params;
  if (!(await landscapeReady())) return <LandscapePending />;
  const l = await getLandscape();
  const area = l.areas.find((a) => a.id === areaId);
  if (!area) notFound();
  const ids = area.pathways.map((p) => p.id);
  const [detail, trend, closed] = await Promise.all([getAreaDetail(ids), getTrend(ids), getClosedGaps(ids)]);
  const scope = `the ${area.name.toLowerCase()} area`;
  const quick = detail.work.literature.count + detail.work.curation.count + detail.work.sequence_search.count;

  return (
    <Container className="py-10">
      <Breadcrumbs items={[{ href: "/landscape", label: "Funding view" }, { label: area.name }]} />
      <h1 className="mt-3 text-3xl font-semibold tracking-tight">{area.name}</h1>
      <p className="mt-2 max-w-3xl text-lg text-muted">{area.description}</p>
      <p className="mt-4 max-w-3xl">{headline(area, scope)}</p>
      <div className="mt-4 flex flex-wrap gap-3 text-sm">
        <Link
          href={`/landscape/brief?area=${area.id}`}
          className="rounded-md bg-accent px-3.5 py-2 font-medium text-white hover:bg-accent-strong"
        >
          Make a briefing for this area
        </Link>
        <a href={`/api/landscape?format=csv&area=${area.id}`} className="rounded-md border border-line px-3.5 py-2 hover:bg-surface">
          Download figures (CSV)
        </a>
      </div>

      <section className="mt-8 rounded-xl border border-line p-5" aria-label="How well this area is understood">
        <KnowledgeBar counts={area} height="h-6" label={area.name} />
        <LevelLegend className="mt-4" />
      </section>

      <nav aria-label="On this page" className="mt-6 flex flex-wrap gap-x-4 gap-y-2 text-sm">
        <span className="text-faint">On this page:</span>
        {[
          ["work", "What it would take"],
          ...(detail.topGaps.length > 0 ? [["top", "Most connected unknowns"]] : []),
          ["diseases", "Linked diseases"],
          ["people", "Who works on this"],
          ["pathways", "Pathways"],
          ["trend", "Change over time"],
        ].map(([id, label]) => (
          <a key={id} href={`#${id}`} className="link">
            {label}
          </a>
        ))}
      </nav>

      <section className="mt-12" aria-labelledby="work">
        <h2 id="work" className="text-2xl font-semibold tracking-tight">
          What it would take to close the gaps
        </h2>
        <p className="mt-1 max-w-3xl text-muted">
          Each open step is sorted by the kind of work that usually closes it. Effort ranges are rough, based on how such gaps
          have been closed before, not on a study of each one.
          {quick > 0 &&
            ` About ${quick.toLocaleString("en-US")} of them may already have an answer somewhere in the literature or in databases.`}
        </p>
        <div className="mt-5 overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead className="text-muted">
              <tr className="border-b border-line">
                <th className="py-2 pr-4 font-medium">Kind of work</th>
                <th className="py-2 pr-4 font-medium">Typical effort</th>
                <th className="py-2 pr-4 text-right font-medium">Open steps</th>
                <th className="py-2 text-right font-medium">Someone working on it</th>
              </tr>
            </thead>
            <tbody>
              {WORK_ORDER.map((w) => (
                <tr key={w} className="border-b border-line/70 align-top">
                  <td className="py-3 pr-4">
                    <div className="font-medium">{WORK[w].label}</div>
                    <div className="max-w-xl text-muted">{WORK[w].description}</div>
                  </td>
                  <td className="py-3 pr-4 whitespace-nowrap">{WORK[w].effort}</td>
                  <td className="py-3 pr-4 text-right tabular-nums">{detail.work[w].count.toLocaleString("en-US")}</td>
                  <td className="py-3 text-right tabular-nums">{detail.work[w].inProgress.toLocaleString("en-US")}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p className="mt-2 text-xs text-faint">
          &ldquo;Someone working on it&rdquo; counts steps with a contribution waiting for review. A metabolite dead end can
          involve several steps, so it is counted once.
        </p>
      </section>

      {detail.topGaps.length > 0 && (
        <section className="mt-12" aria-labelledby="top">
          <h2 id="top" className="text-2xl font-semibold tracking-tight">
            The most connected unknown steps
          </h2>
          <p className="mt-1 max-w-3xl text-muted">
            Steps with no known enzyme, ordered by how many other steps share their metabolites. A missing enzyme in a busy
            part of the network leaves more of the map uncertain.
          </p>
          <ol className="mt-4 divide-y divide-line rounded-xl border border-line">
            {detail.topGaps.map((g) => (
              <li key={g.reaction_id} className="flex flex-wrap items-baseline justify-between gap-x-6 gap-y-1 p-3.5">
                <div className="min-w-0">
                  <Link href={`/reactions/${g.reaction_id}`} className="font-medium">
                    {reactionTitle(g.name, g.reaction_id)}
                  </Link>
                  <div className="text-sm text-muted">
                    {g.pathway_name} · connected to {g.neighbours} other steps
                    {g.in_progress > 0 && " · a contribution is under review"}
                  </div>
                </div>
                <span className="text-sm text-muted">
                  {WORK[g.work].label} ({WORK[g.work].effort})
                </span>
              </li>
            ))}
          </ol>
          <p className="mt-2 text-sm">
            <Link href={`/gaps?type=orphan_reaction${area.pathways.length === 1 ? `&pathway=${area.pathways[0].id}` : ""}`}>
              See every open gap
            </Link>
          </p>
        </section>
      )}

      <section className="mt-12" aria-labelledby="diseases">
        <h2 id="diseases" className="text-2xl font-semibold tracking-tight">
          Linked diseases
        </h2>
        {l.loaded.diseases ? (
          detail.diseases.length ? (
            <>
              <p className="mt-1 max-w-3xl text-muted">
                Diseases that UniProt links to genes doing steps in this area: {area.signals.diseaseGenes} of{" "}
                {area.signals.genes} genes, {area.signals.diseases} diseases in all. The most widely linked:
              </p>
              <ul className="mt-4 grid gap-2 text-sm sm:grid-cols-2">
                {detail.diseases.map((d) => (
                  <li key={d.disease} className="rounded-lg border border-line p-3">
                    <div className="font-medium">{d.disease}</div>
                    <div className="text-muted">
                      {d.genes.slice(0, 6).map((g, i) => (
                        <span key={g}>
                          {i > 0 && ", "}
                          <Link href={`/genes/${g}`}>{g}</Link>
                        </span>
                      ))}
                      {d.genes.length > 6 && ` and ${d.genes.length - 6} more`}
                    </div>
                  </li>
                ))}
              </ul>
            </>
          ) : (
            <p className="mt-1 text-muted">No genes in this area are linked to a disease in UniProt.</p>
          )
        ) : (
          <p className="mt-1 text-muted">Disease links appear once the weekly data sync has imported them from UniProt.</p>
        )}
      </section>

      <section className="mt-12" aria-labelledby="people">
        <h2 id="people" className="text-2xl font-semibold tracking-tight">
          Who works on this
        </h2>
        <p className="mt-1 max-w-3xl text-muted">
          Authors of the papers cited for steps in this area, and contributors whose additions here were accepted. Sorted by
          number of cited papers. This shows who has published nearby; it is not a ranking of researchers.
        </p>
        {detail.people.length > 0 ? (
          <div className="mt-4 overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead className="text-muted">
                <tr className="border-b border-line">
                  <th className="py-2 pr-4 font-medium">Author</th>
                  <th className="py-2 pr-4 font-medium">Most recent affiliation</th>
                  <th className="py-2 pr-4 text-right font-medium">Cited papers here</th>
                  <th className="py-2 text-right font-medium">Latest</th>
                </tr>
              </thead>
              <tbody>
                {detail.people.map((p) => (
                  <tr key={p.orcid ?? p.name} className="border-b border-line/70 align-top">
                    <td className="py-2 pr-4">
                      {p.orcid ? <a href={`https://orcid.org/${p.orcid}`}>{p.name}</a> : p.name}
                    </td>
                    <td className="max-w-md py-2 pr-4 text-muted">{p.affiliation ?? "—"}</td>
                    <td className="py-2 pr-4 text-right tabular-nums">{p.papers}</td>
                    <td className="py-2 text-right tabular-nums">{p.latest ?? "—"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            <p className="mt-2 text-xs text-faint">
              From {detail.citedPapers.toLocaleString("en-US")} cited papers with records in Europe PMC.
            </p>
          </div>
        ) : (
          <p className="mt-3 text-muted">
            {l.loaded.papers
              ? "No cited papers in this area have author records yet."
              : "Author records appear once the weekly data sync has fetched them from Europe PMC."}
          </p>
        )}
        {detail.contributors.length > 0 && (
          <p className="mt-4 text-sm">
            Pathways contributors here:{" "}
            {detail.contributors.map((c, i) => (
              <span key={c.id}>
                {i > 0 && ", "}
                <Link href={`/contributors/${encodeURIComponent(c.id)}`}>{c.name}</Link> ({c.accepted} accepted)
              </span>
            ))}
          </p>
        )}
      </section>

      <section className="mt-12" aria-labelledby="pathways">
        <h2 id="pathways" className="text-2xl font-semibold tracking-tight">
          Pathways in this area
        </h2>
        <ul className="mt-4 divide-y divide-line rounded-xl border border-line">
          {[...area.pathways]
            .sort(
              (a, b) =>
                Number(b.reactions >= 5) - Number(a.reactions >= 5) ||
                share(b.no_enzyme, b.reactions) - share(a.no_enzyme, a.reactions),
            )
            .map((p) => (
              <li key={p.id} id={`pathway-${p.id}`} className="grid scroll-mt-24 gap-2 p-3.5 sm:grid-cols-[minmax(0,2fr)_minmax(0,3fr)] sm:gap-6">
                <Link href={`/pathways/${p.id}`} className="font-medium">
                  {p.name}
                </Link>
                <div>
                  <KnowledgeBar counts={p} height="h-2.5" label={p.name} />
                  <div className="mt-1 text-xs tabular-nums text-muted">
                    {p.reactions} steps · {p.no_enzyme} {LEVELS.no_enzyme.short.toLowerCase()} ({pct(p.no_enzyme, p.reactions)})
                    {p.signals.diseaseGenes !== null && ` · ${p.signals.diseaseGenes} disease-linked genes`}
                    {` · shares metabolites with ${p.signals.linkedPathways} pathways`}
                  </div>
                </div>
              </li>
            ))}
        </ul>
      </section>

      <section className="mt-12" aria-labelledby="trend">
        <h2 id="trend" className="text-2xl font-semibold tracking-tight">
          Change over time
        </h2>
        <div className="mt-4">
          <TrendTable points={trend} />
        </div>
        {closed.length > 0 && (
          <>
            <h3 className="mt-6 font-semibold">Enzymes found through Pathways</h3>
            <ul className="mt-2 space-y-1.5 text-sm">
              {closed.map((c) => (
                <li key={c.id}>
                  {c.closed_on && <span className="tabular-nums text-muted">{c.closed_on}: </span>}
                  <Link href={`/reactions/${c.reaction_id}`}>{reactionTitle(c.reaction_name, c.reaction_id)}</Link> →{" "}
                  {c.gene}
                  {c.citation && (
                    <>
                      {" "}
                      (<a href={citationUrl(c.citation_kind, c.citation)}>source</a>)
                    </>
                  )}
                </li>
              ))}
            </ul>
          </>
        )}
      </section>

      <section className="mt-12 rounded-xl bg-surface p-5" aria-labelledby="read">
        <h2 id="read" className="font-semibold">
          How to read these numbers
        </h2>
        <div className="mt-3">
          <Caveats items={CAVEATS} />
        </div>
      </section>
    </Container>
  );
}
