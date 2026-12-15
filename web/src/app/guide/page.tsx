import type { Metadata } from "next";
import Link from "next/link";
import { ACCEPT_SCORE, GAP_TYPES, CREDIT_ACTIVITIES, RATE_LIMITS, TRUSTED_AFTER, VOTE_WEIGHT } from "@/lib/domain";
import { Container } from "@/components/ui";

export const metadata: Metadata = {
  title: "Contributor guide",
  description: "How to fill gaps in the map of human metabolism: what to look for, what counts as evidence, and how review works.",
};

const h2 = "pt-6 text-xl font-semibold tracking-tight";

export default function GuidePage() {
  return (
    <Container className="max-w-3xl py-10">
      <div className="text-sm font-medium uppercase tracking-wide text-faint">Contributor guide</div>
      <h1 className="mt-1 text-3xl font-semibold tracking-tight">How to fill a gap</h1>
      <div className="mt-6 space-y-4 text-[15px] leading-7">
        <p>
          A gap is a place where the map of human metabolism has no evidence behind it. Each one you close makes the map
          more trustworthy for everyone who uses it. Most take five to fifteen minutes.
        </p>
        <p>
          Starting from a paper instead, perhaps your own?{" "}
          <Link className="link" href="/contribute/paper">
            Add evidence from a paper
          </Link>
          : paste its PubMed ID or DOI and tick what it shows.
        </p>

        <h2 className={h2}>1. Pick a gap</h2>
        <p>
          Start with the{" "}
          <Link className="link" href="/gaps?good=1">
            good first gaps
          </Link>
          . For these the enzyme or its EC number is already known, so the answer is usually one search away. Or{" "}
          <Link className="link" href="/overlay">
            overlay your own data
          </Link>{" "}
          and work on gaps in the pathways you care about. Follow a pathway to hear when others contribute there.
        </p>

        <h2 className={h2}>2. Find the evidence</h2>
        <p>Every gap page has a &ldquo;Where to look&rdquo; box with ready-made searches. What you need depends on the gap:</p>
        <ul className="list-disc space-y-3 pl-5">
          <li>
            <span className="font-medium">{GAP_TYPES.orphan_reaction.label}.</span> Find the human gene whose protein
            catalyzes the reaction. UniProt (search by EC number, filtered to human) is the fastest route; the entry&apos;s
            &ldquo;Function&rdquo; section usually cites the paper. Submit the gene and that paper.
          </li>
          <li>
            <span className="font-medium">{GAP_TYPES.unsupported_reaction.label}.</span> Find a paper that shows the
            reaction happens in human cells or with the human enzyme: an enzyme assay, a knockout or knockdown, or isotope
            tracing. Submit its PubMed ID or DOI.
          </li>
          <li>
            <span className="font-medium">{GAP_TYPES.unmapped_reaction.label}.</span> Find the same reaction in Rhea and
            put its id in your note, like <code className="rounded bg-surface px-1">RHEA:12345</code>, or an EC number like{" "}
            <code className="rounded bg-surface px-1">EC 1.1.1.1</code>. When accepted, it&apos;s linked automatically.
          </li>
          <li>
            <span className="font-medium">{GAP_TYPES.dead_end_metabolite.label}.</span> Describe the missing reaction
            that makes or uses the metabolite, with a citation if you have one. These notes guide the next model release.
          </li>
        </ul>

        <h2 className={h2}>What counts as good evidence</h2>
        <div className="overflow-hidden rounded-xl border border-line text-sm">
          <table className="w-full">
            <thead className="bg-surface text-left text-xs uppercase tracking-wide text-faint">
              <tr>
                <th className="px-4 py-2.5 font-medium">Strong</th>
                <th className="px-4 py-2.5 font-medium">Weak or not enough</th>
              </tr>
            </thead>
            <tbody className="align-top">
              <tr>
                <td className="px-4 py-3">
                  <ul className="list-disc space-y-1.5 pl-4">
                    <li>Activity of the purified or recombinant human enzyme</li>
                    <li>Loss of the reaction when the gene is knocked out or mutated (including patient studies)</li>
                    <li>Isotope tracing in human cells or tissue</li>
                    <li>A curated UniProt or Rhea entry that cites such a study</li>
                  </ul>
                </td>
                <td className="px-4 py-3">
                  <ul className="list-disc space-y-1.5 pl-4">
                    <li>Only shown in another species (fine as a note, say so)</li>
                    <li>Sequence similarity or a prediction alone</li>
                    <li>A review that doesn&apos;t cite the primary study</li>
                    <li>Expression data alone</li>
                  </ul>
                </td>
              </tr>
            </tbody>
          </table>
        </div>
        <p className="text-sm text-muted">
          Cite the primary paper when you can. PubMed IDs are best; DOIs and stable links also work.
        </p>

        <h2 className={h2}>3. Review and get reviewed</h2>
        <p>
          Contributions go to the{" "}
          <Link className="link" href="/review">
            review queue
          </Link>
          . A contribution is applied to the map when its score reaches {ACCEPT_SCORE}. A review counts{" "}
          {VOTE_WEIGHT.member} point, {VOTE_WEIGHT.trusted} once you have {TRUSTED_AFTER} accepted contributions, and{" "}
          {VOTE_WEIGHT.curator} from a curator, so a curator can accept or reject on their own. When reviewing, open the
          citation and check that it supports the specific claim for the human enzyme.
        </p>
        <p>
          If something accepted looks wrong, use &ldquo;Flag a problem&rdquo; on it. A curator will check and can revert it,
          which removes it from the map again.
        </p>

        <h2 className={h2}>Credit</h2>
        <p>
          Points come only from outcomes: {CREDIT_ACTIVITIES.enzyme_assigned.points} for naming the enzyme of an orphan
          reaction, {CREDIT_ACTIVITIES.chemistry_mapped.points} for mapping chemistry or explaining a dead end,{" "}
          {CREDIT_ACTIVITIES.citation_added.points} for a citation, and {CREDIT_ACTIVITIES.review_confirmed.points} for a
          review that matches the final decision. A reverted contribution loses its points, and so do the approvals it
          got. The <Link className="link" href="/leaderboard#how">leaderboard</Link> lists every value. Contributions
          are published under CC BY 4.0 and credited to you; with ORCID sign-in they are tied to your ORCID iD, and your
          contributor page has a credit record you can download.
        </p>

        <h2 className={h2}>House rules</h2>
        <ul className="list-disc space-y-1.5 pl-5">
          <li>Only submit what the evidence supports. &ldquo;I think&rdquo; belongs in the note, not the claim.</li>
          <li>Don&apos;t review your own work or coordinate votes.</li>
          <li>
            New accounts can submit {RATE_LIMITS.submissions.newcomer} contributions a day, rising to{" "}
            {RATE_LIMITS.submissions.member} after one is accepted.
          </li>
          <li>Curators can remove contributions and suspend accounts that break these rules.</li>
        </ul>
      </div>
    </Container>
  );
}
