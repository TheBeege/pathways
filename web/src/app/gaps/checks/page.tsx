import type { Metadata } from "next";
import Link from "next/link";
import { Breadcrumbs, Card, Container } from "@/components/ui";
import { COMPARTMENT_NAMES, GAP_TYPES, type GapType } from "@/lib/domain";
import {
  CHECK_LABELS,
  LEFT_OUT_REASONS,
  countByCheck,
  listDeadEndClusters,
  listLeftOut,
  type DeadEndCluster,
  type LeftOutSummary,
} from "@/lib/quality";

export const metadata: Metadata = {
  title: "Model checks",
  description: "Dead ends in the human metabolic model, grouped into connected clusters so one root cause reads as one problem.",
};

export default async function ChecksPage() {
  const [{ clusters, totalReactions, totalClusters, version }, counts, leftOut] = await Promise.all([
    listDeadEndClusters({ minSize: 2, limit: 40 }),
    countByCheck(),
    listLeftOut(),
  ]);
  const singles = totalClusters - clusters.length;

  return (
    <Container className="py-10">
      <Breadcrumbs items={[{ href: "/gaps", label: "Open gaps" }, { label: "Model checks" }]} />
      <h1 className="mt-4 text-3xl font-semibold tracking-tight">Model checks</h1>
      <p className="mt-2 max-w-3xl text-muted">
        Human-GEM runs automatic checks on every change to the model, including{" "}
        <a className="link" href="https://github.com/Devlin-Moyer/macaw" target="_blank" rel="noreferrer">
          MACAW
        </a>{" "}
        (Moyer et al., Genome Biology 2025). A <em>dead end</em> is a reaction that can&apos;t carry a steady flow because one of
        its metabolites can only be made, or only be used up. One missing step often strands a whole chain of reactions, so
        we group dead ends that share metabolites. Fix the root of a cluster and the whole cluster usually clears.
      </p>

      {totalReactions === 0 ? (
        <p className="mt-8 text-muted">The model checks haven&apos;t been imported yet. They arrive with the next data sync.</p>
      ) : (
        <>
          <dl className="mt-6 flex flex-wrap gap-x-8 gap-y-3 text-sm">
            <div>
              <dt className="text-faint">Dead-end reactions</dt>
              <dd className="text-xl font-semibold">{totalReactions.toLocaleString("en-US")}</dd>
            </div>
            <div>
              <dt className="text-faint">Connected clusters</dt>
              <dd className="text-xl font-semibold">{totalClusters.toLocaleString("en-US")}</dd>
            </div>
            {Object.entries(counts)
              .filter(([k]) => k !== "dead_end")
              .map(([k, n]) => (
                <div key={k}>
                  <dt className="text-faint" title={CHECK_LABELS[k]?.help}>
                    {CHECK_LABELS[k]?.label ?? k}
                  </dt>
                  <dd className="text-xl font-semibold">{n.toLocaleString("en-US")}</dd>
                </div>
              ))}
          </dl>
          <p className="mt-2 text-xs text-faint">
            From Human-GEM {version ?? ""}&apos;s own QC results. Showing the {clusters.length} largest clusters
            {singles > 0 ? `; ${singles.toLocaleString("en-US")} more are single reactions, shown on each reaction's page.` : "."}
          </p>

          <ol className="mt-8 space-y-4">
            {clusters.slice(0, SHOWN).map((c) => (
              <ClusterCard key={c.id} c={c} />
            ))}
          </ol>
          {clusters.length > SHOWN && (
            <details className="mt-4">
              <summary className="cursor-pointer text-sm font-medium text-accent">
                Show the other {clusters.length - SHOWN} clusters
              </summary>
              <ol className="mt-4 space-y-4">
                {clusters.slice(SHOWN).map((c) => (
                  <ClusterCard key={c.id} c={c} />
                ))}
              </ol>
            </details>
          )}
        </>
      )}

      {leftOut.length > 0 && <LeftOut groups={leftOut} />}
    </Container>
  );
}

function LeftOut({ groups }: { groups: LeftOutSummary[] }) {
  const total = groups.reduce((a, g) => a + g.total, 0);
  return (
    <section id="left-out" className="mt-12 scroll-mt-24">
      <h2 className="text-2xl font-semibold tracking-tight">Left off the gap list</h2>
      <p className="mt-2 max-w-3xl text-muted">
        Some things the gap rules would flag are quirks of how the model is built, not missing knowledge. We keep{" "}
        {total.toLocaleString("en-US")} of them off the gap list so contributors don&apos;t spend time on them. Each
        reaction&apos;s page still says why. If one of these is a real gap, use &ldquo;Report a problem&rdquo; on its page.
      </p>
      <ul className="mt-6 space-y-4">
        {groups.map((g) => (
          <li key={g.reason}>
            <Card className="p-5">
              <div className="flex flex-wrap items-baseline justify-between gap-2">
                <h3 className="text-lg font-semibold">{LEFT_OUT_REASONS[g.reason].label}</h3>
                <span className="text-sm text-muted">
                  {Object.entries(g.byType)
                    .map(([t, n]) => `${n.toLocaleString("en-US")} ${(GAP_TYPES[t as GapType]?.label ?? t).toLowerCase()}`)
                    .join(" · ")}
                </span>
              </div>
              <p className="mt-2 max-w-3xl text-sm">{LEFT_OUT_REASONS[g.reason].help}</p>
              {g.examples.length > 0 && (
                <p className="mt-2 text-sm">
                  <span className="text-muted">For example: </span>
                  {g.examples.map((e, i) => (
                    <span key={`${e.reaction_id}${e.molecule_id}${e.compartment_id}`}>
                      {i > 0 && ", "}
                      <Link className="link" href={e.reaction_id ? `/reactions/${e.reaction_id}` : `/molecules/${e.molecule_id}`}>
                        {e.reaction_id && /^MAR\d+$/.test(e.name) ? e.reaction_id : e.name}
                      </Link>
                      {e.compartment_id && (
                        <span className="text-faint"> ({(COMPARTMENT_NAMES[e.compartment_id] ?? e.compartment_id).toLowerCase()})</span>
                      )}
                    </span>
                  ))}
                </p>
              )}
            </Card>
          </li>
        ))}
      </ul>
    </section>
  );
}

/** The ten largest clusters show at once; the rest wait behind "Show the other clusters". */
const SHOWN = 10;

function ClusterCard({ c }: { c: DeadEndCluster }) {
  return (
    <li>
      <Card className="p-5">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <h2 className="text-lg font-semibold">
            {c.pathways[0] ? (
              <Link className="hover:underline" href={`/pathways/${c.pathways[0].id}`}>
                {c.pathways[0].name}
              </Link>
            ) : (
              `Cluster ${c.id}`
            )}
            {c.pathways.length > 1 && (
              <span className="ml-2 text-sm font-normal text-muted">
                and {c.pathways.slice(1, 3).map((p) => p.name).join(", ")}
                {c.pathways.length > 3 ? ` and ${c.pathways.length - 3} more` : ""}
              </span>
            )}
          </h2>
          <span className="text-sm text-muted">{c.size} reactions stuck</span>
        </div>
        {c.metabolites.length > 0 && (
          <p className="mt-2 text-sm">
            <span className="text-muted">Stuck at: </span>
            {c.metabolites.slice(0, 8).map((m, i) => (
              <span key={`${m.id}${m.compartment}`}>
                {i > 0 && ", "}
                <Link className="link" href={`/molecules/${m.id}`}>
                  {m.name}
                </Link>
                <span className="text-faint"> ({(COMPARTMENT_NAMES[m.compartment] ?? m.compartment).toLowerCase()})</span>
              </span>
            ))}
            {c.metabolites.length > 8 && <span className="text-faint"> and {c.metabolites.length - 8} more</span>}
          </p>
        )}
        <details className="mt-3 text-sm">
          <summary className="cursor-pointer text-muted">Reactions in this cluster</summary>
          <ul className="mt-2 grid gap-1 sm:grid-cols-2">
            {c.reactions.map((r) => (
              <li key={r.id}>
                <Link className="link" href={`/reactions/${r.id}`}>
                  {/^MAR\d+$/.test(r.name) ? r.id : r.name}
                </Link>
              </li>
            ))}
          </ul>
        </details>
      </Card>
    </li>
  );
}
