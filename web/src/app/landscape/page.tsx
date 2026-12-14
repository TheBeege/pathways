import type { Metadata } from "next";
import Link from "next/link";
import { CAVEATS, SIGNALS, getLandscape, landscapeReady, getTrend, headline, isSignal, pct, share, type SignalKey } from "@/lib/landscape";
import { Container } from "@/components/ui";
import { LandscapePending } from "@/components/landscape-pending";
import {
  Caveats,
  ImportanceChart,
  KnowledgeBar,
  LevelDefinitions,
  LevelLegend,
  SignalTabs,
  TrendTable,
} from "@/components/landscape";

export const metadata: Metadata = {
  title: "Where human metabolism is still unknown",
  description:
    "A plain-language overview of which parts of human metabolism are well understood and which are not, for funders, research offices and policy makers.",
};

export default async function LandscapePage({ searchParams }: PageProps<"/landscape">) {
  const sp = await searchParams;
  if (!(await landscapeReady())) return <LandscapePending />;
  const [l, trend] = await Promise.all([getLandscape(), getTrend()]);
  const available = (k: SignalKey) => !SIGNALS[k].needs || l.loaded[SIGNALS[k].needs!];
  const requested = isSignal(sp.signal) ? sp.signal : null;
  const signal: SignalKey = requested && available(requested) ? requested : available("diseaseGenes") ? "diseaseGenes" : "linkedPathways";
  const t = l.totals;

  return (
    <Container className="py-10">
      <p className="text-sm font-medium text-accent-strong">For funders, research offices and policy makers</p>
      <h1 className="mt-1 text-3xl font-semibold tracking-tight sm:text-4xl">Where human metabolism is still unknown</h1>
      <p className="mt-4 max-w-3xl text-lg text-muted">{headline(t)}</p>
      <p className="mt-2 text-sm text-faint">
        Human-GEM {l.version ?? "version unknown"}
        {l.importedAt && `, imported ${l.importedAt}`}. Counts are of chemical steps (reactions) in metabolic pathways.
      </p>
      <div className="mt-5 flex flex-wrap gap-3 text-sm">
        <Link href="/landscape/brief" className="rounded-md bg-accent px-3.5 py-2 font-medium text-white hover:bg-accent-strong">
          Make a briefing
        </Link>
        <Link href="/landscape/compare" className="rounded-md border border-line px-3.5 py-2 hover:bg-surface">
          Compare a portfolio with the gaps
        </Link>
        <a href="/api/landscape?format=csv" className="rounded-md border border-line px-3.5 py-2 hover:bg-surface">
          Download figures (CSV)
        </a>
      </div>

      <section className="mt-10 rounded-xl border border-line p-5" aria-labelledby="whole">
        <h2 id="whole" className="sr-only">
          All of human metabolism
        </h2>
        <KnowledgeBar counts={t} height="h-6" label="All of human metabolism" />
        <LevelLegend className="mt-4" />
        <div className="mt-5">
          <LevelDefinitions />
        </div>
      </section>

      <section className="mt-12" aria-labelledby="areas">
        <h2 id="areas" className="text-2xl font-semibold tracking-tight">
          By area
        </h2>
        <p className="mt-1 max-w-3xl text-muted">
          Sorted by the share of steps with no known enzyme. Open an area for what it would take to close its gaps and who
          works on it.
        </p>
        <ul className="mt-6 divide-y divide-line rounded-xl border border-line">
          {l.areas.map((a) => (
            <li key={a.id}>
              <Link href={`/landscape/${a.id}`} className="grid gap-3 p-4 hover:bg-surface sm:grid-cols-[minmax(0,2fr)_minmax(0,3fr)] sm:gap-6">
                <div>
                  <div className="font-medium">{a.name}</div>
                  <div className="text-sm text-muted">{a.description}</div>
                </div>
                <div className="self-center">
                  <KnowledgeBar counts={a} label={a.name} />
                  <div className="mt-1.5 flex flex-wrap gap-x-4 text-xs tabular-nums text-muted">
                    <span>{a.reactions.toLocaleString("en-US")} steps</span>
                    <span className="font-medium text-gap-strong">
                      {a.no_enzyme.toLocaleString("en-US")} no known enzyme ({pct(a.no_enzyme, a.reactions)})
                    </span>
                    <span>
                      {a.no_paper.toLocaleString("en-US")} no paper cited ({pct(a.no_paper, a.reactions)})
                    </span>
                    {a.signals.diseaseGenes !== null && <span>{a.signals.diseaseGenes} disease-linked genes</span>}
                  </div>
                </div>
              </Link>
            </li>
          ))}
        </ul>
        {l.areas.some((a) => a.reactions < 30) && (
          <p className="mt-3 text-sm text-faint">
            Areas with few steps may look complete only because the data is thin there.
          </p>
        )}
      </section>

      <section id="importance" className="mt-14 scroll-mt-20" aria-labelledby="importance-h">
        <h2 id="importance-h" className="text-2xl font-semibold tracking-tight">
          How much it matters, against how little is known
        </h2>
        <p className="mt-1 max-w-3xl text-muted">
          Choose a measure of importance. Each one is shown on its own, so you can see what drives the picture. There is no
          hidden overall score.
        </p>
        <div className="mt-4">
          <SignalTabs current={signal} base="/landscape" available={available} />
        </div>
        <p className="mt-3 max-w-3xl text-sm text-muted">{SIGNALS[signal].description}</p>
        <div className="mt-4 rounded-xl border border-line p-3 sm:p-5">
          <ImportanceChart pathways={l.pathways} signal={signal} />
        </div>
        <details className="mt-4">
          <summary className="cursor-pointer text-sm font-medium text-accent-strong">Show the figures as a table</summary>
          <div className="mt-3 max-h-[28rem] overflow-auto">
            <table className="w-full text-left text-sm">
              <thead className="sticky top-0 bg-white text-muted">
                <tr className="border-b border-line">
                  <th className="py-2 pr-4 font-medium">Pathway</th>
                  <th className="py-2 pr-4 font-medium">Area</th>
                  <th className="py-2 pr-4 text-right font-medium">Steps</th>
                  <th className="py-2 pr-4 text-right font-medium">No known enzyme</th>
                  <th className="py-2 text-right font-medium">{SIGNALS[signal].axis}</th>
                </tr>
              </thead>
              <tbody>
                {[...l.pathways]
                  .sort((a, b) => share(b.no_enzyme, b.reactions) - share(a.no_enzyme, a.reactions))
                  .map((p) => (
                    <tr key={p.id} className="border-b border-line/70">
                      <td className="py-1.5 pr-4">
                        <Link href={`/pathways/${p.id}`}>{p.name}</Link>
                      </td>
                      <td className="py-1.5 pr-4 text-muted">{p.area.name}</td>
                      <td className="py-1.5 pr-4 text-right tabular-nums">{p.reactions}</td>
                      <td className="py-1.5 pr-4 text-right tabular-nums">
                        {p.no_enzyme} ({pct(p.no_enzyme, p.reactions)})
                      </td>
                      <td className="py-1.5 text-right tabular-nums">{SIGNALS[signal].value(p.signals) ?? "—"}</td>
                    </tr>
                  ))}
              </tbody>
            </table>
          </div>
        </details>
        {(!l.loaded.diseases || !l.loaded.publications) && (
          <p className="mt-4 text-sm text-faint">
            Disease links (UniProt) and research attention (NCBI) appear once the weekly data sync has imported them.
          </p>
        )}
      </section>

      <section className="mt-14" aria-labelledby="trend">
        <h2 id="trend" className="text-2xl font-semibold tracking-tight">
          Change over time
        </h2>
        <p className="mt-1 max-w-3xl text-muted">
          A snapshot is taken each time the data is updated. Changes marked as a new data release come partly from the
          upstream model, not only from new findings.
        </p>
        <div className="mt-4">
          <TrendTable points={trend} />
        </div>
      </section>

      <section className="mt-14 rounded-xl bg-surface p-5" aria-labelledby="read">
        <h2 id="read" className="font-semibold">
          How to read these numbers
        </h2>
        <div className="mt-3">
          <Caveats items={CAVEATS} />
        </div>
        <p className="mt-3 text-sm text-muted">
          Want the detail? Every figure links through to the steps behind it, and each step to its evidence. See the{" "}
          <Link href="/gaps">full list of gaps</Link> or the <Link href="/about">sources and method</Link>.
        </p>
      </section>
    </Container>
  );
}
