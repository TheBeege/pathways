import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { CiteThis } from "@/components/cite-this";
import { Follow } from "@/components/follow";
import { dataVersion } from "@/lib/export";
import { siteUrl } from "@/lib/site";
import { diseaseLinkedGenes, getPathway, getPathwayCredit, getPathwayDeadEnds, getPathwayReactions, listGaps } from "@/lib/data";
import { pathwayClosedGaps } from "@/lib/credit";
import { DEFAULT_STATUS } from "@/lib/gap-filters";
import { GAP_TYPES, blocksCompleteness, reactionTitle, type GapType } from "@/lib/domain";
import { PathwayMap } from "@/components/pathway-map";
import { getUser, isOrcid } from "@/lib/auth";
import { getLayout } from "@/lib/layouts";
import { pathwayFlowNeighbours, pathwayMapExits, type FlowNeighbour } from "@/lib/flow";
import { isCurator } from "@/lib/domain";
import { ReactionTable } from "@/components/reaction-table";
import { PathwaySummaryBlock } from "@/components/pathway-summary";
import { getMainRoute, getPathwaySummaries, listSummaryProposals } from "@/lib/summaries";
import { TrustSummary } from "@/components/trust";
import { listTissues } from "@/lib/tissue";
import { Breadcrumbs, Completeness, Container, GapBadge, Section, Stat } from "@/components/ui";

export async function generateMetadata({ params }: PageProps<"/pathways/[id]">): Promise<Metadata> {
  const p = await getPathway((await params).id);
  if (!p) return { title: "Pathway not found" };
  const summary = (await getPathwaySummaries(p.id))[0]?.text.split(/\n\n/)[0];
  const description =
    summary && summary.length <= 300
      ? summary
      : `${p.name} in human metabolism: every reaction, enzyme and metabolite on an interactive map, with the evidence and the open gaps.`;
  return { title: p.name, description, openGraph: { title: p.name, description }, alternates: { canonical: `/pathways/${p.id}` } };
}

export default async function PathwayPage({ params }: PageProps<"/pathways/[id]">) {
  const { id } = await params;
  const pathway = await getPathway(id);
  if (!pathway) notFound();
  const [reactions, deadEnds, layout, user, flow, credit, version, summaries, mainRoute, proposals, tissues] = await Promise.all([
    getPathwayReactions(id),
    getPathwayDeadEnds(id),
    getLayout(id),
    getUser(),
    pathway.kind === "metabolic" ? pathwayFlowNeighbours(id).catch(() => null) : null,
    getPathwayCredit(id),
    dataVersion(),
    getPathwaySummaries(id),
    getMainRoute(id),
    listSummaryProposals({ status: "open", pathwayId: id, limit: 50 }),
    listTissues().catch(() => [] as string[]),
  ]);

  const genes = new Set(reactions.flatMap((r) => r.genes.map((g) => g.id)));
  const [diseaseGenes, exits, closedGaps, openGaps, goodGaps] = await Promise.all([
    diseaseLinkedGenes([...genes]),
    flow ? pathwayMapExits(id, flow).catch(() => []) : [],
    pathwayClosedGaps(id),
    listGaps({ selected: { status: DEFAULT_STATUS }, pathway: id }, { pageSize: 1, groupSimilar: false }).then((g) => g.total),
    listGaps({ selected: { status: DEFAULT_STATUS, ease: ["good"] }, pathway: id }, { pageSize: 1, groupSimilar: false }).then((g) => g.total),
  ]);
  const diseaseReactions = reactions.filter((r) => r.genes.some((g) => diseaseGenes.has(g.id)));
  const molecules = new Set(reactions.flatMap((r) => r.participants.map((p) => p.molecule_id)));
  const gapReactions = reactions.filter((r) => r.gaps.length > 0);
  const incomplete = reactions.filter((r) => r.gaps.some(blocksCompleteness));
  // Reactions whose only gap is a missing paper. They don't lower completeness, which otherwise
  // reads as a contradiction ("95% complete" beside "28 open gaps").
  const citationOnly = gapReactions.filter((r) => r.gaps.every((g) => g === "unsupported_reaction")).length;
  const byType = (t: GapType) => reactions.filter((r) => r.gaps.includes(t));
  const orphans = byType("orphan_reaction");
  const unmapped = byType("unmapped_reaction");
  const unsupported = byType("unsupported_reaction");

  return (
    <Container className="py-8">
      <Breadcrumbs items={[{ href: "/pathways", label: "Pathways" }, { href: `/pathways?type=${encodeURIComponent(pathway.category.id)}`, label: pathway.category.name }, { label: pathway.name }]} />
      <div className="mt-4 flex flex-wrap items-end justify-between gap-6">
        <div>
          <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
            <h1 className="text-3xl font-semibold tracking-tight">{pathway.name}</h1>
            <Follow kind="pathway" id={pathway.id} path={`/pathways/${pathway.id}`} />
          </div>
          <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-sm text-muted">
            <Completeness total={reactions.length} gaps={incomplete.length} />
            {diseaseReactions.length > 0 && (
              <>
                <span>·</span>
                <span data-testid="disease-reactions">
                  {diseaseReactions.length} {diseaseReactions.length === 1 ? "reaction has an enzyme" : "reactions have enzymes"} linked to a disease
                </span>
              </>
            )}
            <span>·</span>
            <span>
              Source:{" "}
              <a className="link" href="https://github.com/SysBioChalmers/Human-GEM">
                Human-GEM
              </a>
            </span>
            <span>·</span>
            <span>
              Download{" "}
              <a className="link" href={`/api/pathways/${id}?format=tsv`} download>
                TSV
              </a>{" "}
              <a className="link" href={`/api/pathways/${id}?format=sbml`} download>
                SBML
              </a>{" "}
              <a className="link" href={`/api/pathways/${id}`}>
                JSON
              </a>
            </span>
            <span>·</span>
            <a className="link" href="#cite">
              Cite
            </a>
            {credit.lastChanged && (
              <>
                <span>·</span>
                <span data-testid="last-changed">
                  Last changed <time dateTime={credit.lastChanged}>{formatDate(credit.lastChanged)}</time>
                  {credit.lastChangedBy && <> by {credit.lastChangedBy}</>}
                </span>
              </>
            )}
          </div>
        </div>
        <div className="grid grid-cols-4 gap-6">
          <Stat value={reactions.length} label="reactions" />
          <Stat value={molecules.size} label="metabolites" />
          <Stat value={genes.size} label="genes" />
          <Stat
            value={gapReactions.length + deadEnds.length}
            label="open gaps"
            hint={citationOnly ? `${citationOnly} only need a citation` : undefined}
          />
        </div>
      </div>

      <div className="mt-6">
        <PathwaySummaryBlock
          pathwayId={id}
          pathwayName={pathway.name}
          summaries={summaries}
          signedIn={!!user}
          pendingProposals={proposals.length}
        />
      </div>

      <div className="mt-8">
        <PathwayMap
          pathwayId={id}
          reactions={reactions}
          deadEnds={deadEnds as never}
          layout={layout?.positions ?? null}
          layoutBy={layout?.updated_by_name ?? null}
          canEditLayout={isCurator(user?.role)}
          mainRoute={mainRoute}
          canEditRoute={isCurator(user?.role)}
          diseaseReactionIds={diseaseReactions.map((r) => r.id)}
          tissues={tissues}
          exits={exits}
        />
      </div>

      <div className="mt-12">
        <Section
          title="Open gaps"
          count={gapReactions.length + deadEnds.length}
          id="gaps"
          action={
            <Link className="link text-sm" href={`/gaps?pathway=${id}`}>
              See them on the gap board
            </Link>
          }
        >
          {gapReactions.length + deadEnds.length === 0 ? (
            <p className="text-sm text-muted">No known gaps in this pathway.</p>
          ) : (
            <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
              {(
                [
                  ["orphan_reaction", orphans.map((r) => ({ key: r.id, label: reactionTitle(r.name, r.id, r.participants), href: `/reactions/${r.id}#contribute` }))],
                  ["dead_end_metabolite", deadEnds.map((d) => ({ key: `${d.molecule_id}-${d.compartment_id}`, label: d.name as string, href: `/molecules/${d.molecule_id}#contribute` }))],
                  ["unmapped_reaction", unmapped.map((r) => ({ key: r.id, label: reactionTitle(r.name, r.id, r.participants), href: `/reactions/${r.id}#contribute` }))],
                  ["unsupported_reaction", unsupported.map((r) => ({ key: r.id, label: reactionTitle(r.name, r.id, r.participants), href: `/reactions/${r.id}#contribute` }))],
                ] as const
              ).map(([t, list]) => (
                <div key={t} className={`min-w-0 rounded-xl border p-4 ${list.length ? "border-gap/30 bg-gap-soft/30" : "border-line"}`}>
                  <div className="flex items-center justify-between gap-2">
                    <GapBadge type={t} size="md" />
                    <span className="text-lg font-semibold tabular-nums">{list.length}</span>
                  </div>
                  <p className="mt-2 text-xs text-muted">{GAP_TYPES[t].description}</p>
                  {list.length > 0 && (
                    <ul className="mt-3 space-y-2 text-sm">
                      {list.slice(0, 5).map((it) => (
                        <li key={it.key} className="truncate">
                          <Link className="link" href={it.href}>
                            {it.label}
                          </Link>
                        </li>
                      ))}
                      {list.length > 5 && (
                        <li>
                          <Link className="text-faint hover:underline" href={`/gaps?pathway=${id}&type=${t}`}>
                            and {list.length - 5} more
                          </Link>
                        </li>
                      )}
                    </ul>
                  )}
                </div>
              ))}
            </div>
          )}
        </Section>
      </div>

      {reactions.some((r) => r.trust) && (
        <div className="mt-12">
          <Section title="How sure are we?" id="trust">
            <TrustSummary reactions={reactions} />
          </Section>
        </div>
      )}

      {flow && (flow.fedBy.length > 0 || flow.feeds.length > 0) && (
        <div className="mt-12">
          <Section
            title="How it connects"
            id="connections"
            action={
              <Link className="link text-sm" href="/map/flow">
                See it on the flow map
              </Link>
            }
          >
            <p className="mb-4 max-w-3xl text-sm text-muted">
              Pathways that make something this one uses, and pathways that use something this one makes. Cofactors
              such as ATP and water are left out.
            </p>
            <div className="grid gap-6 sm:grid-cols-2">
              <NeighbourList title="Fed by" items={flow.fedBy} empty="No strong inputs from other pathways." />
              <NeighbourList title="Feeds" items={flow.feeds} empty="No strong outputs to other pathways." />
            </div>
          </Section>
        </div>
      )}

      <div className="mt-12">
        <Section
          title="People who improved this pathway"
          count={credit.contributors.length}
          id="credit"
          action={
            <Link className="link text-sm" href={`/leaderboard?pathway=${encodeURIComponent(id)}`}>
              Leaderboard for this pathway
            </Link>
          }
        >
          <CommunityProgress pathwayId={id} closed={closedGaps} open={openGaps} good={goodGaps} />
          {credit.contributors.length === 0 ? (
            <p className="text-sm text-muted">
              Nobody has improved this pathway yet. Fill one of its gaps above and your name shows up here.
            </p>
          ) : (
            <ul className="grid gap-x-6 gap-y-2 text-sm sm:grid-cols-2 lg:grid-cols-3">
              {credit.contributors.map((c) => (
                <li key={c.id} className="min-w-0">
                  <Link className="link font-medium" href={`/contributors/${encodeURIComponent(c.id)}`}>
                    {c.name}
                  </Link>
                  {isOrcid(c.id) && (
                    <a className="ml-2 text-xs text-muted hover:underline" href={`https://orcid.org/${c.id}`} aria-label={`${c.name} on ORCID`}>
                      ORCID {c.id}
                    </a>
                  )}
                  <div className="text-xs text-muted">
                    {c.accepted} accepted {c.accepted === 1 ? "change" : "changes"}, latest {formatDate(c.last)}
                  </div>
                </li>
              ))}
            </ul>
          )}
        </Section>
      </div>

      <div className="mt-12">
        <Section title="Reactions" count={reactions.length} id="reactions">
          <ReactionTable reactions={reactions} />
        </Section>
      </div>

      <div className="mt-12 max-w-3xl">
        <Section title="Cite this pathway" id="cite">
          <CiteThis
            target={{ kind: "pathway", name: pathway.name, id: pathway.id, url: `${siteUrl()}/pathways/${pathway.id}`, version: version.label }}
          />
        </Section>
      </div>
    </Container>
  );
}

function CommunityProgress({ pathwayId, closed, open, good }: { pathwayId: string; closed: number; open: number; good: number }) {
  const total = closed + open;
  const pct = total ? Math.round((closed / total) * 100) : 0;
  const gaps = (n: number) => `${n.toLocaleString("en-US")} ${n === 1 ? "gap" : "gaps"}`;
  return (
    <div className="mb-5 rounded-xl border border-line p-4" data-testid="community-progress">
      <div className="flex flex-wrap items-baseline justify-between gap-2 text-sm">
        <span className="font-medium">
          {closed > 0 ? `Contributors have closed ${gaps(closed)} here` : "No gaps closed here yet"}
          <span className="font-normal text-muted"> · {gaps(open)} open</span>
        </span>
        {good > 0 && (
          <Link className="link" href={`/gaps?pathway=${encodeURIComponent(pathwayId)}&ease=good`}>
            {good.toLocaleString("en-US")} good first {good === 1 ? "gap" : "gaps"}
          </Link>
        )}
      </div>
      {total > 0 && (
        <div
          className="mt-2 h-2 overflow-hidden rounded-full bg-gap-soft"
          role="img"
          aria-label={`${closed} of ${total} gaps closed by contributors`}
        >
          <div className="h-full rounded-full bg-accent" style={{ width: `${Math.max(pct, closed ? 2 : 0)}%` }} />
        </div>
      )}
    </div>
  );
}

function formatDate(iso: string): string {
  return new Date(iso).toLocaleDateString("en-US", { year: "numeric", month: "short", day: "numeric", timeZone: "UTC" });
}

function NeighbourList({ title, items, empty }: { title: string; items: FlowNeighbour[]; empty: string }) {
  return (
    <div>
      <h3 className="text-sm font-semibold uppercase tracking-wide text-faint">{title}</h3>
      {items.length === 0 ? (
        <p className="mt-2 text-sm text-muted">{empty}</p>
      ) : (
        <ul className="mt-2 space-y-2">
          {items.map((n) => (
            <li key={n.id} className="text-sm">
              <Link className="link font-medium" href={`/pathways/${n.id}`}>
                {n.name}
              </Link>
              {n.examples.length > 0 && <span className="block text-xs text-muted">via {n.examples.join(", ")}</span>}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
