import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { getUser } from "@/lib/auth";
import { ALL_TRACKS, BETA_QUESTIONS, RATING_LABELS, TASK_RESULTS, findTrack, type TaskResult } from "@/lib/beta";
import { canReadFeedback, listFeedback, type FeedbackRow } from "@/lib/beta-store";
import { Container, Stat } from "@/components/ui";

export const metadata: Metadata = { title: "Beta feedback responses", robots: { index: false } };

const RESULT_ORDER = Object.keys(TASK_RESULTS) as TaskResult[];

function tally<T extends string>(values: (T | undefined)[]): Map<T, number> {
  const m = new Map<T, number>();
  for (const v of values) if (v) m.set(v, (m.get(v) ?? 0) + 1);
  return m;
}

function TaskSummary({ rows }: { rows: FeedbackRow[] }) {
  const tracks = ALL_TRACKS.filter((t) => rows.some((r) => r.track === t.id));
  if (!tracks.length) return null;
  return (
    <div className="overflow-x-auto rounded-xl border border-line">
      <table className="w-full text-sm">
        <caption className="sr-only">Task results by tester type</caption>
        <thead className="bg-surface text-left text-xs uppercase tracking-wide text-faint">
          <tr>
            <th scope="col" className="px-3 py-2 font-medium">Task</th>
            <th scope="col" className="px-3 py-2 font-medium">Use cases</th>
            {RESULT_ORDER.map((k) => (
              <th key={k} scope="col" className="px-3 py-2 text-right font-medium">
                {TASK_RESULTS[k]}
              </th>
            ))}
          </tr>
        </thead>
        {tracks.map((t) => {
          const mine = rows.filter((r) => r.track === t.id);
          return (
            <tbody key={t.id} className="border-t border-line">
              <tr>
                <th colSpan={2 + RESULT_ORDER.length} scope="colgroup" className="px-3 pt-3 text-left font-semibold">
                  {t.label} <span className="font-normal text-muted">({mine.length})</span>
                </th>
              </tr>
              {t.tasks.map((task) => {
                const counts = tally(mine.map((r) => r.answers.tasks?.[task.id]?.result));
                return (
                  <tr key={task.id}>
                    <td className="px-3 py-1.5">{task.title}</td>
                    <td className="px-3 py-1.5 text-muted">{task.uc.join(", ")}</td>
                    {RESULT_ORDER.map((k) => (
                      <td key={k} className="px-3 py-1.5 text-right tabular-nums">
                        {counts.get(k) ?? 0}
                      </td>
                    ))}
                  </tr>
                );
              })}
            </tbody>
          );
        })}
      </table>
    </div>
  );
}

function QuestionSummary({ rows }: { rows: FeedbackRow[] }) {
  return (
    <ul className="space-y-2 text-sm">
      {BETA_QUESTIONS.filter((q) => q.choices).map((q) => {
        const counts = tally(rows.map((r) => r.answers.questions?.[q.id]?.choice));
        const answered = [...counts.values()].reduce((a, b) => a + b, 0);
        return (
          <li key={q.id}>
            <span className="font-medium">{q.label}</span>{" "}
            <span className="text-muted">
              {Object.entries(q.choices!)
                .map(([k, label]) => `${label} ${counts.get(k) ?? 0}`)
                .join(" · ")}{" "}
              (of {answered} who answered)
            </span>
          </li>
        );
      })}
    </ul>
  );
}

function Response({ r }: { r: FeedbackRow }) {
  const track = findTrack(r.track);
  return (
    <li className="rounded-xl border border-line p-4 text-sm">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <div className="font-medium">
          {track?.label ?? r.track}
          {r.rating && <span className="ml-2 font-normal text-muted">Use again: {RATING_LABELS[r.rating]}</span>}
        </div>
        <div className="text-xs text-faint">
          #{r.id} · {r.created_at.slice(0, 16).replace("T", " ")} UTC
        </div>
      </div>
      {(r.name || r.email || r.user_id) && (
        <div className="mt-1 text-muted">
          {r.name ?? r.user_name}
          {r.email && (
            <>
              {" "}
              · <a className="link" href={`mailto:${r.email}`}>{r.email}</a>
            </>
          )}
          {r.user_id && (
            <>
              {" "}
              ·{" "}
              <Link className="link" href={`/contributors/${encodeURIComponent(r.user_id)}`}>
                {r.user_name ?? r.user_id}
              </Link>
            </>
          )}
          {r.follow_up && <span className="ml-2 rounded bg-accent-soft px-1.5 py-0.5 text-xs text-accent-strong">Wants a call</span>}
        </div>
      )}
      <dl className="mt-3 space-y-1.5">
        {track?.tasks
          .filter((t) => r.answers.tasks?.[t.id])
          .map((t) => {
            const a = r.answers.tasks[t.id];
            return (
              <div key={t.id}>
                <dt className="inline font-medium">{t.title}: </dt>
                <dd className="inline">
                  {TASK_RESULTS[a.result]}
                  {a.note && <span className="text-muted"> · {a.note}</span>}
                </dd>
              </div>
            );
          })}
        {BETA_QUESTIONS.filter((q) => r.answers.questions?.[q.id]).map((q) => {
          const a = r.answers.questions[q.id];
          return (
            <div key={q.id}>
              <dt className="inline font-medium">{q.label} </dt>
              <dd className="inline">
                {a.choice && q.choices?.[a.choice]}
                {a.note && <span className="text-muted">{a.choice ? " · " : ""}{a.note}</span>}
              </dd>
            </div>
          );
        })}
        {r.answers.problem && (
          <div>
            <dt className="inline font-medium">Fix first: </dt>
            <dd className="inline">{r.answers.problem}</dd>
          </div>
        )}
        {r.answers.keep && (
          <div>
            <dt className="inline font-medium">Keep: </dt>
            <dd className="inline">{r.answers.keep}</dd>
          </div>
        )}
      </dl>
    </li>
  );
}

export default async function BetaResponsesPage() {
  const user = await getUser();
  if (!(await canReadFeedback(user))) notFound();
  const rows = await listFeedback();
  const rated = (rows ?? []).filter((r) => r.rating);
  const avg = rated.length ? (rated.reduce((a, r) => a + (r.rating ?? 0), 0) / rated.length).toFixed(1) : "–";
  return (
    <Container className="max-w-5xl py-10">
      <div className="text-sm font-medium uppercase tracking-wide text-faint">Beta testing</div>
      <h1 className="mt-1 text-3xl font-semibold tracking-tight">Feedback responses</h1>
      {rows === null ? (
        <p className="mt-6">The feedback table isn&apos;t set up yet. It appears after the next Sync data run.</p>
      ) : (
        <>
          <div className="mt-6 flex flex-wrap items-center gap-6">
            <Stat value={rows.length} label="responses" />
            <Stat value={`${avg} / 5`} label={`likely to use again (${rated.length} rated)`} />
            <Stat value={rows.filter((r) => r.follow_up).length} label="want a call" />
            <a className="link ml-auto text-sm font-medium" href="/beta/responses/csv">
              Download all as CSV
            </a>
          </div>
          {rows.length > 0 && (
            <>
              <h2 className="mt-8 mb-3 text-xl font-semibold tracking-tight">Tasks</h2>
              <TaskSummary rows={rows} />
              <h2 className="mt-8 mb-3 text-xl font-semibold tracking-tight">Questions</h2>
              <QuestionSummary rows={rows} />
              <h2 className="mt-8 mb-3 text-xl font-semibold tracking-tight">Each response</h2>
              <ul className="space-y-3">
                {rows.map((r) => (
                  <Response key={r.id} r={r} />
                ))}
              </ul>
            </>
          )}
        </>
      )}
    </Container>
  );
}
