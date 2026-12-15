import { TRUST_LEVELS, TRUST_ORDER, trustCounts, trustDetail, trustHeadline, type Trust, type TrustLevel } from "@/lib/trust";

// Text colours meet WCAG AA (4.5:1) on their soft backgrounds.
const STYLE: Record<TrustLevel, { badge: string; bar: string }> = {
  strong: { badge: "bg-green-50 text-green-800 ring-1 ring-inset ring-green-200", bar: "#15803d" },
  moderate: { badge: "bg-sky-50 text-sky-800 ring-1 ring-inset ring-sky-200", bar: "#0369a1" },
  cited: { badge: "bg-slate-100 text-slate-700 ring-1 ring-inset ring-slate-200", bar: "#94a3b8" },
  inferred: { badge: "bg-white text-slate-600 border border-dashed border-slate-400", bar: "#cbd5e1" },
};

function Bars({ level }: { level: TrustLevel }) {
  const filled = { strong: 3, moderate: 2, cited: 1, inferred: 0 }[level];
  return (
    <svg className="h-3 w-3.5" viewBox="0 0 14 12" aria-hidden="true">
      {[0, 1, 2].map((i) => (
        <rect
          key={i}
          x={i * 5}
          y={8 - i * 3}
          width="3.5"
          height={4 + i * 3}
          rx="0.8"
          fill={i < filled ? "currentColor" : "none"}
          stroke="currentColor"
          strokeWidth="1"
        />
      ))}
    </svg>
  );
}

/** "Strong: 2 human studies" and friends. `short` shows only the level, for tables. */
export function TrustBadge({ trust, size = "sm", short = false }: { trust: Trust; size?: "sm" | "md"; short?: boolean }) {
  const text = short ? TRUST_LEVELS[trust.level].label : trustHeadline(trust);
  return (
    <span
      title={short ? `${trustHeadline(trust)}. ${TRUST_LEVELS[trust.level].meaning}` : TRUST_LEVELS[trust.level].meaning}
      data-trust={trust.level}
      className={`inline-flex items-center gap-1 rounded-full font-medium ${STYLE[trust.level].badge} ${
        size === "sm" ? "px-2 py-0.5 text-xs" : "px-2.5 py-1 text-sm"
      }`}
    >
      <Bars level={trust.level} />
      {short && <span className="sr-only">Evidence: </span>}
      {text}
    </span>
  );
}

/** Badge plus the sentence saying what it counts, for the reaction page. */
export function TrustLine({ trust }: { trust: Trust }) {
  return (
    <div className="mb-4 rounded-lg bg-surface px-4 py-3" data-testid="trust-line">
      <TrustBadge trust={trust} size="md" />
      <p className="mt-2 text-sm text-muted">{trustDetail(trust)}</p>
    </div>
  );
}

/** Share of a pathway's reactions at each level, with the counts behind every percentage. */
export function TrustSummary({ reactions }: { reactions: { trust?: Trust | null }[] }) {
  const { counts, total } = trustCounts(reactions.map((r) => ({ trust: r.trust ?? null })));
  if (!total) return null;
  const pct = (n: number) => Math.round((n / total) * 100);
  return (
    <div data-testid="trust-summary">
      <div className="flex h-3 w-full overflow-hidden rounded-full bg-surface" role="img" aria-label={TRUST_ORDER.map((l) => `${TRUST_LEVELS[l].label} ${counts[l]} of ${total}`).join(", ")}>
        {TRUST_ORDER.map((l) =>
          counts[l] ? <div key={l} style={{ width: `${(counts[l] / total) * 100}%`, background: STYLE[l].bar }} /> : null,
        )}
      </div>
      <ul className="mt-3 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        {TRUST_ORDER.map((l) => (
          <li key={l} className="text-sm">
            <div className="flex items-center gap-2">
              <span className="h-2.5 w-2.5 shrink-0 rounded-full ring-1 ring-slate-300" style={{ background: STYLE[l].bar }} aria-hidden="true" />
              <span className="font-medium">{TRUST_LEVELS[l].label}</span>
              <span className="tabular-nums text-muted">
                {counts[l].toLocaleString("en-US")} of {total.toLocaleString("en-US")} ({pct(counts[l])}%)
              </span>
            </div>
            <p className="mt-1 text-xs text-muted">{TRUST_LEVELS[l].meaning}</p>
          </li>
        ))}
      </ul>
      <p className="mt-3 text-xs text-faint">
        Counts every reaction in this pathway once. Levels come from what the cited papers studied, using PubMed&apos;s
        subject tags (MeSH), so they say who was studied, not how good each study is.
      </p>
    </div>
  );
}
