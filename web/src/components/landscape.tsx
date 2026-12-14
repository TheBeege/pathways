import Link from "next/link";
import {
  LEVEL_ORDER,
  LEVELS,
  SIGNALS,
  pct,
  share,
  type Counts,
  type PathwayLandscape,
  type SignalKey,
  type TrendPoint,
} from "@/lib/landscape";

/** A horizontal bar split into the three knowledge levels. Figures are always printed beside it. */
export function KnowledgeBar({ counts, height = "h-3", label }: { counts: Counts; height?: string; label?: string }) {
  const text = LEVEL_ORDER.map((l) => `${LEVELS[l].short}: ${counts[l]} (${pct(counts[l], counts.reactions)})`).join(", ");
  return (
    <div
      className={`flex w-full gap-0.5 overflow-hidden rounded ${height}`}
      role="img"
      aria-label={`${label ? `${label}. ` : ""}${counts.reactions} steps. ${text}`}
    >
      {LEVEL_ORDER.map((l) =>
        counts[l] > 0 ? (
          <div
            key={l}
            title={`${LEVELS[l].label}: ${counts[l].toLocaleString("en-US")} of ${counts.reactions.toLocaleString("en-US")} (${pct(counts[l], counts.reactions)})`}
            style={{ width: `${share(counts[l], counts.reactions) * 100}%`, background: LEVELS[l].color }}
            className="first:rounded-l last:rounded-r"
          />
        ) : null,
      )}
    </div>
  );
}

export function LevelLegend({ className = "" }: { className?: string }) {
  return (
    <ul className={`flex flex-wrap gap-x-5 gap-y-2 text-sm ${className}`}>
      {LEVEL_ORDER.map((l) => (
        <li key={l} className="flex items-center gap-2" title={LEVELS[l].description}>
          <span className="h-3 w-3 rounded-sm" style={{ background: LEVELS[l].color }} aria-hidden="true" />
          {LEVELS[l].label}
        </li>
      ))}
    </ul>
  );
}

export function LevelDefinitions() {
  return (
    <dl className="grid gap-4 text-sm sm:grid-cols-3">
      {LEVEL_ORDER.map((l) => (
        <div key={l}>
          <dt className="flex items-center gap-2 font-medium">
            <span className="h-3 w-3 rounded-sm" style={{ background: LEVELS[l].color }} aria-hidden="true" />
            {LEVELS[l].label}
          </dt>
          <dd className="mt-1 text-muted">{LEVELS[l].description}</dd>
        </div>
      ))}
    </dl>
  );
}

/**
 * Importance against how little is known: one dot per pathway. x = share of steps with no known
 * enzyme; y = the chosen importance signal. Medians split the plot so "important and little known"
 * (top right) stands out. The same data is in a table under the chart.
 */
export function ImportanceChart({ pathways, signal }: { pathways: PathwayLandscape[]; signal: SignalKey }) {
  const sig = SIGNALS[signal];
  const pts = pathways
    .map((p) => ({ p, x: share(p.no_enzyme, p.reactions), y: sig.value(p.signals) }))
    .filter((d): d is { p: PathwayLandscape; x: number; y: number } => d.y !== null && d.p.reactions >= 5);
  if (!pts.length) return null;
  const W = 1000;
  const H = 520;
  const m = { l: 56, r: 20, t: 20, b: 48 };
  const maxX = Math.min(1, Math.max(0.2, ...pts.map((d) => d.x)) * 1.05);
  const maxY = Math.max(1, ...pts.map((d) => d.y)) * 1.08;
  const sx = (x: number) => m.l + (x / maxX) * (W - m.l - m.r);
  const sy = (y: number) => H - m.b - (y / maxY) * (H - m.t - m.b);
  const med = (xs: number[]) => {
    const s = [...xs].sort((a, b) => a - b);
    return s[Math.floor(s.length / 2)];
  };
  const mx = med(pts.map((d) => d.x));
  const my = med(pts.map((d) => d.y));
  // Furthest into the top-right corner on both measures at once.
  const corner = (d: { x: number; y: number }) => ((d.x - mx) / (maxX - mx || 1)) * ((d.y - my) / (maxY - my || 1));
  const highlighted = pts
    .filter((d) => d.x > mx && d.y > my)
    .sort((a, b) => corner(b) - corner(a))
    .slice(0, 5);
  const highlight = new Set(highlighted.map((d) => d.p.id));
  const labels = placeLabels(
    highlighted.map(({ p, x, y }) => ({
      id: p.id,
      text: p.name.length > 34 ? `${p.name.slice(0, 32)}…` : p.name,
      cx: sx(x),
      cy: sy(y),
    })),
    m.l,
    W - m.r,
  );
  const xTicks = [0, 0.25, 0.5, 0.75, 1].filter((t) => t <= maxX + 1e-9);
  const yStep = niceStep(maxY / 4);
  const yTicks = Array.from({ length: Math.floor(maxY / yStep) + 1 }, (_, i) => i * yStep);

  return (
    <figure>
      <svg viewBox={`0 0 ${W} ${H}`} className="h-auto w-full" role="group" aria-labelledby="importance-title importance-desc">
        <title id="importance-title">{`${sig.axis} against share of steps with no known enzyme, one dot per pathway`}</title>
        <desc id="importance-desc">The same figures are listed in the table below the chart.</desc>
        <rect x={sx(mx)} y={m.t} width={sx(maxX) - sx(mx)} height={sy(my) - m.t} fill="#fef3c7" opacity="0.55" />
        <text x={sx(maxX) - 6} y={m.t + 16} textAnchor="end" className="fill-[#92400e] text-[12px] font-medium">
          Matters more, less known
        </text>
        {yTicks.map((t) => (
          <g key={`y${t}`}>
            <line x1={m.l} x2={W - m.r} y1={sy(t)} y2={sy(t)} stroke="#e2e8f0" />
            <text x={m.l - 8} y={sy(t) + 4} textAnchor="end" className="fill-[#64748b] text-[11px]">
              {t.toLocaleString("en-US")}
            </text>
          </g>
        ))}
        {xTicks.map((t) => (
          <text key={`x${t}`} x={sx(t)} y={H - m.b + 18} textAnchor="middle" className="fill-[#64748b] text-[11px]">
            {Math.round(t * 100)}%
          </text>
        ))}
        <line x1={sx(mx)} x2={sx(mx)} y1={m.t} y2={H - m.b} stroke="#94a3b8" strokeDasharray="3 3" />
        <line x1={m.l} x2={W - m.r} y1={sy(my)} y2={sy(my)} stroke="#94a3b8" strokeDasharray="3 3" />
        <text x={(m.l + W - m.r) / 2} y={H - 8} textAnchor="middle" className="fill-[#475569] text-[12px]">
          Share of steps with no known enzyme →
        </text>
        <text
          transform={`translate(14 ${(m.t + H - m.b) / 2}) rotate(-90)`}
          textAnchor="middle"
          className="fill-[#475569] text-[12px]"
        >
          {sig.axis} →
        </text>
        {pts.map(({ p, x, y }) => (
          <a key={p.id} href={`/landscape/${p.area.id}#pathway-${p.id}`}>
            <circle cx={sx(x)} cy={sy(y)} r={11} fill="transparent">
              <title>{`${p.name}: ${pct(p.no_enzyme, p.reactions)} of ${p.reactions} steps have no known enzyme; ${sig.axis.toLowerCase()}: ${y.toLocaleString("en-US")}`}</title>
            </circle>
            <circle
              cx={sx(x)}
              cy={sy(y)}
              r={highlight.has(p.id) ? 6 : 4.5}
              fill={highlight.has(p.id) ? "#b45309" : "#0d9488"}
              stroke="#fff"
              strokeWidth="2"
              pointerEvents="none"
            />
          </a>
        ))}
        {labels.map((lb) => (
          <text
            key={`l${lb.id}`}
            x={lb.x}
            y={lb.y}
            textAnchor={lb.anchor}
            className="fill-[#0f172a] text-[12px]"
            stroke="#fff"
            strokeWidth="3"
            paintOrder="stroke"
            pointerEvents="none"
          >
            {lb.text}
          </text>
        ))}
      </svg>
      <figcaption className="mt-2 text-sm text-muted">
        Each dot is a pathway with at least five steps. Dashed lines are the medians. Labelled dots are furthest into the
        shaded corner. Hover a dot for its figures, or click it to open its area.
      </figcaption>
    </figure>
  );
}

/** Put each label beside its dot, left if it fits, else right, nudging down to avoid overlaps. */
function placeLabels(items: { id: string; text: string; cx: number; cy: number }[], minX: number, maxX: number) {
  const CHAR = 6.4;
  const placed: { x0: number; x1: number; y0: number; y1: number }[] = [];
  const out: { id: string; text: string; x: number; y: number; anchor: "start" | "end" }[] = [];
  for (const it of [...items].sort((a, b) => a.cy - b.cy)) {
    const w = it.text.length * CHAR;
    let best: (typeof out)[number] | null = null;
    for (let dy = 0; dy <= 60 && !best; dy += 15) {
      for (const anchor of ["end", "start"] as const) {
        const x = anchor === "end" ? it.cx - 10 : it.cx + 10;
        const x0 = anchor === "end" ? x - w : x;
        const x1 = x0 + w;
        const y = it.cy + 4 + dy;
        if (x0 < minX || x1 > maxX) continue;
        if (placed.some((b) => x0 < b.x1 && x1 > b.x0 && y - 11 < b.y1 && y + 2 > b.y0)) continue;
        best = { id: it.id, text: it.text, x, y, anchor };
        placed.push({ x0, x1, y0: y - 11, y1: y + 2 });
        break;
      }
    }
    if (best) out.push(best);
  }
  return out;
}

function niceStep(raw: number): number {
  const p = 10 ** Math.floor(Math.log10(Math.max(raw, 1e-9)));
  const n = raw / p;
  return (n <= 1 ? 1 : n <= 2 ? 2 : n <= 5 ? 5 : 10) * p;
}

/** How the share of steps at each level changed between snapshots. */
export function TrendTable({ points }: { points: TrendPoint[] }) {
  if (points.length === 0) return <p className="text-sm text-muted">No history recorded yet.</p>;
  return (
    <div className="overflow-x-auto">
      <table className="w-full text-left text-sm">
        <thead className="text-muted">
          <tr className="border-b border-line">
            <th className="py-2 pr-4 font-medium">Date</th>
            <th className="py-2 pr-4 font-medium">Data version</th>
            <th className="py-2 pr-4 text-right font-medium">Steps</th>
            <th className="py-2 pr-4 text-right font-medium">No known enzyme</th>
            <th className="py-2 pr-4 text-right font-medium">No paper cited</th>
            <th className="w-1/3 py-2 font-medium">
              <span className="sr-only">Bar</span>
            </th>
          </tr>
        </thead>
        <tbody>
          {points.map((p, i) => {
            const changed = i > 0 && p.version !== points[i - 1].version;
            return (
              <tr key={p.date} className="border-b border-line/70">
                <td className="py-2 pr-4 tabular-nums">{p.date}</td>
                <td className="py-2 pr-4">
                  {p.version ?? "—"}
                  {changed && (
                    <span className="ml-2 rounded bg-surface px-1.5 py-0.5 text-xs text-muted" title="Part of this change comes from a new data release, not new science.">
                      new data release
                    </span>
                  )}
                </td>
                <td className="py-2 pr-4 text-right tabular-nums">{p.reactions.toLocaleString("en-US")}</td>
                <td className="py-2 pr-4 text-right tabular-nums">
                  {p.no_enzyme.toLocaleString("en-US")} ({pct(p.no_enzyme, p.reactions)})
                </td>
                <td className="py-2 pr-4 text-right tabular-nums">
                  {p.no_paper.toLocaleString("en-US")} ({pct(p.no_paper, p.reactions)})
                </td>
                <td className="py-2">
                  <KnowledgeBar counts={p} height="h-2" label={p.date} />
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

export function SignalTabs({ current, base, available }: { current: SignalKey; base: string; available: (k: SignalKey) => boolean }) {
  return (
    <div className="flex flex-wrap gap-2" role="group" aria-label="Measure of importance">
      {(Object.keys(SIGNALS) as SignalKey[]).map((k) => {
        const on = k === current;
        const ok = available(k);
        return ok ? (
          <Link
            key={k}
            href={`${base}?signal=${k}#importance`}
            aria-current={on ? "true" : undefined}
            scroll={false}
            className={`rounded-full border px-3.5 py-1.5 text-sm ${on ? "border-ink bg-ink text-white" : "border-line hover:bg-surface"}`}
          >
            {SIGNALS[k].label}
          </Link>
        ) : (
          <span
            key={k}
            className="cursor-not-allowed rounded-full border border-dashed border-line px-3.5 py-1.5 text-sm text-faint"
            title="This data hasn't been imported yet."
          >
            {SIGNALS[k].label} (not loaded)
          </span>
        );
      })}
    </div>
  );
}

export function Caveats({ items }: { items: string[] }) {
  return (
    <ul className="list-disc space-y-1.5 pl-5 text-sm text-muted">
      {items.map((c) => (
        <li key={c}>{c}</li>
      ))}
    </ul>
  );
}
