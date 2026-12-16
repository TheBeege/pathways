"use client";

import { useActionState, useId } from "react";
import { resolveConflictAction } from "@/app/actions";

const small =
  "inline-flex h-8 items-center gap-1 rounded-lg border px-2.5 text-xs font-medium disabled:cursor-not-allowed disabled:opacity-50";

/** Curator buttons on an open sync conflict. */
export function ResolveConflictForm({ conflictId, removal }: { conflictId: number; removal: boolean }) {
  const [state, action, pending] = useActionState(resolveConflictAction, {});
  const id = useId();
  if (state.ok) return <span className="text-xs text-faint">Settled</span>;
  return (
    <form action={action} className="flex flex-wrap items-center gap-2">
      <input type="hidden" name="conflictId" value={conflictId} />
      <label htmlFor={`${id}-note`} className="sr-only">
        Why (optional)
      </label>
      <input
        id={`${id}-note`}
        name="note"
        maxLength={1000}
        placeholder="Why (optional)"
        className="h-8 w-56 rounded-lg border border-line px-2 text-xs"
      />
      {!removal && (
        <button name="outcome" value="kept_community" disabled={pending} className={`${small} border-accent/40 bg-accent-soft text-accent-strong`}>
          Keep the community value
        </button>
      )}
      <button name="outcome" value="took_upstream" disabled={pending} className={`${small} border-line bg-white`}>
        {removal ? "Let upstream remove it" : "Use upstream's value"}
      </button>
      {state.error && (
        <span role="alert" className="text-xs text-red-700">
          {state.error}
        </span>
      )}
    </form>
  );
}
