/** Saving and reading beta tester feedback. Server only. */
import { query, transaction } from "./db";
import type { Viewer } from "./auth";
import { CurationError } from "./curation";
import { hashSender } from "./sender";
import {
  BETA_LIMITS,
  BETA_QUESTIONS,
  TASK_RESULTS,
  findTrack,
  type BetaAnswers,
  type TaskResult,
} from "./beta";

const MAX_NOTE = 2000;

function clip(v: FormDataEntryValue | null | undefined, max = MAX_NOTE): string | undefined {
  const s = typeof v === "string" ? v.trim().slice(0, max) : "";
  return s || undefined;
}

function missingTable(err: unknown): boolean {
  const e = err as { code?: string; message?: string };
  return e?.code === "42P01" || /relation "beta_feedback" does not exist/.test(e?.message ?? "");
}

export interface ParsedFeedback {
  track: string;
  answers: BetaAnswers;
  rating: number | null;
  name?: string;
  email?: string;
  followUp: boolean;
}

/** Read the form into a clean record. Unknown tracks, tasks and choices are dropped. */
export function parseFeedback(form: FormData): ParsedFeedback {
  const track = findTrack(String(form.get("track") ?? ""));
  if (!track) throw new CurationError("Pick which description fits you best.");
  const answers: BetaAnswers = { tasks: {}, questions: {} };
  for (const task of track.tasks) {
    const result = String(form.get(`task:${task.id}`) ?? "");
    if (!(result in TASK_RESULTS)) continue;
    answers.tasks[task.id] = { result: result as TaskResult, note: clip(form.get(`task-note:${task.id}`)) };
  }
  for (const q of BETA_QUESTIONS) {
    const raw = String(form.get(`q:${q.id}`) ?? "");
    const choice = q.choices && raw in q.choices ? raw : undefined;
    const note = clip(form.get(`q-note:${q.id}`));
    if (choice || note) answers.questions[q.id] = { choice, note };
  }
  answers.problem = clip(form.get("problem"));
  answers.keep = clip(form.get("keep"));
  const r = Number(form.get("rating"));
  const rating = Number.isInteger(r) && r >= 1 && r <= 5 ? r : null;
  const email = clip(form.get("email"), 200);
  if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new CurationError("That email address doesn't look right.");
  const filled = Object.keys(answers.tasks).length + Object.keys(answers.questions).length;
  if (!filled && !answers.problem && !answers.keep && !rating) {
    throw new CurationError("Please answer at least one question before sending.");
  }
  return {
    track: track.id,
    answers,
    rating,
    name: clip(form.get("name"), 120),
    email,
    followUp: form.get("followUp") === "on" && !!email,
  };
}

export async function saveFeedback(fb: ParsedFeedback, user: Viewer | null, ip: string | null): Promise<number> {
  const ipHash = hashSender(ip, "beta");
  try {
    return await transaction(async (q) => {
      if (user) {
        const [row] = await q(
          `SELECT count(*)::int AS n FROM beta_feedback WHERE user_id = $1 AND created_at > now() - interval '24 hours'`,
          [user.id],
        );
        if ((row.n as number) >= BETA_LIMITS.perUser) {
          throw new CurationError("You've sent a lot of feedback today. Please email the rest to us, or try again tomorrow.");
        }
      } else {
        const [row] = await q(
          `SELECT count(*)::int AS total,
                  count(*) FILTER (WHERE $1::text IS NOT NULL AND ip_hash = $1)::int AS mine
           FROM beta_feedback WHERE user_id IS NULL AND created_at > now() - interval '24 hours'`,
          [ipHash],
        );
        if ((row.mine as number) >= BETA_LIMITS.perAddress || (row.total as number) >= BETA_LIMITS.anonymousTotal) {
          throw new CurationError(
            "We've had a lot of feedback from this network today. Please sign in and send it again, or email it to us.",
          );
        }
      }
      const [r] = await q(
        `INSERT INTO beta_feedback (track, answers, rating, name, email, follow_up, user_id, ip_hash)
         VALUES ($1, $2::jsonb, $3, $4, $5, $6, $7, $8) RETURNING id`,
        [fb.track, JSON.stringify(fb.answers), fb.rating, fb.name ?? null, fb.email ?? null, fb.followUp, user?.id ?? null, ipHash],
      );
      return Number(r.id);
    });
  } catch (err) {
    if (missingTable(err)) throw new CurationError("The feedback form isn't switched on yet. Please try again later.");
    throw err;
  }
}

export interface FeedbackRow {
  id: number;
  track: string;
  answers: BetaAnswers;
  rating: number | null;
  name: string | null;
  email: string | null;
  follow_up: boolean;
  user_id: string | null;
  user_name: string | null;
  created_at: string;
}

/** All feedback, newest first. Returns null when the table doesn't exist yet. */
export async function listFeedback(): Promise<FeedbackRow[] | null> {
  try {
    const rows = await query(
      `SELECT f.id, f.track, f.answers, f.rating, f.name, f.email, f.follow_up, f.user_id, u.name AS user_name,
              f.created_at::text AS created_at
       FROM beta_feedback f LEFT JOIN app_user u ON u.id = f.user_id
       ORDER BY f.created_at DESC LIMIT 2000`,
    );
    return rows.map((r) => ({
      ...r,
      id: Number(r.id),
      answers: (typeof r.answers === "string" ? JSON.parse(r.answers) : r.answers) as BetaAnswers,
    })) as FeedbackRow[];
  } catch (err) {
    if (missingTable(err)) return null;
    throw err;
  }
}

function csvCell(v: unknown): string {
  const s = v == null ? "" : String(v);
  // Quote everything; stop spreadsheet apps from running a cell as a formula.
  const safe = /^[=+\-@\t\r]/.test(s) ? `'${s}` : s;
  return `"${safe.replace(/"/g, '""')}"`;
}

/** One row per response. Task and question columns are named by their ids. */
export function feedbackCsv(rows: FeedbackRow[]): string {
  const taskIds = [...new Set(rows.flatMap((r) => Object.keys(r.answers.tasks ?? {})))].sort();
  const header = [
    "id",
    "created_at",
    "track",
    "rating",
    "name",
    "email",
    "follow_up",
    "orcid_or_user",
    ...taskIds.flatMap((t) => [`task_${t}`, `task_${t}_note`]),
    ...BETA_QUESTIONS.flatMap((q) => [`q_${q.id}`, `q_${q.id}_note`]),
    "biggest_problem",
    "keep",
  ];
  const lines = rows.map((r) =>
    [
      r.id,
      r.created_at,
      r.track,
      r.rating,
      r.name,
      r.email,
      r.follow_up ? "yes" : "no",
      r.user_id,
      ...taskIds.flatMap((t) => [r.answers.tasks?.[t]?.result, r.answers.tasks?.[t]?.note]),
      ...BETA_QUESTIONS.flatMap((q) => [r.answers.questions?.[q.id]?.choice, r.answers.questions?.[q.id]?.note]),
      r.answers.problem,
      r.answers.keep,
    ]
      .map(csvCell)
      .join(","),
  );
  return [header.map(csvCell).join(","), ...lines].join("\r\n") + "\r\n";
}

/** Feedback can hold email addresses, so only admins read it (and curators on demo sites without ORCID). */
/**
 * Responses hold testers' names and emails, so only admins read them. Not demo curators: a Vercel preview runs
 * in demo mode on a copy of the production database.
 */
export async function canReadFeedback(user: Viewer | null): Promise<boolean> {
  return user?.role === "admin";
}
