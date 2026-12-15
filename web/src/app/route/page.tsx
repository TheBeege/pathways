import type { Metadata } from "next";
import Link from "next/link";
import { MoleculePicker } from "@/components/molecule-picker";
import { RouteDiagram, routeSummary } from "@/components/route-diagram";
import { Container } from "@/components/ui";
import { displayName } from "@/lib/abbreviations";
import { findRoutesBetween, resolveMolecule, type RouteAnswer } from "@/lib/routes";

export const metadata: Metadata = {
  title: "Find a route between two molecules",
  description: "How does the body get from one molecule to another? Shortest routes through human metabolism, step by step, with the enzymes for each step.",
  alternates: { canonical: "/route" },
};

const EXAMPLES: [string, string][] = [
  ["glucose", "L-lactate"],
  ["phenylalanine", "dopamine"],
  ["palmitate", "acetoacetate"],
  ["tryptophan", "serotonin"],
];

const param = (v: string | string[] | undefined) => (typeof v === "string" ? v.trim() : "");

export default async function RoutePage({ searchParams }: PageProps<"/route">) {
  const sp = await searchParams;
  const fromQ = param(sp.from);
  const toQ = param(sp.to);
  const [from, to] = await Promise.all([fromQ ? resolveMolecule(fromQ) : null, toQ ? resolveMolecule(toQ) : null]);
  const answer: RouteAnswer | null = from && to ? await findRoutesBetween(from.id, to.id) : null;
  const missing = [fromQ && !from && fromQ, toQ && !to && toQ].filter(Boolean) as string[];

  return (
    <Container className="max-w-4xl py-10">
      <h1 className="text-3xl font-semibold tracking-tight">Find a route between two molecules</h1>
      <p className="mt-2 max-w-3xl text-muted">
        How does the body get from one molecule to another? Pick a start and an end, and Pathways finds the shortest
        chains of reactions that connect them, with the enzymes for each step.
      </p>

      <form action="/route" method="get" className="mt-6 rounded-xl border border-line bg-white p-4 shadow-sm">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-start">
          <MoleculePicker key={`from-${from?.id ?? fromQ}`} name="from" label="From" initial={from} placeholder="e.g. glucose" />
          <span aria-hidden="true" className="hidden pt-9 text-xl text-faint sm:block">
            →
          </span>
          <MoleculePicker key={`to-${to?.id ?? toQ}`} name="to" label="To" initial={to} placeholder="e.g. lactate" />
          <button
            type="submit"
            className="rounded-lg bg-accent px-4 py-2.5 font-medium text-white hover:bg-accent-strong sm:mt-6"
          >
            Find routes
          </button>
        </div>
        <p className="mt-2 text-sm text-muted">
          Try:{" "}
          {EXAMPLES.map(([a, b], i) => (
            <span key={a}>
              {i > 0 && " · "}
              <Link className="link" href={`/route?from=${encodeURIComponent(a)}&to=${encodeURIComponent(b)}`}>
                {a} → {b}
              </Link>
            </span>
          ))}
        </p>
      </form>

      {missing.length > 0 && (
        <p role="alert" className="mt-6 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-900">
          No molecule matches {missing.map((m) => `“${m}”`).join(" or ")}. Pick one from the list as you type.
        </p>
      )}

      {answer && <Answer answer={answer} />}

      <section className="mt-12 max-w-3xl text-sm text-muted">
        <h2 className="text-base font-semibold text-ink">How routes are found</h2>
        <ul className="mt-2 list-disc space-y-1 pl-5">
          <li>
            The search walks the Human-GEM reaction network, one molecule to the next, and follows each reaction only in
            the directions it can run.
          </li>
          <li>
            It steps around helper molecules such as ATP, NADH, water and CoA. Otherwise every molecule would be two steps
            from every other, through ATP.
          </li>
          <li>
            Steps into busy molecules (such as glutamate, in hundreds of reactions) cost more than steps into specific
            ones. Steps on a pathway&apos;s main route, and steps backed by papers, cost less. Of all routes, the cheapest
            come first.
          </li>
          <li>
            Each molecule is paired with the one it turns into by comparing their chemical formulas. That is a guess,
            not real atom tracking, so long routes can take shortcuts no atom takes. Check each step.
          </li>
          <li>The same chemistry in another part of the cell isn&apos;t shown as a separate route.</li>
        </ul>
      </section>
    </Container>
  );
}

function Answer({ answer }: { answer: RouteAnswer }) {
  const from = displayName(answer.from.name).label;
  const to = displayName(answer.to.name).label;
  if (answer.problem) {
    return (
      <p role="status" className="mt-8 rounded-lg border border-line bg-surface px-4 py-3">
        {answer.problem}
      </p>
    );
  }
  return (
    <section aria-labelledby="routes-heading" className="mt-8">
      <h2 id="routes-heading" className="text-xl font-semibold">
        {answer.routes.length === 1 ? "1 route" : `${answer.routes.length} routes`} from {from} to {to}
      </h2>
      <div className="mt-4 space-y-6">
        {answer.routes.map((route, i) => (
          <article key={i} className="rounded-xl border border-line bg-white p-4 shadow-sm" aria-labelledby={`route-${i}`}>
            <header className="mb-4">
              <h3 id={`route-${i}`} className="font-semibold">
                {i === 0 ? "Best route" : `Route ${i + 1}`}: {routeSummary(route)}
              </h3>
              {route.orphans > 0 && (
                <p className="mt-1 text-sm text-gap-strong">
                  {route.orphans === 1 ? "1 step has" : `${route.orphans} steps have`} no known enzyme, a gap you could help
                  fill.
                </p>
              )}
              {route.pathways[0] && (
                <p className="mt-1 text-sm text-muted">
                  See it on the map:{" "}
                  {route.pathways.slice(0, 3).map((p, j) => (
                    <span key={p.id}>
                      {j > 0 && ", "}
                      <Link className="link" href={`/pathways/${p.id}`}>
                        {p.name}
                      </Link>
                    </span>
                  ))}
                </p>
              )}
            </header>
            {i === 0 ? (
              <RouteDiagram route={route} index={i} />
            ) : (
              // Alternatives start folded so the page stays short; the summary already says where they go.
              <details>
                <summary className="cursor-pointer text-sm font-medium text-accent">Show the {route.steps.length} steps</summary>
                <div className="mt-3">
                  <RouteDiagram route={route} index={i} />
                </div>
              </details>
            )}
          </article>
        ))}
      </div>
    </section>
  );
}
