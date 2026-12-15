"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useCallback, useEffect, useRef, useSyncExternalStore } from "react";

/**
 * A five-step guided tour for first-time visitors. Each step opens a page and explains it in a small card
 * pinned to the bottom of the screen. The card is not modal: the page stays usable underneath.
 * Progress lives in localStorage so it survives navigation; "done" stops the invitation coming back.
 */

const STEPS = [
  {
    href: "/",
    title: "Welcome to Pathways",
    body: "Pathways is an open map of human metabolism: every chemical reaction in the body, the molecules it uses and makes, and the enzyme (and gene) that runs it. Some of that is still unknown. Those unknowns are the gaps.",
  },
  {
    href: "/map",
    title: "The map",
    body: "Each circle is a pathway: a chain of reactions that does one job, like breaking down sugar. Bigger circles have more reactions. Colour shows how complete our knowledge is, from amber (many gaps) to green (complete). Click any circle to open it.",
  },
  {
    href: "/pathways/glycolysis-gluconeogenesis",
    title: "A pathway",
    body: "This is glycolysis, how cells split sugar for energy. The map draws its reactions as dots, with arrows from what's used to what's made. Amber marks a gap. Click anything on the map to see its details and evidence.",
  },
  {
    href: "/gaps",
    title: "The gap board",
    body: "Every gap in one list: reactions with no known enzyme, molecules that go nowhere, and reactions with no paper behind them. Good first gaps (★) are the easy ones: the answer is usually one search away.",
  },
  {
    href: "/guide",
    title: "Fill a gap",
    body: "Pick a gap, find a paper that settles it, and submit it. Another contributor reviews it, and once accepted it's credited to you. Most take five to fifteen minutes. That's the tour.",
  },
] as const;

const KEY = "pathways-tour";
const EVENT = "pathways-tour-change";

function readStep(): number | null {
  try {
    const v = localStorage.getItem(KEY);
    if (v === null || v === "done") return null;
    const n = Number(v);
    return Number.isInteger(n) && n >= 0 && n < STEPS.length ? n : null;
  } catch {
    return null;
  }
}

function writeStep(v: number | "done") {
  try {
    localStorage.setItem(KEY, String(v));
  } catch {
    /* private mode: the tour just won't persist */
  }
  window.dispatchEvent(new Event(EVENT));
}

function subscribe(cb: () => void) {
  window.addEventListener(EVENT, cb);
  window.addEventListener("storage", cb);
  return () => {
    window.removeEventListener(EVENT, cb);
    window.removeEventListener("storage", cb);
  };
}

const useStep = () => useSyncExternalStore(subscribe, readStep, () => null);
const useSeen = () =>
  useSyncExternalStore(
    subscribe,
    () => {
      try {
        return localStorage.getItem(KEY) !== null;
      } catch {
        return true;
      }
    },
    () => true,
  );

/** Starts the tour. `invite` shows it as a first-visit prompt that hides once the tour was taken or dismissed. */
export function TourStart({ invite = false, className = "" }: { invite?: boolean; className?: string }) {
  const router = useRouter();
  const seen = useSeen();
  const start = () => {
    writeStep(0);
    router.push(STEPS[0].href);
  };
  if (!invite) {
    return (
      <button type="button" onClick={start} className={className || "text-accent underline hover:text-accent-strong"}>
        Take the tour
      </button>
    );
  }
  if (seen) return null;
  return (
    <div className={`flex flex-wrap items-center gap-3 rounded-xl border border-accent/30 bg-accent-soft/40 px-4 py-3 text-sm ${className}`}>
      <span>New here? A 1-minute tour shows you the map, the gaps and how to help.</span>
      <span className="flex gap-2">
        <button type="button" onClick={start} className="rounded-md bg-accent px-3 py-1.5 font-medium text-white hover:bg-accent-strong">
          Take the tour
        </button>
        <button type="button" onClick={() => writeStep("done")} className="rounded-md px-3 py-1.5 text-muted hover:bg-white hover:text-ink">
          No thanks
        </button>
      </span>
    </div>
  );
}

/** The tour card. Rendered once in the root layout; shows only while a tour is in progress. */
export function Tour() {
  const step = useStep();
  const pathname = usePathname();
  const router = useRouter();
  const heading = useRef<HTMLHeadingElement>(null);
  const lastShown = useRef<number | null>(null);

  const go = useCallback(
    (n: number) => {
      writeStep(n);
      router.push(STEPS[n].href);
    },
    [router],
  );

  const current = step === null ? null : STEPS[step];
  const onPage = current !== null && pathname === current.href;

  // Move focus to the card when a step appears, so keyboard and screen-reader users find it.
  useEffect(() => {
    if (step === null) lastShown.current = null;
    else if (onPage && step !== lastShown.current) {
      heading.current?.focus();
      lastShown.current = step;
    }
  }, [onPage, step]);

  useEffect(() => {
    if (step === null) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") writeStep("done");
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [step]);

  if (step === null || !current) return null;

  // Wandered off the tour's page: offer a way back instead of covering an unrelated page.
  if (!onPage) {
    return (
      <div className="fixed bottom-4 right-4 z-50 flex items-center gap-2 rounded-full border border-line bg-white py-1.5 pl-4 pr-1.5 text-sm shadow-lg">
        <span className="text-muted">
          Tour paused, step {step + 1} of {STEPS.length}
        </span>
        <button type="button" onClick={() => go(step)} className="rounded-full bg-accent px-3 py-1 font-medium text-white hover:bg-accent-strong">
          Resume
        </button>
        <button type="button" onClick={() => writeStep("done")} aria-label="End tour" className="rounded-full px-2 py-1 text-muted hover:bg-surface hover:text-ink">
          ✕
        </button>
      </div>
    );
  }

  const last = step === STEPS.length - 1;
  return (
    <section
      role="dialog"
      aria-modal="false"
      aria-labelledby="tour-title"
      className="fixed inset-x-3 bottom-3 z-50 rounded-2xl border border-line bg-white p-5 shadow-xl sm:inset-x-auto sm:right-4 sm:bottom-4 sm:w-[26rem]"
    >
      <div className="flex items-start justify-between gap-4">
        <div>
          <p className="text-xs font-medium uppercase tracking-wide text-faint">
            Tour · step {step + 1} of {STEPS.length}
          </p>
          <h2 id="tour-title" ref={heading} tabIndex={-1} className="mt-1 text-lg font-semibold outline-none">
            {current.title}
          </h2>
        </div>
        <button
          type="button"
          onClick={() => writeStep("done")}
          aria-label="Close tour"
          className="-mr-2 -mt-1 rounded-md px-2 py-1 text-muted hover:bg-surface hover:text-ink"
        >
          ✕
        </button>
      </div>
      <p className="mt-2 text-sm leading-relaxed text-muted">{current.body}</p>
      <div className="mt-4 flex items-center justify-between gap-3">
        <div className="flex gap-1.5" aria-hidden="true">
          {STEPS.map((_, i) => (
            <span key={i} className={`h-1.5 w-5 rounded-full ${i <= step ? "bg-accent" : "bg-line"}`} />
          ))}
        </div>
        <div className="flex gap-2">
          {step > 0 && (
            <button type="button" onClick={() => go(step - 1)} className="rounded-md px-3 py-1.5 text-sm text-muted hover:bg-surface hover:text-ink">
              Back
            </button>
          )}
          {last ? (
            <Link
              href="/gaps?good=1"
              onClick={() => writeStep("done")}
              className="rounded-md bg-accent px-3 py-1.5 text-sm font-medium text-white hover:bg-accent-strong"
            >
              See good first gaps
            </Link>
          ) : (
            <button type="button" onClick={() => go(step + 1)} className="rounded-md bg-accent px-3 py-1.5 text-sm font-medium text-white hover:bg-accent-strong">
              Next
            </button>
          )}
        </div>
      </div>
    </section>
  );
}
