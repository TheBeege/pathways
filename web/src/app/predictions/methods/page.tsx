import type { Metadata } from "next";
import Link from "next/link";
import { Breadcrumbs, Card, Container } from "@/components/ui";
import { GAP_TYPES, type GapType } from "@/lib/domain";
import {
  METHODS,
  SCREENS,
  METRIC_LABELS,
  asPercent,
  countByMethod,
  listBenchmarks,
  type Benchmark,
  type Method,
  type Screen,
} from "@/lib/predictions";

export const metadata: Metadata = {
  title: "How the predictions are made",
  description:
    "Every method Pathways uses to guess what might fill a gap: what it does, which open data it uses, where it goes wrong, and how often it is right when tested against known answers.",
  alternates: { canonical: "/predictions/methods" },
};

export default async function MethodsPage() {
  const [counts, benchmarks] = await Promise.all([countByMethod(), listBenchmarks()]);
  const methods = Object.values(METHODS);

  return (
    <Container className="max-w-4xl py-10">
      <Breadcrumbs items={[{ href: "/predictions", label: "Predictions" }, { label: "How they're made" }]} />
      <h1 className="mt-4 text-3xl font-semibold tracking-tight">How the predictions are made</h1>
      <p className="mt-2 text-muted">
        Pathways guesses. It says so, every time. This page is the whole method behind each guess, because a suggestion
        you can&apos;t audit is worth nothing to a curator.
      </p>
      <Card className="mt-6 p-5 text-sm">
        <h2 className="font-semibold">The rules these guesses live under</h2>
        <ul className="mt-2 list-disc space-y-1 pl-5 text-muted">
          <li>A prediction is never a claim. It carries no evidence, no trust level and no vote.</li>
          <li>A gap stays open until a person files something the normal way, with a citation and peer review.</li>
          <li>Nothing predicted can reach Human-GEM or any other upstream database.</li>
          <li>Predictions are thrown away and rebuilt on every data sync, so a method&apos;s output is never stale.</li>
          <li>
            Each method is tested against answers we already know, and the numbers below are whatever the last test said
            — good or bad.
          </li>
        </ul>
      </Card>

      <div className="mt-10 space-y-10">
        {methods.map((m) => (
          <MethodCard
            key={m.id}
            m={m}
            count={counts[m.id]}
            benchmarks={benchmarks.filter((b) => b.method === m.id)}
          />
        ))}
      </div>

      <h2 className="mt-14 text-2xl font-semibold tracking-tight">What the guesses are screened against</h2>
      <p className="mt-2 text-muted">
        A screen suggests nothing of its own. It judges what the methods suggest, throws out or marks what cannot be
        right, and is measured on its own terms like everything else here.
      </p>
      <div className="mt-8 space-y-10">
        {Object.values(SCREENS).map((s) => (
          <ScreenCard key={s.id} s={s} benchmarks={benchmarks.filter((b) => b.method === s.id)} />
        ))}
      </div>
    </Container>
  );
}

function MethodCard({
  m,
  count,
  benchmarks,
}: {
  m: Method;
  count?: { total: number; gaps: number };
  benchmarks: Benchmark[];
}) {
  return (
    <section id={m.id} className="scroll-mt-24">
      <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
        <h2 className="text-2xl font-semibold tracking-tight">{m.title}</h2>
        <span className="text-sm text-muted">
          {count?.total
            ? `${count.total.toLocaleString("en-US")} suggestions on ${count.gaps.toLocaleString("en-US")} gaps`
            : "Not running yet"}
        </span>
      </div>
      <p className="mt-1 text-muted">{m.oneLiner}</p>

      <Card className="mt-4 divide-y divide-line">
        <Part title="What it does">{m.how}</Part>
        <Part title="Where it goes wrong">{m.limits}</Part>
        <Part title="How it&apos;s tested">{m.tested}</Part>
        <div className="p-5">
          <h3 className="text-sm font-semibold uppercase tracking-wide text-faint">How often it&apos;s right</h3>
          {benchmarks.length === 0 ? (
            <p className="mt-2 text-sm text-muted">Not measured yet. The numbers arrive with the next data sync.</p>
          ) : (
            <>
              <dl className="mt-3 grid gap-4 sm:grid-cols-2">
                {benchmarks.map((b) => (
                  <div key={b.metric}>
                    <dt className="text-sm text-muted" title={METRIC_LABELS[b.metric]?.help}>
                      {METRIC_LABELS[b.metric]?.label ?? b.metric}
                    </dt>
                    <dd className="text-xl font-semibold tabular-nums">{asPercent(Number(b.value))}</dd>
                    <dd className="text-xs text-faint">{b.detail}</dd>
                  </div>
                ))}
              </dl>
              <p className="mt-3 text-xs text-faint">
                Last measured {new Date(benchmarks[0].run_at).toISOString().slice(0, 10)}.
              </p>
            </>
          )}
        </div>
        <div className="p-5">
          <h3 className="text-sm font-semibold uppercase tracking-wide text-faint">Data it uses</h3>
          <ul className="mt-2 flex flex-wrap gap-x-6 gap-y-1 text-sm">
            {m.sources.map((s) => (
              <li key={s.name}>
                <a className="link" href={s.href} target="_blank" rel="noreferrer">
                  {s.name}
                </a>
                <span className="text-faint"> · {s.licence}</span>
              </li>
            ))}
          </ul>
          <p className="mt-3 text-sm text-muted">
            Fills:{" "}
            {m.gapTypes.map((t, i) => (
              <span key={t}>
                {i > 0 && ", "}
                <Link className="link" href={`/predictions?type=${t}`}>
                  {GAP_TYPES[t as GapType]?.label ?? t}
                </Link>
              </span>
            ))}
          </p>
        </div>
      </Card>
    </section>
  );
}

function Part({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div className="p-5">
      <h3 className="text-sm font-semibold uppercase tracking-wide text-faint">{title}</h3>
      <p className="mt-2 text-sm">{children}</p>
    </div>
  );
}

function ScreenCard({ s, benchmarks }: { s: Screen; benchmarks: Benchmark[] }) {
  return (
    <section id={s.id} className="scroll-mt-24">
      <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
        <h3 className="text-xl font-semibold tracking-tight">{s.title}</h3>
        <span className="text-sm text-muted">
          Applied to {s.applies.map((id) => METHODS[id]?.title ?? id).join(", ")}
        </span>
      </div>
      <p className="mt-1 text-muted">{s.oneLiner}</p>
      <Card className="mt-4 space-y-4 p-5 text-sm">
        <div>
          <h4 className="font-semibold">How it works</h4>
          <p className="mt-1 text-muted">{s.how}</p>
        </div>
        <div>
          <h4 className="font-semibold">Where it is wrong</h4>
          <p className="mt-1 text-muted">{s.limits}</p>
        </div>
        <div>
          <h4 className="font-semibold">How it is tested</h4>
          <p className="mt-1 text-muted">{s.tested}</p>
          {benchmarks.length > 0 ? (
            <dl className="mt-3 grid gap-3 sm:grid-cols-2">
              {benchmarks.map((b) => (
                <div key={b.metric} className="rounded-lg bg-surface p-3">
                  <dt className="font-medium" title={METRIC_LABELS[b.metric]?.help}>
                    {METRIC_LABELS[b.metric]?.label ?? b.metric}
                  </dt>
                  <dd className="mt-0.5 text-lg font-semibold">{asPercent(b.value)}</dd>
                  <dd className="mt-0.5 text-xs text-faint">{b.detail}</dd>
                </div>
              ))}
            </dl>
          ) : (
            <p className="mt-2 text-xs text-faint">Not measured yet: the numbers appear after the next data sync.</p>
          )}
        </div>
        <div>
          <h4 className="font-semibold">Data</h4>
          <ul className="mt-1 space-y-1 text-muted">
            {s.sources.map((src) => (
              <li key={src.name}>
                <a className="link" href={src.href} target="_blank" rel="noreferrer">
                  {src.name}
                </a>{" "}
                <span className="text-faint">({src.licence})</span>
              </li>
            ))}
          </ul>
        </div>
      </Card>
    </section>
  );
}
