import Link from "next/link";
import { displayName } from "@/lib/abbreviations";
import {
  COMPARTMENT_COLORS,
  COMPARTMENT_NAMES,
  GAP_TYPES,
  compartmentName,
  formatCoefficient,
  isCurrency,
  reactionLocation,
  type GapType,
  type Participant,
} from "@/lib/domain";

export function Container({ children, className = "" }: { children: React.ReactNode; className?: string }) {
  return <div className={`mx-auto w-full max-w-7xl px-4 sm:px-6 ${className}`}>{children}</div>;
}

export function Breadcrumbs({ items }: { items: { href?: string; label: string }[] }) {
  return (
    <nav aria-label="Breadcrumb" className="text-sm text-muted">
      <ol className="flex flex-wrap items-center gap-1.5">
        {items.map((it, i) => (
          <li key={i} className="flex items-center gap-1.5">
            {i > 0 && <span aria-hidden="true">/</span>}
            {it.href ? (
              <Link href={it.href} className="hover:text-ink hover:underline">
                {it.label}
              </Link>
            ) : (
              <span aria-current="page">{it.label}</span>
            )}
          </li>
        ))}
      </ol>
    </nav>
  );
}

export function GapBadge({ type, size = "sm" }: { type: GapType; size?: "sm" | "md" }) {
  return (
    <span
      title={GAP_TYPES[type].description}
      className={`inline-flex items-center gap-1 rounded-full bg-gap-soft font-medium text-gap-strong ${
        size === "sm" ? "px-2 py-0.5 text-xs" : "px-2.5 py-1 text-sm"
      }`}
    >
      <GapIcon />
      {size === "sm" ? GAP_TYPES[type].short : GAP_TYPES[type].label}
    </span>
  );
}

/** One compartment as a small coloured label, using the map legend's colours. */
export function CompartmentBadge({ id, size = "sm" }: { id: string; size?: "sm" | "md" }) {
  const color = COMPARTMENT_COLORS[id] ?? "#64748b";
  return (
    <span
      data-compartment={id}
      className={`inline-flex items-center gap-1 rounded-full border bg-white font-medium ${
        size === "sm" ? "px-2 py-0.5 text-xs" : "px-2.5 py-1 text-sm"
      }`}
      style={{ borderColor: color, color }}
    >
      <span className="h-2 w-2 rounded-sm" style={{ background: color }} aria-hidden="true" />
      {compartmentName(id)}
    </span>
  );
}

/** Where in the cell a reaction happens: one badge, or "from → to" for transport. */
export function ReactionLocation({ participants, size = "sm" }: { participants: Participant[]; size?: "sm" | "md" }) {
  const { compartments, moves } = reactionLocation(participants);
  if (!compartments.length) return null;
  if (moves.length === 1 && compartments.length === 2) {
    const m = moves[0];
    return (
      <span className="inline-flex flex-wrap items-center gap-1" aria-label={`Moves from ${compartmentName(m.from)} to ${compartmentName(m.to)}`}>
        <CompartmentBadge id={m.from} size={size} />
        <span className="text-faint" aria-hidden="true">→</span>
        <CompartmentBadge id={m.to} size={size} />
      </span>
    );
  }
  return (
    <span className="inline-flex flex-wrap items-center gap-1">
      {compartments.map((c) => (
        <CompartmentBadge key={c} id={c} size={size} />
      ))}
    </span>
  );
}

export function GapIcon({ className = "h-3 w-3" }: { className?: string }) {
  return (
    <svg className={className} viewBox="0 0 12 12" aria-hidden="true">
      <circle cx="6" cy="6" r="4.5" fill="none" stroke="currentColor" strokeWidth="1.6" strokeDasharray="2.4 1.6" />
    </svg>
  );
}

export function CheckBadge({ children }: { children: React.ReactNode }) {
  return (
    <span className="inline-flex items-center gap-1 rounded-full bg-green-50 px-2 py-0.5 text-xs font-medium text-good">
      <svg className="h-3 w-3" viewBox="0 0 12 12" aria-hidden="true">
        <path d="M2.5 6.5l2.2 2.2 4.8-5" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
      </svg>
      {children}
    </span>
  );
}

export function CompartmentTag({ id }: { id: string }) {
  return (
    <span className="inline-flex items-center gap-1 text-xs text-muted" title={COMPARTMENT_NAMES[id] ?? id}>
      <span className="h-2 w-2 rounded-full" style={{ background: COMPARTMENT_COLORS[id] ?? "#94a3b8" }} aria-hidden="true" />
      {COMPARTMENT_NAMES[id] ?? id}
    </span>
  );
}

/** A reaction drawn as substrates → products. Cofactors are shown muted so the main chemistry stands out. */
export function Equation({
  participants,
  reversible,
  showCompartments = false,
  linked = true,
}: {
  participants: Participant[];
  reversible: boolean;
  showCompartments?: boolean;
  linked?: boolean;
}) {
  // Main compounds first, cofactors after.
  const order = (a: Participant, b: Participant) => Number(isCurrency(a.name)) - Number(isCurrency(b.name));
  const left = participants.filter((p) => p.stoichiometry < 0).sort(order);
  const right = participants.filter((p) => p.stoichiometry > 0).sort(order);
  const compartments = new Set(participants.map((p) => p.compartment_id));
  const multi = compartments.size > 1 || showCompartments;
  const side = (ps: Participant[]) =>
    ps.length === 0 ? (
      <span className="text-faint">nothing</span>
    ) : (
      ps.map((p, i) => (
        <span key={`${p.molecule_id}-${p.compartment_id}`} className="inline-flex items-center gap-1">
          {i > 0 && <span className="px-0.5 text-faint">+</span>}
          <MoleculeChip p={p} linked={linked} showCompartment={multi} />
        </span>
      ))
    );
  return (
    <span className="inline-flex flex-wrap items-center gap-x-1 gap-y-1.5 leading-relaxed">
      {side(left)}
      <span className="px-1.5 text-lg text-faint" aria-label={reversible ? "reversible" : "yields"}>
        {reversible ? "⇌" : "→"}
      </span>
      {side(right)}
    </span>
  );
}

function MoleculeChip({ p, linked, showCompartment }: { p: Participant; linked: boolean; showCompartment: boolean }) {
  const minor = isCurrency(p.name);
  const shown = displayName(p.name);
  const cls = minor
    ? "text-muted"
    : "rounded-md bg-surface px-1.5 py-0.5 font-medium text-ink ring-1 ring-inset ring-line";
  const body = (
    <>
      {formatCoefficient(p.stoichiometry)}
      {shown.title ? <abbr title={shown.title} className="no-underline">{shown.label}</abbr> : shown.label}
      {showCompartment && (
        <sub className="ml-0.5 text-[10px] font-normal" style={{ color: COMPARTMENT_COLORS[p.compartment_id] }}>
          {p.compartment_id}
        </sub>
      )}
    </>
  );
  return linked ? (
    <Link href={`/molecules/${p.molecule_id}`} className={`${cls} text-sm hover:text-accent hover:underline`}>
      {body}
    </Link>
  ) : (
    <span className={`${cls} text-sm`}>{body}</span>
  );
}

export function Stat({ value, label, hint }: { value: number | string; label: string; hint?: string }) {
  return (
    <div>
      <div className="text-2xl font-semibold tabular-nums tracking-tight">
        {typeof value === "number" ? value.toLocaleString("en-US") : value}
      </div>
      <div className="text-sm text-muted">{label}</div>
      {hint && <div className="text-xs text-faint">{hint}</div>}
    </div>
  );
}

export function ExternalId({ label, id, href }: { label: string; id: string | null | undefined; href?: string }) {
  if (!id) return null;
  return (
    <div className="flex items-baseline justify-between gap-4 border-b border-line py-2 text-sm last:border-0">
      <dt className="text-muted">{label}</dt>
      <dd className="min-w-0 truncate font-mono text-[13px]">
        {href ? (
          <a className="link" href={href} target="_blank" rel="noreferrer">
            {id}
          </a>
        ) : (
          id
        )}
      </dd>
    </div>
  );
}

export function Section({
  title,
  count,
  action,
  children,
  id,
}: {
  title: string;
  count?: number;
  action?: React.ReactNode;
  children: React.ReactNode;
  id?: string;
}) {
  return (
    <section id={id} className="scroll-mt-24">
      <div className="mb-3 flex items-baseline justify-between gap-4">
        <h2 className="text-lg font-semibold tracking-tight">
          {title}
          {count !== undefined && <span className="ml-2 font-normal text-faint">{count.toLocaleString("en-US")}</span>}
        </h2>
        {action}
      </div>
      {children}
    </section>
  );
}

export function Card({ children, className = "" }: { children: React.ReactNode; className?: string }) {
  return <div className={`rounded-xl border border-line bg-white ${className}`}>{children}</div>;
}

export function Pagination({ page, pageSize, total, href }: { page: number; pageSize: number; total: number; href: (p: number) => string }) {
  const pages = Math.max(1, Math.ceil(total / pageSize));
  if (pages <= 1) return null;
  return (
    <nav aria-label="Pagination" className="mt-6 flex items-center justify-between text-sm">
      <span className="text-muted">
        Page {page} of {pages.toLocaleString("en-US")}
      </span>
      <span className="flex gap-2">
        {page > 1 && (
          <Link className="rounded-md border border-line px-3 py-2 hover:bg-surface" href={href(page - 1)}>
            Previous
          </Link>
        )}
        {page < pages && (
          <Link className="rounded-md border border-line px-3 py-2 hover:bg-surface" href={href(page + 1)}>
            Next
          </Link>
        )}
      </span>
    </nav>
  );
}

export function Completeness({ total, gaps }: { total: number; gaps: number }) {
  const pct = total ? Math.round(((total - gaps) / total) * 100) : 100;
  return (
    <div className="flex shrink-0 items-center gap-2" title={`${total - gaps} of ${total} reactions have a known enzyme and mapped chemistry`}>
      <div className="h-1.5 w-20 overflow-hidden rounded-full bg-gap-soft" aria-hidden="true">
        <div className="h-full rounded-full bg-accent" style={{ width: `${pct}%` }} />
      </div>
      <span className="whitespace-nowrap text-xs tabular-nums text-muted">{pct}% complete</span>
    </div>
  );
}
