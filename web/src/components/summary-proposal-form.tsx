"use client";

import Link from "next/link";
import { useActionState, useId, useState } from "react";
import type { ActionState } from "@/app/actions";
import { proposeSummaryAction } from "@/app/summary-actions";

const MIN = 80;
const MAX = 1500;

/** "Write one?": a short form for a plain-language pathway summary, reviewed by a curator. */
export function SummaryProposalForm({
  pathwayId,
  pathwayName,
  signedIn,
  label,
  pendingProposals,
}: {
  pathwayId: string;
  pathwayName: string;
  signedIn: boolean;
  label: string;
  pendingProposals: number;
}) {
  const [open, setOpen] = useState(false);
  const [text, setText] = useState("");
  const [state, action, pending] = useActionState<ActionState, FormData>(proposeSummaryAction, {});
  const id = useId();

  if (state.ok) {
    return (
      <span role="status" className="block rounded-lg border border-accent/30 bg-accent-soft px-3 py-2 text-sm text-accent-strong">
        Thanks. A curator will read your summary; you&apos;ll get a notification when it&apos;s on the page.
      </span>
    );
  }
  if (!open) {
    return (
      <span className="inline-flex flex-wrap items-center gap-x-2">
        <button type="button" onClick={() => setOpen(true)} className="link text-sm">
          {label}
        </button>
        {pendingProposals > 0 && (
          <span className="text-xs text-faint">
            ({pendingProposals} waiting for review)
          </span>
        )}
      </span>
    );
  }
  if (!signedIn) {
    return (
      <span className="block rounded-xl border border-dashed border-line p-4 text-sm">
        <span className="block font-medium text-ink">Help explain {pathwayName}</span>
        <span className="mt-1 block text-muted">Sign in so we can credit you, then write a short summary here.</span>
        <Link
          href={`/signin?next=${encodeURIComponent(`/pathways/${pathwayId}`)}`}
          className="mt-3 inline-flex rounded-lg bg-accent px-4 py-2 text-sm font-medium text-white hover:bg-accent-strong"
        >
          Sign in to write a summary
        </Link>
      </span>
    );
  }
  return (
    <form action={action} className="mt-2 block w-full space-y-3 rounded-xl border border-line bg-white p-5 text-sm" aria-label="Write a summary">
      <input type="hidden" name="pathwayId" value={pathwayId} />
      <label htmlFor={`${id}-text`} className="block font-medium text-ink">
        Summary of {pathwayName}
      </label>
      <p id={`${id}-help`} className="text-muted">
        Two to five sentences for a curious student: what goes in, what comes out, why the body needs it, and where it
        mainly happens. Use your own words; don&apos;t paste text from textbooks or other sites. It&apos;s shared under CC BY
        4.0 with your name.
      </p>
      <textarea
        id={`${id}-text`}
        name="text"
        required
        minLength={MIN}
        maxLength={MAX}
        rows={5}
        value={text}
        onChange={(e) => setText(e.target.value)}
        aria-describedby={`${id}-help ${id}-count`}
        className="w-full rounded-lg border border-line bg-white px-3 py-2 text-sm text-ink focus:border-accent focus:outline-none focus:ring-2 focus:ring-accent/20"
      />
      <p id={`${id}-count`} className="text-xs text-faint">
        {text.length} / {MAX} characters{text.length < MIN ? ` (at least ${MIN})` : ""}
      </p>
      {state.error && (
        <p role="alert" className="text-sm text-red-700">
          {state.error}
        </p>
      )}
      <div className="flex gap-2">
        <button
          type="submit"
          disabled={pending || text.trim().length < MIN}
          className="rounded-lg bg-accent px-4 py-2 font-medium text-white hover:bg-accent-strong disabled:cursor-not-allowed disabled:opacity-50"
        >
          {pending ? "Sending…" : "Send for review"}
        </button>
        <button type="button" onClick={() => setOpen(false)} className="rounded-lg border border-line px-4 py-2 hover:bg-surface">
          Cancel
        </button>
      </div>
    </form>
  );
}
