import Link from "next/link";
import { TourStart } from "./tour";

export function SiteFooter() {
  return (
    <footer className="mt-16 border-t border-line bg-surface">
      <div className="mx-auto flex max-w-7xl flex-col gap-3 px-4 py-8 text-sm text-muted sm:flex-row sm:justify-between sm:px-6">
        <p>
          Data from{" "}
          <a className="link" href="https://github.com/SysBioChalmers/Human-GEM">
            Human-GEM
          </a>{" "}
          (Chalmers, CC BY 4.0) and community contributors. Free and open.
        </p>
        <p className="flex flex-wrap gap-4">
          <TourStart className="link" />
          <Link className="link" href="/beta">
            Beta testers
          </Link>
          <Link className="link" href="/guide">
            Contributor guide
          </Link>
          <Link className="link" href="/downloads">
            Downloads
          </Link>
          <Link className="link" href="/about">
            Sources &amp; licenses
          </Link>
          <Link className="link" href="/data">
            Data status
          </Link>
          <Link className="link" href="/cite">
            How to cite
          </Link>
          <Link className="link" href="/api-docs">
            API
          </Link>
          <a className="link" href="https://github.com/TheBeege/pathways">
            GitHub
          </a>
        </p>
      </div>
    </footer>
  );
}
