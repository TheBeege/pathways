"use client";

import Link from "next/link";
import { useState } from "react";
import { ALWAYS_CITE, FORMATS, bibKey, refWithDoi, type CiteFormat, type CiteTarget } from "@/lib/citation";

/** A compact "Cite this" box: plain text, BibTeX or RIS, with the data version and today's date, to copy or download. */
export function CiteThis({ target }: { target: Omit<CiteTarget, "accessed"> & { accessed?: string } }) {
  const [format, setFormat] = useState<CiteFormat>("text");
  const [copied, setCopied] = useState<string | null>(null);
  // Both the server and the browser use today's UTC date; they can only differ across midnight.
  const [accessed] = useState(() => target.accessed ?? new Date().toISOString().slice(0, 10));

  const full: CiteTarget = { ...target, accessed };
  const text = FORMATS[format].build(full);
  const alsoCite = ALWAYS_CITE.map(refWithDoi).join("\n");

  async function copy(value: string, what: string) {
    try {
      await navigator.clipboard.writeText(value);
      setCopied(what);
    } catch {
      setCopied("failed");
    }
    setTimeout(() => setCopied(null), 2500);
  }

  function download() {
    const f = FORMATS[format];
    const body = format === "text" ? `${text}\n\nPlease also cite:\n${alsoCite}\n` : text;
    const url = URL.createObjectURL(new Blob([body], { type: f.mime }));
    const a = document.createElement("a");
    a.href = url;
    a.download = `${bibKey(full)}.${f.ext}`;
    a.click();
    URL.revokeObjectURL(url);
  }

  return (
    <div className="rounded-xl border border-line bg-surface p-4 text-sm" data-testid="cite-this">
      <div className="flex flex-wrap items-center gap-2" role="group" aria-label="Citation format">
        {(Object.keys(FORMATS) as CiteFormat[]).map((k) => (
          <button
            key={k}
            type="button"
            aria-pressed={format === k}
            onClick={() => setFormat(k)}
            className={`rounded-md border px-2.5 py-1 text-xs font-medium ${
              format === k ? "border-accent bg-white text-accent" : "border-line text-muted hover:text-ink"
            }`}
          >
            {FORMATS[k].label}
          </button>
        ))}
      </div>
      <pre
        className="mt-3 max-h-56 overflow-auto whitespace-pre-wrap break-words rounded-lg border border-line bg-white p-3 font-mono text-xs leading-5 text-ink"
        aria-label={`Citation as ${FORMATS[format].label}`}
        tabIndex={0}
        data-testid="citation-text"
        suppressHydrationWarning
      >
        {text}
      </pre>
      <div className="mt-3 flex flex-wrap items-center gap-2">
        <button
          type="button"
          onClick={() => copy(text, "citation")}
          className="rounded-lg border border-line bg-white px-3 py-1.5 font-medium hover:border-accent hover:text-accent"
        >
          Copy
        </button>
        <button
          type="button"
          onClick={download}
          className="rounded-lg border border-line bg-white px-3 py-1.5 font-medium hover:border-accent hover:text-accent"
        >
          Download .{FORMATS[format].ext}
        </button>
        <span aria-live="polite" className="text-xs text-muted">
          {copied === "failed" ? "Couldn't copy. Select the text instead." : copied ? "Copied." : ""}
        </span>
      </div>
      <p className="mt-3 text-xs leading-5 text-muted">
        Please also cite the model the data comes from:{" "}
        {ALWAYS_CITE.map((r, i) => (
          <span key={r.short}>
            {i > 0 && " and "}
            <a className="link" href={`https://doi.org/${r.doi}`}>
              {r.short}
            </a>
          </span>
        ))}{" "}
        (
        <button type="button" className="link" onClick={() => copy(alsoCite, "also")}>
          copy both
        </button>
        ). If you used a monthly data release, cite that instead of the live site.{" "}
        <Link className="link" href="/cite">
          How to cite Pathways and its sources
        </Link>
        .
      </p>
    </div>
  );
}
