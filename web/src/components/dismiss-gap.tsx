"use client";

import { useActionState, useId } from "react";
import { dismissGapAction, restoreGapAction } from "@/app/actions";
import { DISMISS_REASONS, GAP_TYPES, type GapType } from "@/lib/domain";

const inputCls =
  "w-full rounded-lg border border-line bg-white px-3 py-2 text-sm focus:border-accent focus:outline-none focus:ring-2 focus:ring-accent/20";

/** Curators only: close a gap that isn't one, with a reason everyone can see. */
export function DismissGapForm({
  gaps,
  reactionId,
  moleculeId,
  compartmentId,
  suggestedReason,
  suggestedNote,
}: {
  gaps: GapType[];
  reactionId?: string;
  moleculeId?: string;
  compartmentId?: string;
  suggestedReason?: string;
  suggestedNote?: string;
}) {
  const [state, action, pending] = useActionState(dismissGapAction, {});
  const id = useId();
  if (state.ok) return <p className="text-sm text-good">Marked as not a gap. It&apos;s listed below and can be reopened.</p>;
  return (
    <details className="rounded-lg border border-line px-4 py-3 text-sm">
      <summary className="cursor-pointer font-medium">Curator: mark as not a gap</summary>
      <form action={action} className="mt-3 space-y-3">
        {reactionId && <input type="hidden" name="reactionId" value={reactionId} />}
        {moleculeId && <input type="hidden" name="moleculeId" value={moleculeId} />}
        {compartmentId && <input type="hidden" name="compartmentId" value={compartmentId} />}
        <div className="grid gap-3 sm:grid-cols-2">
          <div>
            <label htmlFor={`${id}-type`} className="mb-1 block text-xs font-medium">
              Gap
            </label>
            <select id={`${id}-type`} name="gapType" className={inputCls} defaultValue={gaps[0]}>
              {gaps.map((g) => (
                <option key={g} value={g}>
                  {GAP_TYPES[g].label}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label htmlFor={`${id}-reason`} className="mb-1 block text-xs font-medium">
              Why it isn&apos;t a gap
            </label>
            <select id={`${id}-reason`} name="reason" className={inputCls} defaultValue={suggestedReason ?? "other"}>
              {Object.entries(DISMISS_REASONS).map(([k, label]) => (
                <option key={k} value={k}>
                  {label}
                </option>
              ))}
            </select>
          </div>
        </div>
        <div>
          <label htmlFor={`${id}-note`} className="mb-1 block text-xs font-medium">
            Explanation, with a source if you have one
          </label>
          <textarea id={`${id}-note`} name="note" rows={2} maxLength={2000} required className={inputCls} defaultValue={suggestedNote} />
        </div>
        <div className="flex items-center gap-3">
          <button
            disabled={pending}
            className="rounded-lg border border-ink bg-ink px-3 py-1.5 text-sm font-medium text-white disabled:opacity-50"
          >
            Mark as not a gap
          </button>
          {state.error && (
            <span role="alert" className="text-xs text-red-700">
              {state.error}
            </span>
          )}
        </div>
      </form>
    </details>
  );
}

export function RestoreGapButton({ dismissalId }: { dismissalId: number }) {
  const [state, action, pending] = useActionState(restoreGapAction, {});
  if (state.ok) return <span className="text-xs text-faint">Reopened</span>;
  return (
    <form action={action} className="inline">
      <input type="hidden" name="dismissalId" value={dismissalId} />
      <button disabled={pending} className="text-xs text-muted underline hover:text-ink disabled:opacity-50">
        Reopen
      </button>
      {state.error && (
        <span role="alert" className="ml-2 text-xs text-red-700">
          {state.error}
        </span>
      )}
    </form>
  );
}
