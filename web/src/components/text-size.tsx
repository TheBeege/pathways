"use client";

import { useSyncExternalStore } from "react";

/** A / A / A: scales the whole site (everything is sized in rem), remembered per browser. */

export const TEXT_SIZES = [
  { value: "100%", label: "Normal text size", cls: "text-xs" },
  { value: "112.5%", label: "Larger text", cls: "text-sm" },
  { value: "125%", label: "Largest text", cls: "text-base" },
] as const;

const KEY = "pathways-text-size";
const EVENT = "pathways-text-size-change";

/** Runs in <head> before paint so a saved size doesn't flash. Keep in sync with TEXT_SIZES. */
export const TEXT_SIZE_SCRIPT = `try{var s=localStorage.getItem("${KEY}");if(s==="112.5%"||s==="125%")document.documentElement.style.fontSize=s}catch(e){}`;

function apply(v: string) {
  document.documentElement.style.fontSize = v === "100%" ? "" : v;
}

function read(): string {
  try {
    return localStorage.getItem(KEY) ?? "100%";
  } catch {
    return "100%";
  }
}

function subscribe(cb: () => void) {
  window.addEventListener(EVENT, cb);
  return () => window.removeEventListener(EVENT, cb);
}

export function TextSize({ className = "" }: { className?: string }) {
  const current = useSyncExternalStore(subscribe, read, () => "100%");
  const set = (v: string) => {
    try {
      localStorage.setItem(KEY, v);
    } catch {
      /* private mode: applies for this page only */
    }
    apply(v);
    window.dispatchEvent(new Event(EVENT));
  };
  return (
    <div role="group" aria-label="Text size" className={`flex items-end rounded-md ${className}`}>
      {TEXT_SIZES.map((s) => (
        <button
          key={s.value}
          type="button"
          onClick={() => set(s.value)}
          aria-label={s.label}
          aria-pressed={current === s.value}
          title={s.label}
          className={`flex h-9 min-w-7 items-center justify-center rounded-md px-1.5 font-semibold leading-none ${s.cls} ${
            current === s.value ? "text-accent underline underline-offset-4" : "text-muted hover:bg-surface hover:text-ink"
          }`}
        >
          A
        </button>
      ))}
    </div>
  );
}
