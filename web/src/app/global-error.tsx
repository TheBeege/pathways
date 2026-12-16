"use client";

/** Last-resort error page for failures in the root layout itself (for example the site header). */
export default function GlobalError({ error }: { error: Error & { digest?: string }; reset: () => void }) {
  return (
    <html lang="en">
      <body style={{ fontFamily: "system-ui, sans-serif", maxWidth: 560, margin: "96px auto", padding: "0 16px", textAlign: "center" }}>
        <h1>Something went wrong</h1>
        <p>Pathways hit an error loading this page. Please reload, or try again in a minute.</p>
        {/* Plain links on purpose: the root layout failed, so do a full page load. */}
        <p>
          {/* eslint-disable-next-line @next/next/no-html-link-for-pages */}
          <a href="">Reload</a> · <a href="/">Home</a> · <a href="/beta/feedback">Tell us what happened</a>
        </p>
        {error.digest && <p style={{ fontSize: 12, color: "#666" }}>Error reference: {error.digest}</p>}
      </body>
    </html>
  );
}
