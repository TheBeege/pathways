"use client";

import { useActionState } from "react";
import { demoSignInAction } from "@/app/actions";

export function DemoSignInForm({ next, allowCurator }: { next: string; allowCurator: boolean }) {
  const [state, action, pending] = useActionState(demoSignInAction, {});
  return (
    <form action={action} className="space-y-3">
      <input type="hidden" name="next" value={next} />
      <label htmlFor="demo-name" className="block text-sm font-medium">
        Demo sign-in: your display name
      </label>
      <input
        id="demo-name"
        name="name"
        required
        minLength={2}
        maxLength={60}
        autoComplete="name"
        className="w-full rounded-lg border border-line px-3 py-2.5 focus:border-accent focus:outline-none focus:ring-2 focus:ring-accent/20"
        placeholder="e.g. Rosalind"
      />
      {allowCurator && (
        <label className="flex items-start gap-2 text-sm text-muted">
          <input type="checkbox" name="curator" className="mt-1" />
          <span>Try it as a curator (can accept, reject and revert directly, and handle flags)</span>
        </label>
      )}
      {state.error && (
        <p role="alert" className="text-sm text-red-700">
          {state.error}
        </p>
      )}
      <button
        disabled={pending}
        className="w-full rounded-lg bg-accent px-4 py-2.5 font-medium text-white hover:bg-accent-strong disabled:opacity-60"
      >
        {pending ? "Signing in…" : "Continue"}
      </button>
    </form>
  );
}
