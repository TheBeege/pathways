"use client";

import { useId } from "react";

/**
 * The "Find on this map" box: type a gene, metabolite or reaction ID, then step through the
 * matches with Enter / Shift+Enter or the arrow buttons. Escape clears it.
 */
export function MapSearch({
  query,
  onQuery,
  count,
  index,
  onStep,
  hidden,
  onShowHidden,
}: {
  query: string;
  onQuery: (q: string) => void;
  count: number;
  /** Position of the current match, from 0. */
  index: number;
  onStep: (delta: 1 | -1) => void;
  /** Matches among reactions the map doesn't draw right now (side reactions on the main route view). */
  hidden: number;
  onShowHidden: () => void;
}) {
  const id = useId();
  const active = query.trim().length >= 2;
  return (
    <div
      role="search"
      className="absolute left-3 top-3 z-20 flex max-w-[calc(100%-1.5rem)] flex-wrap items-center gap-1.5 rounded-lg bg-white/95 px-2 py-1.5 text-sm shadow-sm ring-1 ring-line"
    >
      <label htmlFor={id} className="sr-only">
        Find on this map
      </label>
      <input
        id={id}
        type="search"
        value={query}
        placeholder="Find on map…"
        autoComplete="off"
        spellCheck={false}
        onChange={(e) => onQuery(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Enter") {
            e.preventDefault();
            if (count) onStep(e.shiftKey ? -1 : 1);
          } else if (e.key === "Escape" && query) {
            e.preventDefault();
            onQuery("");
          }
        }}
        title="Type a gene, metabolite or reaction ID. Enter goes to the next match, Shift+Enter to the previous one."
        className="w-44 rounded-md border border-line px-2 py-1 text-sm outline-none focus-visible:ring-2 focus-visible:ring-accent sm:w-56"
      />
      {active && (
        <>
          <span role="status" className="min-w-[4.5rem] text-center tabular-nums text-muted" data-testid="map-search-count">
            {count ? `${index + 1} of ${count}` : "No matches"}
          </span>
          <button
            type="button"
            onClick={() => onStep(-1)}
            disabled={count < 2}
            aria-label="Previous match"
            className="rounded-md px-1.5 py-0.5 hover:bg-surface disabled:opacity-40"
          >
            ◀
          </button>
          <button
            type="button"
            onClick={() => onStep(1)}
            disabled={count < 2}
            aria-label="Next match"
            className="rounded-md px-1.5 py-0.5 hover:bg-surface disabled:opacity-40"
          >
            ▶
          </button>
          {hidden > 0 && (
            <button type="button" onClick={onShowHidden} className="link basis-full text-left text-xs">
              {hidden} more in side reactions not drawn: draw all reactions
            </button>
          )}
        </>
      )}
    </div>
  );
}
