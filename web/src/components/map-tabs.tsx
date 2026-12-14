import Link from "next/link";

const TABS = [
  { href: "/map", id: "overview", label: "Overview", help: "All pathways, grouped" },
  { href: "/map/flow", id: "flow", label: "Flow", help: "How pathways feed into each other" },
] as const;

export function MapTabs({ current }: { current: "flow" | "overview" }) {
  return (
    <nav aria-label="Map views" className="mt-5 flex gap-1 border-b border-line">
      {TABS.map((t) => (
        <Link
          key={t.id}
          href={t.href}
          aria-current={current === t.id ? "page" : undefined}
          className={`-mb-px border-b-2 px-3 py-2 text-sm ${
            current === t.id ? "border-accent font-semibold text-ink" : "border-transparent text-muted hover:text-ink"
          }`}
        >
          {t.label} <span className="hidden font-normal text-faint sm:inline">· {t.help}</span>
        </Link>
      ))}
    </nav>
  );
}
