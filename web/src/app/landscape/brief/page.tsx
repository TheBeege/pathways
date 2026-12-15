import type { Metadata } from "next";
import Link from "next/link";
import {
  CAVEATS,
  LEVEL_ORDER,
  LEVELS,
  WORK,
  getAreaDetail,
  getLandscape,
  headline,
  landscapeReady,
  pct,
  share,
  type Counts,
} from "@/lib/landscape";
import { siteUrl } from "@/lib/site";
import { Breadcrumbs, Container } from "@/components/ui";
import { Caveats, KnowledgeBar, LevelLegend } from "@/components/landscape";
import { BriefActions } from "@/components/brief-actions";
import { LandscapePending } from "@/components/landscape-pending";

const MIN_STEPS = 5;

export const metadata: Metadata = { title: "Briefing: what is still unknown in human metabolism" };

export default async function BriefPage({ searchParams }: PageProps<"/landscape/brief">) {
  const sp = await searchParams;
  if (!(await landscapeReady())) return <LandscapePending />;
  const l = await getLandscape();
  const area = typeof sp.area === "string" ? l.areas.find((a) => a.id === sp.area) : undefined;
  const scope = area ? `the ${area.name.toLowerCase()} area of human metabolism` : "human metabolism";
  const title = area ? `${area.name}: what is still unknown` : "What is still unknown in human metabolism";
  const counts: Counts = area ?? l.totals;
  const rows = (area ? area.pathways : l.areas)
    .filter((r) => r.reactions >= MIN_STEPS)
    .map((r) => ({ id: r.id, name: r.name, counts: r as Counts }))
    .sort((a, b) => share(b.counts.no_enzyme, b.counts.reactions) - share(a.counts.no_enzyme, a.counts.reactions))
    .slice(0, area ? 12 : 20);
  const detail = await getAreaDetail(area ? area.pathways.map((p) => p.id) : l.pathways.map((p) => p.id));
  const quick = detail.work.literature.count + detail.work.curation.count;
  const search = detail.work.sequence_search.count;
  const lab = detail.work.lab.count;
  const path = `/landscape/brief${area ? `?area=${area.id}` : ""}`;
  const link = `${siteUrl()}${path}`;
  const today = new Date().toISOString().slice(0, 10);
  const source = `Human-GEM ${l.version ?? "(version unknown)"}${l.importedAt ? `, imported ${l.importedAt}` : ""}`;
  const top = rows.slice(0, 3);

  const points = [
    `${top.map((r) => `${r.name} (${pct(r.counts.no_enzyme, r.counts.reactions)})`).join(", ")} ${
      area ? "are the pathways" : "are the areas"
    } with the largest share of steps that have no known enzyme.`,
    `${quick.toLocaleString("en-US")} open steps already have a known enzyme and probably need only a literature search or database curation (days to weeks each).`,
    `${search.toLocaleString("en-US")} steps with no known human gene have a known type of enzyme, so literature and sequence searches may find the gene (weeks to months each).`,
    `${lab.toLocaleString("en-US")} steps have neither a known gene nor a known type of enzyme and likely need new lab work (months to years).`,
  ];
  if (area?.signals.diseaseGenes) {
    points.push(
      `${area.signals.diseaseGenes} of the ${area.signals.genes} genes in this area are linked to at least one human disease (UniProt).`,
    );
  } else if (!area && l.loaded.diseases) {
    const dg = l.areas.reduce((n, a) => n + (a.signals.diseaseGenes ?? 0), 0);
    if (dg) points.push(`Across areas, genes doing these steps are linked to human disease ${dg.toLocaleString("en-US")} times (UniProt; a gene can count in more than one area).`);
  }

  const text = [
    title,
    "",
    headline(counts, scope),
    "",
    ...points.map((p) => `- ${p}`),
    "",
    `${area ? "Pathway" : "Area"}: steps, share with no known enzyme`,
    ...rows.map((r) => `- ${r.name}: ${r.counts.reactions} steps, ${pct(r.counts.no_enzyme, r.counts.reactions)} no known enzyme`),
    `(${area ? "Pathways" : "Areas"} with fewer than ${MIN_STEPS} steps are left out.)`,
    "",
    "Definitions",
    ...LEVEL_ORDER.map((lv) => `- ${LEVELS[lv].label}: ${LEVELS[lv].description}`),
    "",
    "Caveats",
    ...CAVEATS.map((c) => `- ${c}`),
    "",
    `Source: Pathways (${link}), data ${source}, accessed ${today}.`,
  ].join("\n");

  return (
    <Container className="max-w-4xl py-10 print:max-w-none print:py-0">
      <div className="print:hidden">
        <Breadcrumbs
          items={[
            { href: "/landscape", label: "Funding view" },
            ...(area ? [{ href: `/landscape/${area.id}`, label: area.name }] : []),
            { label: "Briefing" },
          ]}
        />
        <div className="mt-4 flex flex-wrap items-center justify-between gap-4 rounded-lg bg-surface p-4">
          <form className="flex flex-wrap items-center gap-2 text-sm" action="/landscape/brief">
            <label htmlFor="area">Scope</label>
            <select id="area" name="area" defaultValue={area?.id ?? ""} className="rounded-md border border-line bg-white px-2 py-1.5">
              <option value="">All of human metabolism</option>
              {l.areas.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.name}
                </option>
              ))}
            </select>
            <button className="rounded-md border border-line bg-white px-3 py-1.5 hover:bg-surface">Update</button>
          </form>
          <BriefActions text={text} />
        </div>
      </div>

      <article className="mt-8 print:mt-0">
        <p className="text-sm text-muted">Briefing · {today}</p>
        <h1 className="mt-1 text-3xl font-semibold tracking-tight">{title}</h1>
        <p className="mt-4 text-lg">{headline(counts, scope)}</p>

        <div className="mt-6">
          <KnowledgeBar counts={counts} height="h-6" label={scope} />
          <LevelLegend className="mt-3" />
        </div>

        <h2 className="mt-8 text-lg font-semibold">Key points</h2>
        <ul className="mt-2 list-disc space-y-1.5 pl-5">
          {points.map((p) => (
            <li key={p}>{p}</li>
          ))}
        </ul>

        <h2 className="mt-8 text-lg font-semibold">{area ? "Pathways in this area" : "By area"}</h2>
        <table className="mt-3 w-full text-left text-sm">
          <thead className="text-muted">
            <tr className="border-b border-line">
              <th className="py-2 pr-4 font-medium">{area ? "Pathway" : "Area"}</th>
              <th className="py-2 pr-4 text-right font-medium">Steps</th>
              <th className="py-2 pr-4 text-right font-medium">No known enzyme</th>
              <th className="w-2/5 py-2 font-medium">
                <span className="sr-only">Bar</span>
              </th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.id} className="border-b border-line/70">
                <td className="py-1.5 pr-4">{r.name}</td>
                <td className="py-1.5 pr-4 text-right tabular-nums">{r.counts.reactions.toLocaleString("en-US")}</td>
                <td className="py-1.5 pr-4 text-right tabular-nums">{pct(r.counts.no_enzyme, r.counts.reactions)}</td>
                <td className="py-1.5">
                  <KnowledgeBar counts={r.counts} height="h-2.5" label={r.name} />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        <p className="mt-2 text-xs text-muted">
          {area ? "Pathways" : "Areas"} with fewer than {MIN_STEPS} steps are left out, because a share of one or two steps
          says little.
        </p>

        <h2 className="mt-8 text-lg font-semibold">Definitions</h2>
        <dl className="mt-2 space-y-1.5 text-sm">
          {LEVEL_ORDER.map((lv) => (
            <div key={lv}>
              <dt className="inline font-medium">{LEVELS[lv].label}: </dt>
              <dd className="inline text-muted">{LEVELS[lv].description}</dd>
            </div>
          ))}
          <div>
            <dt className="inline font-medium">Effort ranges: </dt>
            <dd className="inline text-muted">
              rough bands for each kind of work ({WORK.literature.label.toLowerCase()}, {WORK.sequence_search.label.toLowerCase()},{" "}
              {WORK.lab.label.toLowerCase()}), based on how such gaps have been closed before.
            </dd>
          </div>
        </dl>

        <h2 className="mt-8 text-lg font-semibold">Caveats</h2>
        <div className="mt-2">
          <Caveats items={CAVEATS} />
        </div>

        <p className="mt-8 border-t border-line pt-4 text-sm text-muted">
          Source: Pathways, <Link href={path}>{link}</Link>. Data: {source}. Accessed {today}.
        </p>
      </article>
    </Container>
  );
}
