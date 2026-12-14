"use client";

import Link from "next/link";
import { useState, useTransition } from "react";
import { overlayAction } from "@/app/actions";
import type { OverlayResult } from "@/lib/overlay";
import { HIT_COLOR, divergingColor, saveOverlay, useOverlay } from "@/lib/overlay-store";

const EXAMPLE = `# Glycolysis up, TCA cycle down (made-up example)
gene\tlog2FC
HK2\t2.1
PFKP\t1.8
ALDOA\t1.2
GAPDH\t1.4
PGK1\t1.6
ENO1\t1.1
PKM\t2.4
LDHA\t2.9
SLC2A1\t2.2
CS\t-1.1
IDH2\t-0.9
OGDH\t-1.3
SDHB\t-1.6
FH\t-1.2
MDH2\t-0.8
L-lactate\t3.1
pyruvate\t1.0
citrate\t-1.4
succinate\t-0.6`;

const fmtP = (p: number) => (p < 0.001 ? p.toExponential(1) : p.toFixed(3));

export function OverlayTool() {
  const current = useOverlay();
  const [text, setText] = useState("");
  const [name, setName] = useState("");
  const [result, setResult] = useState<OverlayResult | null>(null);
  const [pending, start] = useTransition();
  const [error, setError] = useState<string | null>(null);

  const run = () => {
    setError(null);
    start(async () => {
      try {
        const r = await overlayAction(text);
        setResult(r);
        if (r.hits.length) {
          const genes: Record<string, number | null> = {};
          const molecules: Record<string, number | null> = {};
          for (const h of r.hits) (h.kind === "gene" ? genes : molecules)[h.id] = h.value;
          saveOverlay({ name: name.trim() || "My data", createdAt: Date.now(), hasValues: r.hasValues, genes, molecules });
        }
      } catch {
        setError("Something went wrong mapping your list. Please try again.");
      }
    });
  };

  const genes = result?.hits.filter((h) => h.kind === "gene") ?? [];
  const mols = result?.hits.filter((h) => h.kind === "molecule") ?? [];
  const maxAbs = Math.max(1, ...(result?.hits.map((h) => Math.abs(h.value ?? 0)) ?? [1]));

  return (
    <div className="space-y-8">
      {current && !result && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-violet-200 bg-violet-50 px-4 py-3 text-sm">
          <span>
            <span className="font-medium">Overlay on:</span> {current.name}, with {Object.keys(current.genes).length} genes
            and {Object.keys(current.molecules).length} metabolites. Pathway maps are colored with it.
          </span>
          <button onClick={() => saveOverlay(null)} className="rounded-md border border-violet-300 bg-white px-2.5 py-1 hover:bg-violet-100">
            Clear overlay
          </button>
        </div>
      )}
      <div className="grid gap-4 lg:grid-cols-[1fr_16rem]">
        <div>
          <label htmlFor="overlay-text" className="mb-1 block text-sm font-medium">
            Genes or metabolites
          </label>
          <textarea
            id="overlay-text"
            value={text}
            onChange={(e) => setText(e.target.value)}
            rows={12}
            spellCheck={false}
            className="w-full rounded-lg border border-line px-3 py-2 font-mono text-sm focus:border-accent focus:outline-none focus:ring-2 focus:ring-accent/20"
            placeholder={"HK2\t2.1\nPKM\t2.4\nL-lactate\t3.1\n…"}
          />
        </div>
        <div className="space-y-4 text-sm">
          <div>
            <label htmlFor="overlay-name" className="mb-1 block font-medium">
              Name (optional)
            </label>
            <input
              id="overlay-name"
              value={name}
              onChange={(e) => setName(e.target.value)}
              className="w-full rounded-lg border border-line px-3 py-2"
              placeholder="e.g. Hypoxia vs normoxia"
            />
          </div>
          <div className="text-muted">
            <p className="font-medium text-ink">Accepted identifiers</p>
            <p className="mt-1">
              Genes: HGNC symbol, Ensembl, UniProt or NCBI Gene. Metabolites: name, ChEBI, HMDB, KEGG, MetaNetX or PubChem.
              Separate values with a tab, comma or space.
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            <button
              onClick={run}
              disabled={pending || !text.trim()}
              className="rounded-lg bg-accent px-4 py-2 font-medium text-white hover:bg-accent-strong disabled:opacity-60"
            >
              {pending ? "Mapping…" : "Map my data"}
            </button>
            <button
              onClick={() => {
                setText(EXAMPLE);
                setName("Example: Warburg shift");
              }}
              className="rounded-lg border border-line px-3 py-2 hover:bg-surface"
            >
              Load example
            </button>
          </div>
          {error && (
            <p role="alert" className="text-red-700">
              {error}
            </p>
          )}
        </div>
      </div>

      {result && (
        <div className="space-y-8" aria-live="polite">
          <div className="rounded-xl border border-line bg-surface px-4 py-3 text-sm">
            Matched <strong>{genes.length}</strong> genes and <strong>{mols.length}</strong> metabolites
            {result.unmatched.length > 0 && <>; {result.unmatched.length} not found</>}.{" "}
            {result.hits.length > 0 && "The overlay is on: open any pathway to see it on the map."}
          </div>

          {result.enrichment.length > 0 && (
            <section>
              <h2 className="text-xl font-semibold tracking-tight">Pathways with your hits</h2>
              <p className="mt-1 text-sm text-muted">
                Ranked by over-representation (hypergeometric test, Benjamini–Hochberg adjusted). Size counts genes and
                metabolites in the pathway.
              </p>
              <div className="mt-4 overflow-x-auto rounded-xl border border-line">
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
                    {result.enrichment.slice(0, 40).map((e) => (
                      <tr key={e.id} className={e.q < 0.05 ? "bg-violet-50/50" : ""}>
                        <td className="px-4 py-2.5">
                          <Link className="link font-medium" href={`/pathways/${e.id}`}>
                            {e.name}
                          </Link>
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
                    ))}
                  </tbody>
                </table>
              </div>
            </section>
          )}

          {result.hits.length > 0 && (
            <section>
              <h2 className="text-xl font-semibold tracking-tight">Matched</h2>
              <ul className="mt-3 flex flex-wrap gap-1.5">
                {result.hits.map((h) => (
                  <li key={`${h.kind}:${h.id}`}>
                    <Link
                      href={h.kind === "gene" ? `/genes/${h.id}` : `/molecules/${h.id}`}
                      className="inline-flex items-center gap-1.5 rounded-md border border-line px-2 py-1 text-xs hover:bg-surface"
                      title={h.input}
                    >
                      <span
                        className="h-2.5 w-2.5 rounded-sm ring-1 ring-black/10"
                        style={{ background: h.value === null ? HIT_COLOR : divergingColor(h.value / maxAbs) }}
                      />
                      {h.label}
                      {h.value !== null && <span className="tabular-nums text-faint">{h.value}</span>}
                    </Link>
                  </li>
                ))}
              </ul>
            </section>
          )}

          {result.unmatched.length > 0 && (
            <section>
              <h2 className="text-base font-semibold">Not found ({result.unmatched.length})</h2>
              <p className="mt-1 text-sm text-muted">{result.unmatched.slice(0, 200).join(", ")}</p>
            </section>
          )}
        </div>
      )}
    </div>
  );
}
