"use client";

import Link from "next/link";
import { useActionState, useId } from "react";
import type { ActionState } from "@/app/actions";
import { resolveSummaryAction } from "@/app/summary-actions";
import type { SummaryProposalView } from "@/lib/summaries";

const STATUS = { open: "Waiting for review", accepted: "Accepted", rejected: "Not used" } as const;

/** Suggested pathway summaries. Curators can tidy the wording, then accept or reject. */
export function SummaryReviewList({ proposals, curator }: { proposals: SummaryProposalView[]; curator: boolean }) {
  return (
    <ul className="space-y-4">
      {proposals.map((p) => (
        <li key={p.id} className={`rounded-xl border p-4 text-sm ${p.status === "open" ? "border-amber-200 bg-amber-50/40" : "border-line bg-white"}`}>
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <p className="font-medium">
              Summary of{" "}
              <Link className="link" href={`/pathways/${p.pathway_id}`}>
                {p.pathway_name}
              </Link>
            </p>
            <span className="text-xs text-faint">{STATUS[p.status]}</span>
          </div>
          <p className="mt-1 text-xs text-faint">
            By{" "}
            <Link className="link" href={`/contributors/${encodeURIComponent(p.user_id)}`}>
              {p.user_name}
            </Link>{" "}
            on {p.created_at.slice(0, 10)}
            {p.resolver_name && ` · reviewed by ${p.resolver_name}`}
            {p.resolution_note && `: ${p.resolution_note}`}
          </p>
          {curator && p.status === "open" ? (
            <ReviewForm proposal={p} />
          ) : (
            <p className="mt-2 whitespace-pre-wrap">{p.text}</p>
          )}
        </li>
      ))}
    </ul>
  );
}

function ReviewForm({ proposal }: { proposal: SummaryProposalView }) {
  const [state, action, pending] = useActionState<ActionState, FormData>(resolveSummaryAction, {});
  const id = useId();
  if (state.ok) return <p role="status" className="mt-2 text-muted">Done.</p>;
  return (
    <form action={action} className="mt-3 space-y-3">
      <input type="hidden" name="id" value={proposal.id} />
      {proposal.current && (
        <details className="text-xs text-muted">
          <summary className="cursor-pointer">Current summary on the page</summary>
          <p className="mt-1 whitespace-pre-wrap">{proposal.current}</p>
        </details>
      )}
      <div>
        <label htmlFor={`${id}-text`} className="mb-1 block text-xs font-medium text-muted">
          Text (you can tidy it before accepting)
        </label>
        <textarea
          id={`${id}-text`}
          name="text"
          rows={5}
          defaultValue={proposal.text}
          className="w-full rounded-lg border border-line bg-white px-3 py-2 text-sm focus:border-accent focus:outline-none focus:ring-2 focus:ring-accent/20"
        />
      </div>
      <div>
        <label htmlFor={`${id}-note`} className="mb-1 block text-xs font-medium text-muted">
          Note to the writer <span className="font-normal text-faint">(optional)</span>
        </label>
        <input
          id={`${id}-note`}
          name="note"
          className="w-full rounded-lg border border-line bg-white px-3 py-2 text-sm focus:border-accent focus:outline-none focus:ring-2 focus:ring-accent/20"
        />
      </div>
      {state.error && (
        <p role="alert" className="text-red-700">
          {state.error}
        </p>
      )}
      <div className="flex gap-2">
        <button
          name="decision"
          value="accept"
          disabled={pending}
          className="rounded-lg bg-accent px-3 py-1.5 font-medium text-white hover:bg-accent-strong disabled:opacity-50"
        >
          Accept and publish
        </button>
        <button name="decision" value="reject" disabled={pending} className="rounded-lg border border-line px-3 py-1.5 hover:bg-surface disabled:opacity-50">
          Reject
        </button>
      </div>
    </form>
  );
}
