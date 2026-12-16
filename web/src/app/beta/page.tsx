import type { Metadata } from "next";
import Link from "next/link";
import { BETA_TRACKS, OTHER_TRACK, type BetaTrack } from "@/lib/beta";
import { Container } from "@/components/ui";

export const metadata: Metadata = {
  title: "Beta tester guide",
  description: "What to try in Pathways in 20 to 30 minutes, depending on your work, and how to tell us what broke.",
};

const h2 = "pt-6 text-xl font-semibold tracking-tight";

function Track({ track }: { track: BetaTrack }) {
  return (
    <section aria-labelledby={`track-${track.id}`} className="rounded-xl border border-line bg-white p-5">
      <h3 id={`track-${track.id}`} className="text-lg font-semibold">
        {track.label}
      </h3>
      <p className="mt-1 text-sm text-muted">{track.who}</p>
      <ol className="mt-4 space-y-4">
        {track.tasks.map((t, i) => (
          <li key={t.id} className="grid grid-cols-[1.75rem_1fr] gap-x-2">
            <span className="mt-0.5 flex h-6 w-6 items-center justify-center rounded-full bg-surface text-xs font-semibold">
              {i + 1}
            </span>
            <div>
              <div className="font-medium">{t.title}</div>
              <p className="mt-0.5 text-[15px] leading-6">
                {t.steps}{" "}
                <Link className="link whitespace-nowrap" href={t.href}>
                  {t.linkLabel}
                </Link>
              </p>
              <p className="mt-1 text-sm text-muted">
                <span className="font-medium text-ink">Tell us:</span> {t.question}
              </p>
            </div>
          </li>
        ))}
      </ol>
      <Link
        href={`/beta/feedback?track=${track.id}`}
        className="mt-5 inline-flex rounded-lg border border-accent/40 bg-accent-soft px-3.5 py-2 text-sm font-medium text-accent-strong hover:border-accent"
      >
        Send feedback as a {track.label.toLowerCase()}
      </Link>
    </section>
  );
}

export default function BetaGuidePage() {
  return (
    <Container className="max-w-3xl py-10">
      <div className="text-sm font-medium uppercase tracking-wide text-faint">Beta testing</div>
      <h1 className="mt-1 text-3xl font-semibold tracking-tight">Thanks for testing Pathways</h1>
      <div className="mt-6 space-y-4 text-[15px] leading-7">
        <p>
          Pathways is an open map of human metabolism built from Human-GEM, Reactome, Rhea and UniProt. It flags gaps,
          such as reactions with no known human enzyme, so researchers can fill them and get credit through ORCID.
        </p>
        <p>
          It&apos;s a beta built by a software developer, not a biochemist. The aim is to hand curation over to
          researchers, so blunt feedback is the most useful kind. If something is wrong, confusing or missing, that&apos;s
          exactly what we want to hear.
        </p>

        <h2 className={h2}>How it works</h2>
        <ol className="list-decimal space-y-2 pl-5">
          <li>
            Pick the description below that fits your work best and try its 3 or 4 tasks. It takes 20 to 30 minutes. Skip
            anything that doesn&apos;t apply.
          </li>
          <li>
            Note what worked and what didn&apos;t as you go. If one fact is wrong, use{" "}
            <span className="font-medium">Report a problem</span> on that page, so it&apos;s tied to the right item.
          </li>
          <li>
            Then fill in the{" "}
            <Link className="link" href="/beta/feedback">
              feedback form
            </Link>
            . It takes about 5 minutes and you don&apos;t need an account.
          </li>
        </ol>
        <p>
          Signing in with{" "}
          <Link className="link" href="/signin?next=/beta">
            ORCID
          </Link>{" "}
          is only needed to report problems or contribute. Anything you add is credited to your iD. Pathways is a research
          reference, not a diagnostic tool.
        </p>

        <h2 className={h2}>Everyone: one quick check first</h2>
        <p>
          Before your tasks, use the search box at the top to find a pathway, gene or disorder you know well. Did you find
          it in under a minute? Is what the page says right?
        </p>

        <h2 className={h2}>Pick your tasks</h2>
        <nav aria-label="Tester types" className="flex flex-wrap gap-2 text-sm">
          {[...BETA_TRACKS, OTHER_TRACK].map((t) => (
            <a key={t.id} href={`#track-${t.id}`} className="rounded-full border border-line px-3 py-1 hover:bg-surface">
              {t.label}
            </a>
          ))}
        </nav>
      </div>
      <div className="mt-6 space-y-5">
        {[...BETA_TRACKS, OTHER_TRACK].map((t) => (
          <Track key={t.id} track={t} />
        ))}
      </div>
      <div className="mt-8 space-y-3 text-[15px] leading-7">
        <h2 className={h2}>When you&apos;re done</h2>
        <p>
          <Link className="link font-medium" href="/beta/feedback">
            Fill in the feedback form
          </Link>
          . If you&apos;d rather talk, leave your email on the form and tick the box, and we&apos;ll set up a 20-minute
          call. Developers can also open an issue on{" "}
          <a className="link" href="https://github.com/TheBeege/pathways/issues">
            GitHub
          </a>
          .
        </p>
      </div>
    </Container>
  );
}
