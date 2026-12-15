"use client";

import { useEffect, useId, useRef, useState } from "react";
import type { SearchHit } from "@/lib/data";

/**
 * Type a molecule name or identifier and pick from the matches. Submits the molecule id in a hidden
 * input named `name`, so the surrounding form works as a plain GET form.
 */
export function MoleculePicker({
  name,
  label,
  initial,
  placeholder,
}: {
  name: string;
  label: string;
  initial?: { id: string; name: string } | null;
  placeholder?: string;
}) {
  const [q, setQ] = useState(initial?.name ?? "");
  const [picked, setPicked] = useState<{ id: string; name: string } | null>(initial ?? null);
  const [hits, setHits] = useState<SearchHit[]>([]);
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(-1);
  const input = useRef<HTMLInputElement>(null);
  const id = useId();
  const listId = `${id}-list`;

  useEffect(() => {
    const term = q.trim();
    if (term.length < 2 || term === picked?.name) return;
    const ctrl = new AbortController();
    const t = setTimeout(async () => {
      try {
        const res = await fetch(`/api/search?q=${encodeURIComponent(term)}&limit=12`, { signal: ctrl.signal });
        const data = await res.json();
        const molecules = ((data.results ?? []) as SearchHit[]).filter((h) => h.type === "molecule").slice(0, 8);
        setHits(molecules);
        setActive(molecules.length ? 0 : -1);
        setOpen(true);
      } catch {
        /* aborted */
      }
    }, 150);
    return () => {
      clearTimeout(t);
      ctrl.abort();
    };
  }, [q, picked]);

  const shown = q.trim().length < 2 ? [] : hits;

  function choose(h: SearchHit) {
    setPicked({ id: h.id, name: h.label });
    setQ(h.label);
    setOpen(false);
  }

  function onKeyDown(e: React.KeyboardEvent) {
    if (e.key === "ArrowDown") {
      e.preventDefault();
      setOpen(true);
      setActive((a) => Math.min(a + 1, shown.length - 1));
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      setActive((a) => Math.max(a - 1, 0));
    } else if (e.key === "Escape") {
      setOpen(false);
    } else if (e.key === "Enter" && open && shown[active]) {
      // Enter picks the highlighted molecule; a second Enter submits the form.
      e.preventDefault();
      choose(shown[active]);
    }
  }

  return (
    <div className="relative min-w-0 flex-1">
      <label htmlFor={`${id}-input`} className="mb-1 block text-sm font-medium">
        {label}
      </label>
      <input type="hidden" name={name} value={picked?.id ?? ""} />
      <input
        ref={input}
        id={`${id}-input`}
        type="text"
        role="combobox"
        aria-expanded={open && shown.length > 0}
        aria-controls={listId}
        aria-autocomplete="list"
        aria-activedescendant={open && active >= 0 ? `${listId}-${active}` : undefined}
        aria-describedby={`${id}-picked`}
        autoComplete="off"
        value={q}
        onChange={(e) => {
          setQ(e.target.value);
          if (picked && e.target.value !== picked.name) setPicked(null);
        }}
        onFocus={() => shown.length > 0 && !picked && setOpen(true)}
        onBlur={() => setTimeout(() => setOpen(false), 150)}
        onKeyDown={onKeyDown}
        placeholder={placeholder}
        className="w-full rounded-lg border border-line bg-white px-3 py-2.5 text-ink placeholder:text-faint focus:border-accent focus:outline-none focus:ring-2 focus:ring-accent/20"
      />
      <p id={`${id}-picked`} className="mt-1 h-4 text-xs text-muted">
        {picked ? `Picked ${picked.name} (${picked.id})` : q.trim().length >= 2 ? "Pick a molecule from the list" : ""}
      </p>
      {open && shown.length > 0 && (
        <ul id={listId} role="listbox" className="absolute left-0 right-0 z-40 mt-1 max-h-80 overflow-auto rounded-lg border border-line bg-white py-1 shadow-lg">
          {shown.map((h, i) => (
            <li
              key={h.id}
              id={`${listId}-${i}`}
              role="option"
              aria-selected={i === active}
              onMouseDown={(e) => {
                e.preventDefault();
                choose(h);
              }}
              onMouseEnter={() => setActive(i)}
              className={`flex cursor-pointer items-baseline gap-3 px-3 py-2 ${i === active ? "bg-surface" : ""}`}
            >
              <span className="min-w-0 flex-1 truncate text-sm font-medium">{h.label}</span>
              <span className="max-w-[45%] truncate text-xs text-faint">{h.detail}</span>
            </li>
          ))}
        </ul>
      )}
      {open && q.trim().length >= 2 && !shown.length && (
        <p role="status" className="absolute left-0 right-0 z-40 mt-1 rounded-lg border border-line bg-white px-3 py-2 text-sm text-muted shadow-lg">
          No molecules match “{q.trim()}”.
        </p>
      )}
    </div>
  );
}
