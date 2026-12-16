"use client";

import Link from "next/link";
import { useActionState, useState } from "react";
import { betaFeedbackAction, type ActionState } from "@/app/actions";
import { ALL_TRACKS, BETA_QUESTIONS, RATING_LABELS, TASK_RESULTS, findTrack } from "@/lib/beta";

const inputCls =
  "w-full rounded-lg border border-line bg-white px-3 py-2 text-sm focus:border-accent focus:outline-none focus:ring-2 focus:ring-accent/20";
const legendCls = "mb-2 text-[15px] font-medium";
const choiceCls =
  "inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-line px-3 py-1.5 text-sm has-[:checked]:border-accent has-[:checked]:bg-accent-soft has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-accent/40";

function Choices({ name, choices }: { name: string; choices: Record<string, string> }) {
  return (
    <div className="flex flex-wrap gap-2">
      {Object.entries(choices).map(([value, label]) => (
        <label key={value} className={choiceCls}>
          <input type="radio" name={name} value={value} className="accent-accent" />
          {label}
        </label>
      ))}
    </div>
  );
}

export function BetaFeedbackForm({ initialTrack, signedInAs }: { initialTrack?: string; signedInAs?: string }) {
  const [trackId, setTrackId] = useState(findTrack(initialTrack)?.id ?? "");
  const [state, action, pending] = useActionState<ActionState, FormData>(betaFeedbackAction, {});
  const track = findTrack(trackId);

  if (state.ok) {
    return (
      <div role="status" className="rounded-xl border border-accent/30 bg-accent-soft p-5 text-accent-strong">
        <p className="font-medium">Thank you. Your feedback was sent.</p>
        <p className="mt-1 text-sm">
          Every answer is read. If you left your email and asked for a call, we&apos;ll be in touch. You can{" "}
          <Link className="link" href="/beta">
            go back to the tester guide
          </Link>{" "}
          to try another set of tasks.
        </p>
      </div>
    );
  }

  return (
    <form action={action} className="space-y-8" aria-label="Beta feedback">
      {/* Hidden from people; bots that fill it in are ignored. */}
      <div aria-hidden="true" className="hidden">
        <label>
          Website
          <input name="website" tabIndex={-1} autoComplete="off" />
        </label>
      </div>

      <fieldset>
        <legend className={legendCls}>1. Which describes your work best?</legend>
        <div className="grid gap-2 sm:grid-cols-2">
          {ALL_TRACKS.map((t) => (
            <label key={t.id} className={`${choiceCls} items-start py-2`}>
              <input
                type="radio"
                name="track"
                value={t.id}
                required
                checked={trackId === t.id}
                onChange={() => setTrackId(t.id)}
                className="mt-1 accent-accent"
              />
              <span>
                <span className="block font-medium">{t.label}</span>
                <span className="block text-xs text-muted">{t.who}</span>
              </span>
            </label>
          ))}
        </div>
      </fieldset>

      {track && (
        <section aria-labelledby="tasks-heading" className="space-y-5">
          <h2 id="tasks-heading" className={legendCls}>
            2. How did the tasks go?
          </h2>
          {track.tasks.map((t) => (
            <fieldset key={t.id} className="rounded-xl border border-line p-4">
              <legend className="px-1 text-sm font-medium">{t.title}</legend>
              <p className="mb-2 text-sm text-muted">{t.question}</p>
              <Choices name={`task:${t.id}`} choices={TASK_RESULTS} />
              <label className="mt-3 block text-sm">
                <span className="mb-1 block text-muted">What happened? (optional)</span>
                <textarea name={`task-note:${t.id}`} rows={2} maxLength={2000} className={inputCls} />
              </label>
            </fieldset>
          ))}
        </section>
      )}

      <section aria-labelledby="questions-heading" className="space-y-5">
        <h2 id="questions-heading" className={legendCls}>
          {track ? "3" : "2"}. A few questions
        </h2>
        {BETA_QUESTIONS.map((q) => (
          <fieldset key={q.id}>
            <legend className="mb-2 text-sm font-medium">{q.label}</legend>
            {q.choices && <Choices name={`q:${q.id}`} choices={q.choices} />}
            <label className="mt-2 block text-sm">
              <span className={q.choices ? "mb-1 block text-muted" : "sr-only"}>
                {q.choices ? "Details (optional)" : q.label}
              </span>
              <textarea name={`q-note:${q.id}`} rows={2} maxLength={2000} className={inputCls} />
            </label>
          </fieldset>
        ))}
        <fieldset>
          <legend className="mb-2 text-sm font-medium">How likely are you to use Pathways again for your own work?</legend>
          <Choices name="rating" choices={RATING_LABELS as Record<string, string>} />
        </fieldset>
        <label className="block text-sm">
          <span className="mb-1 block font-medium">What&apos;s the one thing we should fix first?</span>
          <textarea name="problem" rows={3} maxLength={2000} className={inputCls} />
        </label>
        <label className="block text-sm">
          <span className="mb-1 block font-medium">What&apos;s the one thing we should keep?</span>
          <textarea name="keep" rows={2} maxLength={2000} className={inputCls} />
        </label>
      </section>

      <fieldset className="space-y-3">
        <legend className={legendCls}>{track ? "4" : "3"}. Can we follow up? (optional)</legend>
        {signedInAs && (
          <p className="text-sm text-muted">You&apos;re signed in as {signedInAs}, so this feedback is linked to your account.</p>
        )}
        <div className="grid gap-3 sm:grid-cols-2">
          <label className="block text-sm">
            <span className="mb-1 block">Name</span>
            <input name="name" maxLength={120} autoComplete="name" className={inputCls} />
          </label>
          <label className="block text-sm">
            <span className="mb-1 block">Email</span>
            <input name="email" type="email" maxLength={200} autoComplete="email" className={inputCls} />
          </label>
        </div>
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" name="followUp" className="h-4 w-4 accent-accent" />
          I&apos;m happy to have a 20-minute call about it
        </label>
        <p className="text-xs text-faint">Only the site owner can read this form. Your email is used only to reply to you.</p>
      </fieldset>

      <div className="flex flex-wrap items-center gap-3">
        <button
          disabled={pending}
          className="rounded-lg bg-accent px-5 py-2.5 text-sm font-medium text-white hover:bg-accent-strong disabled:opacity-60"
        >
          {pending ? "Sending…" : "Send feedback"}
        </button>
        {state.error && (
          <span role="alert" className="text-sm text-red-700">
            {state.error}
          </span>
        )}
      </div>
    </form>
  );
}
