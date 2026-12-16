"use client";

import Link from "next/link";
import { useEffect } from "react";

/** Shown when a page or server action fails, so visitors keep the header and a way forward. */
export default function ErrorPage({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  useEffect(() => {
    console.error(error);
  }, [error]);
  return (
    <div className="mx-auto max-w-xl px-4 py-24 text-center">
      <h1 className="text-3xl font-semibold tracking-tight">Something went wrong</h1>
      <p className="mt-3 text-muted">
        This page hit an error. If the site was just updated, reloading usually fixes it.
      </p>
      <div className="mt-6 flex flex-wrap justify-center gap-4">
        <button type="button" onClick={() => window.location.reload()} className="link">
          Reload the page
        </button>
        <button type="button" onClick={() => reset()} className="link">
          Try again
        </button>
        <Link href="/beta/feedback" className="link">
          Tell us what happened
        </Link>
      </div>
      {error.digest && <p className="mt-6 text-xs text-muted">Error reference: {error.digest}</p>}
    </div>
  );
}
