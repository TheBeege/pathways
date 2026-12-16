import type { Metadata } from "next";
import Link from "next/link";
import { getStats } from "@/lib/data";
import { ACCEPT_SCORE, GAP_ORDER, GAP_TYPES } from "@/lib/domain";
import { Container } from "@/components/ui";

export const metadata: Metadata = { title: "About, sources & licenses" };

export default async function AboutPage() {
  const stats = await getStats();
  return (
    <Container className="max-w-3xl py-10">
      <h1 className="text-3xl font-semibold tracking-tight">About Pathways</h1>
      <div className="mt-6 space-y-5 text-[15px] leading-7 text-ink">
        <p>
          Pathways is a free, open map of human metabolism. It aims to be the easiest way to look up how a molecule is
          made or used, which enzymes are involved, and what the evidence is. It also shows, plainly, where that evidence
          runs out, and lets researchers fill the gaps.
        </p>

        <h2 className="pt-4 text-xl font-semibold">Where the data comes from</h2>
        <p>
          The reaction network comes from{" "}
          <a className="link" href="https://github.com/SysBioChalmers/Human-GEM">
            Human-GEM
          </a>{" "}
          version {stats.sourceVersion}, the community genome-scale model of human metabolism maintained at Chalmers
          University of Technology. Human-GEM is licensed under{" "}
          <a className="link" href="https://creativecommons.org/licenses/by/4.0/">
            CC BY 4.0
          </a>
          . Which release of each source is loaded, whether a newer one exists, and what each update changed is on the{" "}
          <Link className="link" href="/data">
            data status
          </Link>{" "}
          page. Please cite it: see <Link className="link" href="/cite">how to cite</Link> for the Human-GEM papers and
          what every other source asks for.
        </p>
        <p>
          Pathways do not copy KEGG, so its content can be freely reused. Links to KEGG, Rhea, ChEBI, UniProt and other
          databases are provided for convenience.
        </p>
        <p>
          Each gap is checked against other sources, so contributors don&apos;t chase gaps that are already solved: Human-GEM&apos;s
          own quality checks (including{" "}
          <a className="link" href="https://github.com/Devlin-Moyer/macaw">
            MACAW
          </a>
          , Moyer et al. 2025, <em>Genome Biology</em>), Human-GEM&apos;s development version, UniProt (CC BY 4.0) and{" "}
          <a className="link" href="https://www.genenames.org">
            HGNC
          </a>{" "}
          (CC0) for candidate enzymes and for enzymes humans have lost. See{" "}
          <Link className="link" href="/gaps/checks">
            model checks
          </Link>
          .
        </p>
        <p>
          Community contributions are published under CC BY 4.0 and credited to their authors.
        </p>

        <h2 className="pt-4 text-xl font-semibold">What counts as a gap</h2>
        <ul className="list-disc space-y-2 pl-5">
          {GAP_ORDER.map((t) => (
            <li key={t}>
              <span className="font-medium">{GAP_TYPES[t].label}.</span> {GAP_TYPES[t].description}
            </li>
          ))}
        </ul>
        <p>Gaps are computed from the data, so they update automatically when evidence is added.</p>

        <h2 className="pt-4 text-xl font-semibold">How contributions work</h2>
        <ol className="list-decimal space-y-2 pl-5">
          <li>Sign in (ORCID for researchers) and open any gap.</li>
          <li>Submit your evidence: an enzyme, a citation, or a description of what&apos;s missing.</li>
          <li>
            Other contributors review it in the <Link className="link" href="/review">review queue</Link>. At a weighted
            score of {ACCEPT_SCORE} it&apos;s accepted and applied to the map; curators can decide directly and handle
            flags. The <Link className="link" href="/guide">contributor guide</Link> has the details.
          </li>
          <li>
            Accepted work earns points (more for harder gaps), and reviews earn points when they match the final
            decision. They&apos;re shown on the <Link className="link" href="/leaderboard">leaderboard</Link>.
          </li>
        </ol>

        <h2 className="pt-4 text-xl font-semibold">Open source</h2>
        <p>
          The code is on{" "}
          <a className="link" href="https://github.com/TheBeege/pathways">
            GitHub
          </a>{" "}
          under the MIT license, and there is a free <Link className="link" href="/api-docs">JSON API</Link>.
        </p>
      </div>
    </Container>
  );
}
