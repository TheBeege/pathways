"use client";

import { useState } from "react";

/** Copy the briefing as plain text (figures, definitions and caveats travel together), or print it. */
export function BriefActions({ text }: { text: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <div className="flex flex-wrap gap-3 print:hidden">
      <button
        type="button"
        onClick={async () => {
          await navigator.clipboard.writeText(text);
          setCopied(true);
          setTimeout(() => setCopied(false), 2500);
        }}
        className="rounded-md bg-accent px-3.5 py-2 text-sm font-medium text-white hover:bg-accent-strong"
      >
        {copied ? "Copied" : "Copy as text"}
      </button>
      <button
        type="button"
        onClick={() => window.print()}
        className="rounded-md border border-line px-3.5 py-2 text-sm hover:bg-surface"
      >
        Print or save as PDF
      </button>
      <span role="status" className="sr-only">
        {copied ? "Briefing copied to the clipboard" : ""}
      </span>
    </div>
  );
}
