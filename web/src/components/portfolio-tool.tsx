"use client";

import Link from "next/link";
import { useState } from "react";
import type { PortfolioResult } from "@/lib/landscape";

const EXAMPLE = `HK2
LDHA
PMID 23185017
10.1038/nature09267
ENSG00000111640`;

export function PortfolioTool() {
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<PortfolioResult | null>(null);

  async function run(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const res = await fetch("/api/landscape/compare", { method: "POST", body: text });
      const body = await res.json();
      if (!res.ok) throw new Error(body.error ?? "Something went wrong.");
      setResult(body);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  }

  const maxTouched = Math.max(1, ...(result?.areas.map((a) => a.touched) ?? [1]));

  return (
    <div>
      <form onSubmit={run}>
        <label htmlFor="portfolio" className="block font-medium">
          Genes, papers or grant abstracts
        </label>
        <p id="portfolio-help" className="mt-1 text-sm text-muted">
          One item per line, or paste whole abstracts. Recognised: gene symbols written in capitals (HK2), Ensembl and
          UniProt ids, PubMed ids (PMID 12345678) and DOIs. Nothing you paste is stored.
        </p>
        <textarea
          id="portfolio"
          aria-describedby="portfolio-help"
          value={text}
          onChange={(e) => setText(e.target.value)}
          rows={8}
          className="mt-3 w-full rounded-lg border border-line p-3 font-mono text-sm"
          placeholder={EXAMPLE}
        />
        <div className="mt-3 flex flex-wrap gap-3">
          <button
            disabled={busy || !text.trim()}
            className="rounded-md bg-accent px-4 py-2 font-medium text-white hover:bg-accent-strong disabled:opacity-50"
          >
            {busy ? "Comparing…" : "Compare with the gaps"}
          </button>
          <button type="button" onClick={() => setText(EXAMPLE)} className="rounded-md border border-line px-4 py-2 text-sm hover:bg-surface">
            Try an example
          </button>
        </div>
      </form>
      {error && (
        <p role="alert" className="mt-4 text-sm text-red-700">
          {error}
        </p>
      )}
      {result && (
        <div className="mt-8 space-y-10" aria-live="polite">
          <section aria-labelledby="by-area">
            <h2 id="by-area" className="text-xl font-semibold">
              Where your items land
            </h2>
            <p className="mt-1 text-sm text-muted">
              {result.matched.length} item{result.matched.length === 1 ? "" : "s"} matched. Areas your items don&apos;t touch
              are listed too, with how many of their steps have no known enzyme.
            </p>
            <table className="mt-4 w-full text-left text-sm">
              <thead className="text-muted">
                <tr className="border-b border-line">
                  <th className="py-2 pr-4 font-medium">Area</th>
                  <th className="py-2 pr-4 text-right font-medium">Steps your items touch</th>
                  <th className="w-1/4 py-2 pr-4 font-medium">
                    <span className="sr-only">Bar</span>
                  </th>
                  <th className="py-2 text-right font-medium">Steps with no known enzyme</th>
                </tr>
              </thead>
              <tbody>
                {result.areas.map((a) => (
                  <tr key={a.id} className="border-b border-line/70">
                    <td className="py-2 pr-4">
                      <Link href={`/landscape/${a.id}`}>{a.name}</Link>
                    </td>
                    <td className="py-2 pr-4 text-right tabular-nums">
                      {a.touched ? a.touched : <span className="font-medium text-gap-strong">none</span>}
                    </td>
                    <td className="py-2 pr-4">
                      <div className="h-2 rounded bg-[#0d9488]" style={{ width: `${(a.touched / maxTouched) * 100}%` }} aria-hidden="true" />
                    </td>
                    <td className="py-2 text-right tabular-nums">
                      {a.noEnzyme} of {a.reactions}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </section>
          <section aria-labelledby="matches">
            <h2 id="matches" className="text-xl font-semibold">
              How each item was matched
            </h2>
            {result.matched.length ? (
              <table className="mt-3 w-full text-left text-sm">
                <thead className="text-muted">
                  <tr className="border-b border-line">
                    <th className="py-2 pr-4 font-medium">Item</th>
                    <th className="py-2 pr-4 font-medium">Matched as</th>
                    <th className="py-2 pr-4 text-right font-medium">Steps</th>
                    <th className="py-2 font-medium">Areas</th>
                  </tr>
                </thead>
                <tbody>
                  {result.matched.map((m) => (
                    <tr key={m.token} className="border-b border-line/70">
                      <td className="py-1.5 pr-4 font-mono">{m.token}</td>
                      <td className="py-1.5 pr-4 text-muted">{m.how}</td>
                      <td className="py-1.5 pr-4 text-right tabular-nums">{m.reactions}</td>
                      <td className="py-1.5 text-muted">{m.areas.join(", ") || "not in a metabolic pathway"}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            ) : (
              <p className="mt-2 text-sm text-muted">Nothing matched a gene or a cited paper.</p>
            )}
            {result.unmatched.length > 0 && (
              <p className="mt-3 text-sm text-muted">
                Not found: <span className="font-mono">{result.unmatched.join(", ")}</span>. A paper is only found if it is
                already cited for a step.
              </p>
            )}
          </section>
        </div>
      )}
    </div>
  );
}
