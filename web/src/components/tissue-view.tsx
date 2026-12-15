"use client";
/** Tissue view for pathway maps: pick a tissue (and optionally a second to compare), and the key. */
import { useEffect, useState, useSyncExternalStore } from "react";
import {
  COMPARE_A,
  COMPARE_B,
  COMPARE_GRADIENT,
  COMPARE_MAX_LOG2,
  TISSUE_GRADIENT,
  TISSUE_MAX,
  TISSUE_NO_DATA,
  tissueLabel,
  type TissueLevel,
} from "@/lib/tissue-scale";

export interface TissueView {
  tissue: string | null;
  vs: string | null;
  levels: Record<string, Record<string, TissueLevel>> | null;
  loading: boolean;
  error: string | null;
  set: (tissue: string | null, vs?: string | null) => void;
}

const URL_EVENT = "pathways:tissue-url";
const subscribe = (cb: () => void) => {
  window.addEventListener(URL_EVENT, cb);
  window.addEventListener("popstate", cb);
  return () => {
    window.removeEventListener(URL_EVENT, cb);
    window.removeEventListener("popstate", cb);
  };
};

/** The picked tissues live in the URL (?tissue=liver&vs=…), so a view can be shared. */
export function useTissueView(pathwayId: string, tissues: string[]): TissueView {
  const search = useSyncExternalStore(
    subscribe,
    () => window.location.search,
    () => "",
  );
  const sp = new URLSearchParams(search);
  const rawT = sp.get("tissue");
  const tissue = rawT && tissues.includes(rawT) ? rawT : null;
  const rawV = sp.get("vs");
  const vs = tissue && rawV && rawV !== tissue && tissues.includes(rawV) ? rawV : null;
  const key = tissue ? `${tissue}|${vs ?? ""}` : null;
  const [result, setResult] = useState<{ key: string; levels: TissueView["levels"]; error: string | null } | null>(null);

  useEffect(() => {
    if (!tissue) return;
    const ctl = new AbortController();
    const qs = new URLSearchParams({ tissue });
    if (vs) qs.set("vs", vs);
    const k = `${tissue}|${vs ?? ""}`;
    fetch(`/api/pathways/${encodeURIComponent(pathwayId)}/tissue?${qs}`, { signal: ctl.signal })
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error(`HTTP ${r.status}`))))
      .then((d) => setResult({ key: k, levels: d.levels, error: null }))
      .catch((e) => {
        if (e.name !== "AbortError") setResult({ key: k, levels: null, error: "Couldn't load expression data. Try again in a moment." });
      });
    return () => ctl.abort();
  }, [pathwayId, tissue, vs]);

  const set = (t: string | null, v: string | null = null) => {
    const next = t && v && v !== t ? v : null;
    const url = new URL(window.location.href);
    if (t) url.searchParams.set("tissue", t);
    else url.searchParams.delete("tissue");
    if (t && next) url.searchParams.set("vs", next);
    else url.searchParams.delete("vs");
    window.history.replaceState(window.history.state, "", url);
    window.dispatchEvent(new Event(URL_EVENT));
  };

  const current = result && result.key === key ? result : null;
  return {
    tissue,
    vs,
    levels: current?.levels ?? null,
    loading: !!key && !current,
    error: current?.error ?? null,
    set,
  };
}

export function TissuePicker({ view, tissues }: { view: TissueView; tissues: string[] }) {
  return (
    <span className="flex flex-wrap items-center gap-2">
      <label className="flex items-center gap-2">
        <span>Tissue:</span>
        <select
          value={view.tissue ?? ""}
          onChange={(e) => view.set(e.target.value || null, view.vs)}
          className="rounded-md border border-line bg-white px-2 py-1 text-sm"
          title="Color reactions by how much of their enzymes this tissue makes (Human Protein Atlas RNA)"
          data-testid="tissue-picker"
        >
          <option value="">Off</option>
          {tissues.map((t) => (
            <option key={t} value={t}>
              {tissueLabel(t)}
            </option>
          ))}
        </select>
      </label>
      {view.tissue && (
        <label className="flex items-center gap-2">
          <span className="text-muted">compare with</span>
          <select
            value={view.vs ?? ""}
            onChange={(e) => view.set(view.tissue, e.target.value || null)}
            className="rounded-md border border-line bg-white px-2 py-1 text-sm"
            data-testid="tissue-compare"
          >
            <option value="">Nothing</option>
            {tissues
              .filter((t) => t !== view.tissue)
              .map((t) => (
                <option key={t} value={t}>
                  {tissueLabel(t)}
                </option>
              ))}
          </select>
        </label>
      )}
      {view.loading && (
        <span role="status" className="text-xs text-muted">
          Loading…
        </span>
      )}
      {view.error && (
        <span role="alert" className="text-xs text-red-700">
          {view.error}
        </span>
      )}
    </span>
  );
}

const rgb = (c: number[]) => `rgb(${c.join(",")})`;

/** What the tissue colors mean, for the map key. */
export function TissueLegend({ view }: { view: TissueView }) {
  if (!view.tissue || !view.levels) return null;
  const a = tissueLabel(view.tissue);
  const faded = (
    <span className="flex items-center gap-1.5">
      <span className="h-2.5 w-2.5 rounded-full opacity-40 ring-1 ring-black/20" style={{ background: TISSUE_NO_DATA }} />
      faded = barely made in {view.vs ? "either tissue" : "this tissue"} (HPA RNA, nTPM &lt; 1)
    </span>
  );
  const noData = (
    <span className="flex items-center gap-1.5">
      <span className="h-2.5 w-2.5 rounded-full ring-1 ring-black/20" style={{ background: TISSUE_NO_DATA }} /> no enzyme data
    </span>
  );
  if (view.vs) {
    const b = tissueLabel(view.vs);
    const fold = 2 ** COMPARE_MAX_LOG2;
    return (
      <span className="flex flex-wrap items-center gap-x-3 gap-y-1" data-testid="tissue-legend">
        <span className="flex items-center gap-1.5">
          <span style={{ color: rgb(COMPARE_B) }} className="font-medium">
            {b}
          </span>
          <span
            className="h-2.5 w-16 rounded-sm ring-1 ring-black/10"
            style={{ background: COMPARE_GRADIENT }}
            role="img"
            aria-label={`Purple where ${b} makes more, green where ${a} makes more, pale where they are about the same; full color at ${fold} times or more`}
          />
          <span style={{ color: rgb(COMPARE_A) }} className="font-medium">
            {a}
          </span>
          <span>higher (full color at {fold}×)</span>
        </span>
        {faded}
        {noData}
      </span>
    );
  }
  return (
    <span className="flex flex-wrap items-center gap-x-3 gap-y-1" data-testid="tissue-legend">
      <span className="flex items-center gap-1.5">
        <span>{a}: 1</span>
        <span
          className="h-2.5 w-16 rounded-sm ring-1 ring-black/10"
          style={{ background: TISSUE_GRADIENT }}
          role="img"
          aria-label={`Pale yellow at 1 nTPM through green and blue to navy at ${TISSUE_MAX.toLocaleString("en-US")} nTPM or more, on a log scale`}
        />
        <span>{TISSUE_MAX.toLocaleString("en-US")}+ nTPM</span>
      </span>
      {faded}
      {noData}
    </span>
  );
}
