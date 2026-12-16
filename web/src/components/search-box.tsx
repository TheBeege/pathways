"use client";

import { useRouter } from "next/navigation";
import { useEffect, useId, useRef, useState } from "react";
import type { SearchHit } from "@/lib/data";

const TYPE_LABEL: Record<SearchHit["type"], string> = {
  pathway: "Pathway",
  gene: "Gene",
  molecule: "Molecule",
  reaction: "Reaction",
};
const TYPE_STYLE: Record<SearchHit["type"], string> = {
  pathway: "bg-accent-soft text-accent-strong",
  gene: "bg-violet-100 text-violet-800",
  molecule: "bg-sky-100 text-sky-800",
  reaction: "bg-slate-100 text-slate-700",
};

export function SearchBox({
  large = false,
  autoFocus = false,
  initial = "",
}: {
  large?: boolean;
  autoFocus?: boolean;
  /** Start with this text, e.g. the query on the results page, so it can be refined instead of retyped. */
  initial?: string;
}) {
  const router = useRouter();
  const [q, setQ] = useState(initial);
  const [hits, setHits] = useState<SearchHit[]>([]);
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(-1);
  const input = useRef<HTMLInputElement>(null);
  const listId = useId();

  useEffect(() => {
    const term = q.trim();
    // Don't pop suggestions open over the results for the query the page was opened with.
    if (term.length < 2 || q === initial) return;
    const ctrl = new AbortController();
    const t = setTimeout(async () => {
      try {
        const res = await fetch(`/api/search?q=${encodeURIComponent(term)}&limit=5`, { signal: ctrl.signal });
        const data = await res.json();
        setHits(data.results ?? []);
        setActive(-1);
        setOpen(true);
      } catch {
        /* aborted */
      }
    }, 150);
    return () => {
      clearTimeout(t);
      ctrl.abort();
    };
  }, [q, initial]);

  // "/" focuses search from anywhere, as on most reference sites.
  useEffect(() => {
    if (large) return;
    const onKey = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement;
      if (e.key === "/" && !["INPUT", "TEXTAREA", "SELECT"].includes(el.tagName) && !el.isContentEditable) {
        e.preventDefault();
        input.current?.focus();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [large]);

  const shown = q.trim().length < 2 ? [] : hits;

  function go(href: string) {
    setOpen(false);
    setQ("");
    input.current?.blur();
    router.push(href);
  }

  function onKeyDown(e: React.KeyboardEvent) {
    if (e.key === "ArrowDown") {
      e.preventDefault();
      setOpen(true);
      setActive((a) => Math.min(a + 1, shown.length - 1));
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      setActive((a) => Math.max(a - 1, -1));
    } else if (e.key === "Escape") {
      setOpen(false);
    } else if (e.key === "Enter") {
      e.preventDefault();
      if (active >= 0 && shown[active]) go(shown[active].href);
      else if (q.trim()) go(`/search?q=${encodeURIComponent(q.trim())}`);
    }
  }

  return (
    <div className="relative">
      <label htmlFor={`${listId}-input`} className="sr-only">
        Search pathways, molecules, genes and reactions
      </label>
      <div className="relative">
        <svg
          className={`pointer-events-none absolute top-1/2 -translate-y-1/2 text-faint ${large ? "left-4 h-5 w-5" : "left-3 h-4 w-4"}`}
          viewBox="0 0 20 20"
          fill="none"
          stroke="currentColor"
          strokeWidth="2"
          aria-hidden="true"
        >
          <circle cx="8.5" cy="8.5" r="5.5" />
          <path d="M13 13l4 4" strokeLinecap="round" />
        </svg>
        <input
          ref={input}
          id={`${listId}-input`}
          type="search"
          role="combobox"
          aria-expanded={open && shown.length > 0}
          aria-controls={listId}
          aria-activedescendant={active >= 0 ? `${listId}-${active}` : undefined}
          autoComplete="off"
          autoFocus={autoFocus}
          value={q}
          onChange={(e) => setQ(e.target.value)}
          onFocus={() => shown.length > 0 && setOpen(true)}
          onBlur={() => setTimeout(() => setOpen(false), 150)}
          onKeyDown={onKeyDown}
          placeholder={large ? "Try glucose, HK1, glycolysis, or EC 2.7.1.1" : "Search, e.g. LDHA"}
          className={`w-full rounded-lg border border-line bg-white text-ink placeholder:text-faint focus:border-accent focus:outline-none focus:ring-2 focus:ring-accent/20 ${
            large ? "py-4 pl-12 pr-4 text-lg shadow-sm" : "py-2 pl-9 pr-3 text-sm"
          }`}
        />
      </div>
      {open && shown.length > 0 && (
        <ul
          id={listId}
          role="listbox"
          className="absolute left-0 right-0 z-40 mt-1 max-h-[70vh] overflow-auto rounded-lg border border-line bg-white py-1 shadow-lg"
        >
          {shown.map((h, i) => (
            <li
              key={`${h.type}-${h.id}`}
              id={`${listId}-${i}`}
              role="option"
              aria-selected={i === active}
              onMouseDown={(e) => {
                e.preventDefault();
                go(h.href);
              }}
              onMouseEnter={() => setActive(i)}
              className={`flex cursor-pointer items-center gap-3 px-3 py-2 ${i === active ? "bg-surface" : ""}`}
            >
              <span className={`w-20 shrink-0 rounded px-1.5 py-0.5 text-center text-xs font-medium ${TYPE_STYLE[h.type]}`}>
                {TYPE_LABEL[h.type]}
              </span>
              <span className="min-w-0 flex-1 truncate text-sm font-medium">{h.label}</span>
              <span className="hidden max-w-[40%] truncate text-xs text-faint sm:block">{h.detail}</span>
            </li>
          ))}
          <li
            role="option"
            aria-selected={false}
            onMouseDown={(e) => {
              e.preventDefault();
              go(`/search?q=${encodeURIComponent(q.trim())}`);
            }}
            className="cursor-pointer border-t border-line px-3 py-2 text-sm text-accent hover:bg-surface"
          >
            See all results for “{q.trim()}”
          </li>
        </ul>
      )}
    </div>
  );
}
