"use client";
/** Results of the data overlay: pathways by area (Reactome-style), matches, not-found names, two-list comparison, TSV downloads. */
import Link from "next/link";
import { useMemo, useState } from "react";
import type { CompareResult, OverlayHit, OverlayKind, OverlayResult, PathwayEnrichment, ReactionPathway } from "@/lib/overlay";
import { COMPARE_COLORS, HIT_COLOR, divergingColor } from "@/lib/overlay-store";

const hitKey = (h: { kind: OverlayKind; id: string }) => `${h.kind === "gene" ? "g" : h.kind === "molecule" ? "m" : "r"}:${h.id}`;
export const fmtP = (p: number) => (p < 0.001 ? p.toExponential(1) : p.toFixed(3));

/** Save text as a file in the browser. */
export function downloadTsv(filename: string, rows: (string | number | null | undefined)[][]) {
  const clean = (v: string | number | null | undefined) => String(v ?? "").replace(/[\t\r\n]+/g, " ");
  const blob = new Blob([rows.map((r) => r.map(clean).join("\t")).join("\n") + "\n"], { type: "text/tab-separated-values" });
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = filename;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

const stamp = () => new Date().toISOString().slice(0, 10);
const slug = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "overlay";

function HitChip({ h, color }: { h: OverlayHit; color: string }) {
  return (
    <Link
      href={h.kind === "gene" ? `/genes/${h.id}` : h.kind === "molecule" ? `/molecules/${h.id}` : `/reactions/${h.id}`}
      className="inline-flex items-center gap-1.5 rounded-md border border-line px-2 py-1 text-xs hover:bg-surface"
      title={h.input}
    >
      <span className="h-2.5 w-2.5 rounded-sm ring-1 ring-black/10" style={{ background: color }} />
      {h.label}
      {h.value !== null && <span className="tabular-nums text-faint">{h.value}</span>}
    </Link>
  );
}

function PathwayTable({ rows, labelOf }: { rows: PathwayEnrichment[]; labelOf: Map<string, string> }) {
  return (
    <div className="overflow-x-auto rounded-xl border border-line">
      <table className="w-full text-sm">
        <thead className="bg-surface text-left text-xs uppercase tracking-wide text-faint">
          <tr>
            <th className="px-4 py-2.5 font-medium">Pathway</th>
            <th className="px-4 py-2.5 text-right font-medium">Hits</th>
            <th className="px-4 py-2.5 text-right font-medium">Size</th>
            <th className="px-4 py-2.5 text-right font-medium">p</th>
            <th className="px-4 py-2.5 text-right font-medium">q</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-line">
          {rows.map((e) => {
            const names = e.hitIds.map((k) => labelOf.get(k) ?? k.slice(2));
            return (
              <tr key={e.id} className={e.q < 0.05 ? "bg-violet-50/50" : ""}>
                <td className="px-4 py-2.5">
                  <Link className="link font-medium" href={`/pathways/${e.id}`}>
                    {e.name}
                  </Link>
                  <p className="mt-0.5 text-xs text-muted" title={names.join(", ")}>
                    {names.slice(0, 8).join(", ")}
                    {names.length > 8 && <> and {names.length - 8} more</>}
                  </p>
                </td>
                <td className="px-4 py-2.5 text-right tabular-nums">
                  {e.hits}
                  <span className="ml-1 text-xs text-faint">
                    ({e.geneHits}g, {e.moleculeHits}m)
                  </span>
                </td>
                <td className="px-4 py-2.5 text-right tabular-nums">{e.size}</td>
                <td className="px-4 py-2.5 text-right tabular-nums">{fmtP(e.p)}</td>
                <td className={`px-4 py-2.5 text-right tabular-nums ${e.q < 0.05 ? "font-semibold" : ""}`}>{fmtP(e.q)}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

/** Ranked pathways, grouped by area (default) or as one list, with downloads. */
export function EnrichmentResults({ result, name }: { result: OverlayResult; name: string }) {
  const [view, setView] = useState<"areas" | "all">("areas");
  const labelOf = useMemo(() => new Map(result.hits.map((h) => [hitKey(h), h.label])), [result.hits]);
  const byId = useMemo(() => new Map(result.enrichment.map((e) => [e.id, e])), [result.enrichment]);
  const areaOf = useMemo(() => {
    const m = new Map<string, string>();
    for (const a of result.areas) for (const p of a.pathways) m.set(p, a.name);
    return m;
  }, [result.areas]);

  const downloadPathways = () =>
    downloadTsv(`pathways-overlay-${slug(name)}-${stamp()}.tsv`, [
      ["area", "pathway_id", "pathway", "hits", "gene_hits", "metabolite_hits", "size", "p", "q", "your_items"],
      ...result.enrichment.map((e) => [
        areaOf.get(e.id) ?? "",
        e.id,
        e.name,
        e.hits,
        e.geneHits,
        e.moleculeHits,
        e.size,
        e.p.toPrecision(4),
        e.q.toPrecision(4),
        e.hitIds.map((k) => labelOf.get(k) ?? k).join(", "),
      ]),
    ]);
  const downloadMatches = () =>
    downloadTsv(`pathways-overlay-${slug(name)}-matches-${stamp()}.tsv`, [
      ["your_input", "status", "type", "id", "name", ...(result.columns.length ? result.columns : [])],
      ...result.hits.map((h) => [h.input, "matched", h.kind, h.id, h.label, ...(result.columns.length ? (h.values ?? [h.value]) : [])]),
      ...result.merged.map((m) => [m.input, `same as ${m.sameAs}`, "", "", m.label]),
      ...result.unmatched.map((u) => [u, "not found", "", "", ""]),
    ]);

  return (
    <section>
      <div className="flex flex-wrap items-end justify-between gap-3">
        <h2 className="text-xl font-semibold tracking-tight">Pathways with your hits</h2>
        <div className="flex flex-wrap gap-2 text-sm">
          <button onClick={downloadPathways} className="rounded-lg border border-line px-3 py-1.5 hover:bg-surface">
            Download results (TSV)
          </button>
          <button onClick={downloadMatches} className="rounded-lg border border-line px-3 py-1.5 hover:bg-surface">
            Download matches (TSV)
          </button>
        </div>
      </div>
      <p className="mt-1 text-sm text-muted">
        Ranked by over-representation (hypergeometric test, Benjamini–Hochberg adjusted). Size counts the pathway&apos;s
        genes and metabolites that are in the tested set. q below 0.05 is highlighted.
      </p>
      <div role="radiogroup" aria-label="Show pathways" className="mt-3 inline-flex rounded-lg border border-line p-0.5 text-sm">
        {(
          [
            ["areas", "By area"],
            ["all", "All, ranked"],
          ] as const
        ).map(([id, label]) => (
          <button
            key={id}
            role="radio"
            aria-checked={view === id}
            onClick={() => setView(id)}
            className={`rounded-md px-3 py-1 ${view === id ? "bg-accent text-white" : "hover:bg-surface"}`}
          >
            {label}
          </button>
        ))}
      </div>
      {view === "all" ? (
        <div className="mt-4">
          <PathwayTable rows={result.enrichment.slice(0, 100)} labelOf={labelOf} />
          {result.enrichment.length > 100 && (
            <p className="mt-2 text-sm text-muted">Showing the top 100 of {result.enrichment.length}. The download has them all.</p>
          )}
        </div>
      ) : (
        <ul className="mt-4 space-y-2">
          {result.areas.map((a, i) => (
            <li key={a.id}>
              <details className="group rounded-xl border border-line" open={i === 0 || a.bestQ < 0.05}>
                <summary className="flex cursor-pointer flex-wrap items-baseline gap-x-4 gap-y-1 px-4 py-3">
                  <span className="font-medium">{a.name}</span>
                  <span className="text-sm text-muted">
                    <strong className="tabular-nums text-ink">{a.hits}</strong> of {a.size} genes and metabolites
                  </span>
                  <span className="text-sm text-muted">
                    {a.pathways.length} {a.pathways.length === 1 ? "pathway" : "pathways"} hit
                  </span>
                  <span className={`ml-auto text-sm tabular-nums ${a.bestQ < 0.05 ? "font-semibold text-violet-900" : "text-muted"}`}>
                    best q {fmtP(a.bestQ)}
                  </span>
                  <span
                    className="h-1.5 w-full overflow-hidden rounded-full bg-surface ring-1 ring-line"
                    aria-hidden="true"
                  >
                    <span className="block h-full bg-violet-500" style={{ width: `${Math.max(2, (100 * a.hits) / Math.max(1, a.size))}%` }} />
                  </span>
                </summary>
                <div className="px-4 pb-4">
                  <PathwayTable rows={a.pathways.map((id) => byId.get(id)!).filter(Boolean)} labelOf={labelOf} />
                </div>
              </details>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

/** Pathways holding the reactions in a flux list, most of your reactions first. */
export function ReactionPathways({ rows, hasValues }: { rows: ReactionPathway[]; hasValues: boolean }) {
  return (
    <section>
      <h2 className="text-xl font-semibold tracking-tight">Pathways with your reactions</h2>
      <p className="mt-1 text-sm text-muted">
        Open one to see {hasValues ? "your values as arrow thickness, pointing the way the flux runs" : "your reactions on the map"}.
        Reactions aren&apos;t counted in the enrichment test, which uses genes and metabolites.
      </p>
      <div className="mt-3 overflow-x-auto rounded-xl border border-line">
        <table className="w-full text-sm">
          <thead className="bg-surface text-left text-xs uppercase tracking-wide text-faint">
            <tr>
              <th className="px-4 py-2.5 font-medium">Pathway</th>
              <th className="px-4 py-2.5 text-right font-medium">Your reactions</th>
              {hasValues && <th className="px-4 py-2.5 text-right font-medium">Carrying flux</th>}
              <th className="px-4 py-2.5 text-right font-medium">Reactions in pathway</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-line">
            {rows.slice(0, 60).map((p) => (
              <tr key={p.id}>
                <td className="px-4 py-2.5">
                  <Link className="link font-medium" href={`/pathways/${p.id}`}>
                    {p.name}
                  </Link>
                </td>
                <td className="px-4 py-2.5 text-right tabular-nums">{p.hits}</td>
                {hasValues && <td className="px-4 py-2.5 text-right tabular-nums">{p.active}</td>}
                <td className="px-4 py-2.5 text-right tabular-nums">{p.size}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {rows.length > 60 && <p className="mt-2 text-sm text-muted">Showing the 60 pathways with the most of your reactions, of {rows.length}.</p>}
    </section>
  );
}

export function MatchedList({ result }: { result: OverlayResult }) {
  const maxAbs = Math.max(1, ...result.hits.map((h) => Math.abs(h.value ?? 0)));
  return (
    <section>
      <h2 className="text-xl font-semibold tracking-tight">Matched</h2>
      {result.columns.length > 1 && (
        <p className="mt-1 text-sm text-muted">
          {result.columns.length} samples ({result.columns.join(", ")}). Colors here use the first; use ◀ ▶ on a pathway
          map to step through them.
        </p>
      )}
      <ul className="mt-3 flex flex-wrap gap-1.5">
        {result.hits.map((h) => (
          <li key={hitKey(h)}>
            <HitChip h={h} color={h.value === null ? HIT_COLOR : divergingColor(h.value / maxAbs)} />
          </li>
        ))}
      </ul>
    </section>
  );
}

export function NotFound({
  result,
  onPick,
  title = "Not found",
}: {
  result: OverlayResult;
  onPick?: (input: string, label: string) => void;
  title?: string;
}) {
  if (!result.unmatched.length) return null;
  const plain = result.unmatched.filter((u) => !(onPick && result.suggestions[u]));
  return (
    <section>
      <h2 className="text-base font-semibold">
        {title} ({result.unmatched.length})
      </h2>
      {onPick && Object.keys(result.suggestions).length > 0 && (
        <ul className="mt-2 space-y-1 text-sm">
          {Object.entries(result.suggestions).map(([input, options]) => (
            <li key={input}>
              <span className="text-muted">“{input}”: did you mean </span>
              {options.map((o, i) => (
                <span key={o.id}>
                  {i > 0 && <span className="text-muted"> or </span>}
                  <button onClick={() => onPick(input, o.label)} className="link font-medium">
                    {o.label}
                  </button>
                </span>
              ))}
              <span className="text-muted">?</span>
            </li>
          ))}
          <li className="text-xs text-faint">Picking one updates your list; map it again to include it.</li>
        </ul>
      )}
      {plain.length > 0 && (
        <p className="mt-2 text-sm text-muted">
          {plain.slice(0, 200).join(", ")}
          {plain.length > 200 && <> and {plain.length - 200} more (in the matches download)</>}
        </p>
      )}
    </section>
  );
}

/** Two lists: what is only in each, what is in both, and which pathways each one hits. */
export function CompareResults({ result }: { result: CompareResult }) {
  const [a, b] = result.names;
  const groups: { title: string; color: string; hits: OverlayHit[] }[] = [
    { title: `Only in ${a}`, color: COMPARE_COLORS[1], hits: result.onlyA },
    { title: `Only in ${b}`, color: COMPARE_COLORS[2], hits: result.onlyB },
    { title: "In both", color: COMPARE_COLORS[3], hits: result.both.map((x) => x.a) },
  ];
  const download = () =>
    downloadTsv(`pathways-compare-${slug(a)}-${slug(b)}-${stamp()}.tsv`, [
      ["pathway_id", "pathway", "size", `hits_${a}`, `q_${a}`, `hits_${b}`, `q_${b}`, "in_both"],
      ...result.pathways.map((p) => [p.id, p.name, p.size, p.aHits, p.aQ.toPrecision(4), p.bHits, p.bQ.toPrecision(4), p.both]),
      [],
      ["item", "type", "id", "in"],
      ...result.onlyA.map((h) => [h.label, h.kind, h.id, a]),
      ...result.onlyB.map((h) => [h.label, h.kind, h.id, b]),
      ...result.both.map((x) => [x.a.label, x.a.kind, x.a.id, "both"]),
    ]);
  return (
    <div className="space-y-8">
      <div className="rounded-xl border border-line bg-surface px-4 py-3 text-sm">
        {a}: <strong>{result.a.hits.length}</strong> matched. {b}: <strong>{result.b.hits.length}</strong> matched.{" "}
        <strong>{result.both.length}</strong> in both, {result.onlyA.length} only in {a}, {result.onlyB.length} only in {b}.{" "}
        {result.a.hits.length + result.b.hits.length > 0 && "The comparison is on: open any pathway to see it on the map."}
      </div>

      <section className="grid gap-4 md:grid-cols-3">
        {groups.map((g) => (
          <div key={g.title} className="rounded-xl border border-line p-3">
            <h2 className="flex items-center gap-2 text-sm font-semibold">
              <span className="h-3 w-3 rounded-full ring-1 ring-black/10" style={{ background: g.color }} />
              {g.title} ({g.hits.length})
            </h2>
            <ul className="mt-2 flex flex-wrap gap-1.5">
              {g.hits.slice(0, 150).map((h) => (
                <li key={hitKey(h)}>
                  <HitChip h={{ ...h, value: null }} color={g.color} />
                </li>
              ))}
              {g.hits.length > 150 && <li className="text-xs text-muted">and {g.hits.length - 150} more</li>}
            </ul>
          </div>
        ))}
      </section>

      {result.pathways.length > 0 && (
        <section>
          <div className="flex flex-wrap items-end justify-between gap-3">
            <h2 className="text-xl font-semibold tracking-tight">Pathways each list hits</h2>
            <button onClick={download} className="rounded-lg border border-line px-3 py-1.5 text-sm hover:bg-surface">
              Download comparison (TSV)
            </button>
          </div>
          <p className="mt-1 text-sm text-muted">
            Each list is tested on its own (hypergeometric test, Benjamini–Hochberg adjusted); q below 0.05 is bold.
          </p>
          <div className="mt-4 overflow-x-auto rounded-xl border border-line">
            <table className="w-full text-sm">
              <thead className="bg-surface text-left text-xs uppercase tracking-wide text-faint">
                <tr>
                  <th className="px-4 py-2.5 font-medium">Pathway</th>
                  <th className="px-4 py-2.5 text-right font-medium">{a}</th>
                  <th className="px-4 py-2.5 text-right font-medium">{b}</th>
                  <th className="px-4 py-2.5 text-right font-medium">In both</th>
                  <th className="px-4 py-2.5 text-right font-medium">Size</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line">
                {result.pathways.slice(0, 60).map((p) => (
                  <tr key={p.id}>
                    <td className="px-4 py-2.5">
                      <Link className="link font-medium" href={`/pathways/${p.id}`}>
                        {p.name}
                      </Link>
                    </td>
                    <td className="px-4 py-2.5 text-right tabular-nums">
                      {p.aHits} <span className={`text-xs ${p.aQ < 0.05 ? "font-semibold text-ink" : "text-faint"}`}>q {fmtP(p.aQ)}</span>
                    </td>
                    <td className="px-4 py-2.5 text-right tabular-nums">
                      {p.bHits} <span className={`text-xs ${p.bQ < 0.05 ? "font-semibold text-ink" : "text-faint"}`}>q {fmtP(p.bQ)}</span>
                    </td>
                    <td className="px-4 py-2.5 text-right tabular-nums">{p.both}</td>
                    <td className="px-4 py-2.5 text-right tabular-nums">{p.size}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}

      <NotFound result={result.a} title={`Not found in ${a}`} />
      <NotFound result={result.b} title={`Not found in ${b}`} />
    </div>
  );
}
