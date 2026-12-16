/**
 * Credit for curation work, computed from the curation record every time (nothing is stored),
 * so a revert, a ban or a fix corrects every number at once. Only outcomes earn points: accepted
 * contributions, resolved reports, accepted summaries, upheld flags, and reviews whose vote
 * matched the final decision. See docs/gamification-design.md.
 */
import { query, tableExists, type Query } from "./db";
import { CREDIT_ACTIVITIES, TRUSTED_AFTER, type CreditActivity } from "./domain";

export interface CreditEvent {
  user_id: string;
  activity: CreditActivity;
  points: number;
  at: string;
  /** What the work was about: a reaction, metabolite, gene or pathway. */
  entity_kind: "reaction" | "molecule" | "gene" | "pathway";
  entity_id: string;
  entity_name: string | null;
  submission_id: number | null;
}

const pts = (a: CreditActivity) => CREDIT_ACTIVITIES[a].points;

/**
 * SQL for every credit event. `$1` is an optional user id and `$2` an optional start time; both
 * may be NULL. `$3` is an optional pathway id that limits events to work on that pathway.
 */
async function eventsSql(): Promise<string> {
  const [reports, summaries] = await Promise.all([tableExists("report"), tableExists("summary_proposal")]);
  const inPathway = (reaction: string, molecule: string) => `($3::text IS NULL OR EXISTS (
      SELECT 1 FROM pathway_reaction pr WHERE pr.pathway_id = $3 AND pr.reaction_id = ${reaction})
    OR EXISTS (
      SELECT 1 FROM pathway_reaction pr JOIN reaction_participant rp ON rp.reaction_id = pr.reaction_id
       WHERE pr.pathway_id = $3 AND rp.molecule_id = ${molecule}))`;
  const accepted = `CASE s.gap_type
      WHEN 'orphan_reaction' THEN 'enzyme_assigned'
      WHEN 'unmapped_reaction' THEN 'chemistry_mapped'
      WHEN 'dead_end_metabolite' THEN 'dead_end_explained'
      ELSE 'citation_added' END`;
  const pointsOf = `CASE s.gap_type
      WHEN 'orphan_reaction' THEN ${pts("enzyme_assigned")}
      WHEN 'unmapped_reaction' THEN ${pts("chemistry_mapped")}
      WHEN 'dead_end_metabolite' THEN ${pts("dead_end_explained")}
      ELSE ${pts("citation_added")} END`;
  const parts = [
    // Accepted contributions. Reverted ones have status 'reverted', so they drop out.
    `SELECT s.user_id, ${accepted} AS activity, ${pointsOf} AS points, coalesce(s.resolved_at, s.created_at) AS at,
            CASE WHEN s.reaction_id IS NOT NULL THEN 'reaction' ELSE 'molecule' END AS entity_kind,
            coalesce(s.reaction_id, s.molecule_id) AS entity_id, coalesce(r.name, m.name) AS entity_name, s.id::int AS submission_id
       FROM submission s LEFT JOIN reaction r ON r.id = s.reaction_id LEFT JOIN molecule m ON m.id = s.molecule_id
      WHERE s.status = 'accepted' AND ${inPathway("s.reaction_id", "s.molecule_id")}`,
    // Reviews that held up: an approval of accepted work, or a vote against work that was
    // rejected or later reverted.
    `SELECT v.user_id, 'review_confirmed', ${pts("review_confirmed")}, coalesce(s.resolved_at, v.created_at),
            CASE WHEN s.reaction_id IS NOT NULL THEN 'reaction' ELSE 'molecule' END,
            coalesce(s.reaction_id, s.molecule_id), coalesce(r.name, m.name), s.id::int
       FROM vote v JOIN submission s ON s.id = v.submission_id
       LEFT JOIN reaction r ON r.id = s.reaction_id LEFT JOIN molecule m ON m.id = s.molecule_id
      WHERE ((s.status = 'accepted' AND v.value = 1) OR (s.status IN ('rejected', 'reverted') AND v.value = -1))
        AND ${inPathway("s.reaction_id", "s.molecule_id")}`,
    `SELECT f.user_id, 'flag_upheld', ${pts("flag_upheld")}, coalesce(f.resolved_at, f.created_at),
            CASE WHEN s.reaction_id IS NOT NULL THEN 'reaction' ELSE 'molecule' END,
            coalesce(s.reaction_id, s.molecule_id), coalesce(r.name, m.name), s.id::int
       FROM flag f JOIN submission s ON s.id = f.submission_id
       LEFT JOIN reaction r ON r.id = s.reaction_id LEFT JOIN molecule m ON m.id = s.molecule_id
      WHERE f.status = 'upheld' AND ${inPathway("s.reaction_id", "s.molecule_id")}`,
  ];
  if (reports) {
    parts.push(
      `SELECT rp0.user_id, 'report_fixed', ${pts("report_fixed")}, coalesce(rp0.resolved_at, rp0.created_at),
              rp0.target_kind, rp0.target_id,
              coalesce((SELECT name FROM reaction WHERE id = rp0.target_id), (SELECT name FROM molecule WHERE id = rp0.target_id),
                       (SELECT symbol FROM gene WHERE id = rp0.target_id)), NULL::int
         FROM report rp0
        WHERE rp0.status = 'resolved'
          AND ($3::text IS NULL
            OR (rp0.target_kind = 'reaction' AND ${inPathway("rp0.target_id", "NULL")})
            OR (rp0.target_kind = 'molecule' AND ${inPathway("NULL", "rp0.target_id")})
            OR (rp0.target_kind = 'gene' AND EXISTS (
                 SELECT 1 FROM pathway_reaction pr JOIN claim c ON c.reaction_id = pr.reaction_id
                  WHERE pr.pathway_id = $3 AND c.gene_id = rp0.target_id)))`,
    );
  }
  if (summaries) {
    parts.push(
      `SELECT sp.user_id, 'summary_written', ${pts("summary_written")}, coalesce(sp.resolved_at, sp.created_at),
              'pathway', sp.pathway_id, p.name, NULL::int
         FROM summary_proposal sp JOIN pathway p ON p.id = sp.pathway_id
        WHERE sp.status = 'accepted' AND ($3::text IS NULL OR sp.pathway_id = $3)`,
    );
  }
  return `SELECT * FROM (${parts.join("\nUNION ALL\n")}) e(user_id, activity, points, at, entity_kind, entity_id, entity_name, submission_id)
          WHERE ($1::text IS NULL OR e.user_id = $1) AND ($2::timestamptz IS NULL OR e.at >= $2)`;
}

export type Period = "30d" | "year" | "all";
export const PERIODS: { id: Period; label: string }[] = [
  { id: "30d", label: "Last 30 days" },
  { id: "year", label: "This year" },
  { id: "all", label: "All time" },
];
export const isPeriod = (v: unknown): v is Period => PERIODS.some((p) => p.id === v);

export function periodStart(period: Period, now = new Date()): string | null {
  if (period === "30d") return new Date(now.getTime() - 30 * 86400_000).toISOString();
  if (period === "year") return new Date(Date.UTC(now.getUTCFullYear(), 0, 1)).toISOString();
  return null;
}

export async function creditEvents(opts: { userId?: string; since?: string | null; pathwayId?: string | null } = {}): Promise<CreditEvent[]> {
  const rows = await query(`${await eventsSql()} ORDER BY e.at DESC`, [opts.userId ?? null, opts.since ?? null, opts.pathwayId ?? null]);
  return rows.map((r) => ({ ...r, points: Number(r.points), at: new Date(r.at as string).toISOString() })) as CreditEvent[];
}

export interface LeaderRow {
  id: string;
  name: string;
  points: number;
  /** Accepted contributions, reports and summaries: the work itself, not reviews. */
  accepted: number;
  reviews: number;
}

/** Contributors ranked by points earned in the window. Bots and banned accounts are left out. */
export async function leaderboard(opts: { since?: string | null; pathwayId?: string | null; limit?: number } = {}): Promise<LeaderRow[]> {
  const rows = await query(
    `WITH e AS (${await eventsSql()})
     SELECT u.id, u.name, sum(e.points)::int AS points,
            count(*) FILTER (WHERE e.activity NOT IN ('review_confirmed', 'flag_upheld'))::int AS accepted,
            count(*) FILTER (WHERE e.activity = 'review_confirmed')::int AS reviews
       FROM e JOIN app_user u ON u.id = e.user_id
      WHERE u.role NOT IN ('bot', 'banned')
      GROUP BY u.id, u.name
      ORDER BY points DESC, accepted DESC, u.name
      LIMIT ${Math.max(1, Math.min(opts.limit ?? 50, 10000))}`,
    [null, opts.since ?? null, opts.pathwayId ?? null],
  );
  return rows as LeaderRow[];
}

/** A contributor's all-time leaderboard position (1-based), or null if they aren't on it. */
export async function contributorRank(userId: string): Promise<number | null> {
  const [row] = await query(
    `WITH e AS (${await eventsSql()}),
     board AS (
       SELECT u.id, row_number() OVER (ORDER BY sum(e.points) DESC, count(*) FILTER (WHERE e.activity NOT IN ('review_confirmed', 'flag_upheld')) DESC, u.name) AS rank
         FROM e JOIN app_user u ON u.id = e.user_id
        WHERE u.role NOT IN ('bot', 'banned')
        GROUP BY u.id, u.name)
     SELECT rank::int FROM board WHERE id = $4`,
    [null, null, null, userId],
  );
  return (row?.rank as number | undefined) ?? null;
}

/** How a contributor's reviews turned out: confirmed out of those already decided. */
export async function reviewRecord(q: Query, userId: string): Promise<{ decided: number; confirmed: number; pending: number }> {
  const [r] = await q(
    `SELECT count(*) FILTER (WHERE s.status <> 'open')::int AS decided,
            count(*) FILTER (WHERE (s.status = 'accepted' AND v.value = 1) OR (s.status IN ('rejected', 'reverted') AND v.value = -1))::int AS confirmed,
            count(*) FILTER (WHERE s.status = 'open')::int AS pending
       FROM vote v JOIN submission s ON s.id = v.submission_id WHERE v.user_id = $1`,
    [userId],
  );
  return { decided: r?.decided ?? 0, confirmed: r?.confirmed ?? 0, pending: r?.pending ?? 0 };
}

export interface Milestone {
  id: string;
  title: string;
  criterion: string;
  earned: boolean;
  /** When it was earned, if it was. */
  at: string | null;
  detail?: string;
}

/** Milestones, from a contributor's events (oldest first is not required). Absolute, not competitive. */
export async function milestones(userId: string, events: CreditEvent[]): Promise<Milestone[]> {
  const asc = [...events].sort((a, b) => a.at.localeCompare(b.at));
  const nth = (list: CreditEvent[], n: number) => (list.length >= n ? list[n - 1].at : null);
  const work = asc.filter((e) => e.submission_id !== null && e.activity !== "review_confirmed" && e.activity !== "flag_upheld");
  const enzymes = asc.filter((e) => e.activity === "enzyme_assigned");
  const reviews = asc.filter((e) => e.activity === "review_confirmed");
  const reports = asc.filter((e) => e.activity === "report_fixed");
  const summaries = asc.filter((e) => e.activity === "summary_written");
  const record = await reviewRecord(query, userId);
  const accuracy = record.decided ? record.confirmed / record.decided : 0;
  const careful = reviews.length >= 10 && accuracy >= 0.8;

  // Pathway steward: 5 accepted contributions on reactions of one pathway.
  const steward = (await query(
    `SELECT p.id, p.name, count(DISTINCT s.id)::int AS n, (array_agg(coalesce(s.resolved_at, s.created_at) ORDER BY coalesce(s.resolved_at, s.created_at)))[5]::text AS at
       FROM submission s JOIN pathway_reaction pr ON pr.reaction_id = s.reaction_id JOIN pathway p ON p.id = pr.pathway_id
      WHERE s.user_id = $1 AND s.status = 'accepted'
      GROUP BY p.id, p.name HAVING count(DISTINCT s.id) >= 5
      ORDER BY n DESC, p.name LIMIT 3`,
    [userId],
  )) as { id: string; name: string; n: number; at: string }[];

  return [
    {
      id: "first",
      title: "First contribution accepted",
      criterion: "1 accepted contribution",
      earned: work.length >= 1,
      at: nth(work, 1),
    },
    {
      id: "enzyme-finder",
      title: "Enzyme finder",
      criterion: "Assigned an enzyme to an orphan reaction",
      earned: enzymes.length >= 1,
      at: nth(enzymes, 1),
      detail: enzymes.length > 1 ? `${enzymes.length} orphan reactions` : undefined,
    },
    {
      id: "trusted",
      title: "Trusted reviewer",
      criterion: `${TRUSTED_AFTER} accepted contributions; your reviews count double`,
      earned: work.length >= TRUSTED_AFTER,
      at: nth(work, TRUSTED_AFTER),
    },
    {
      id: "careful",
      title: "Careful reviewer",
      criterion: "10 confirmed reviews, at least 80% of decided reviews confirmed",
      earned: careful,
      at: careful ? nth(reviews, 10) : null,
      detail: record.decided ? `${Math.round(accuracy * 100)}% of ${record.decided} decided reviews` : undefined,
    },
    {
      id: "steward",
      title: "Pathway steward",
      criterion: "5 accepted contributions in one pathway",
      earned: steward.length > 0,
      at: steward[0] ? new Date(steward[0].at).toISOString() : null,
      detail: steward.length ? steward.map((s) => s.name).join(", ") : undefined,
    },
    {
      id: "error-spotter",
      title: "Error spotter",
      criterion: "3 problem reports resolved",
      earned: reports.length >= 3,
      at: nth(reports, 3),
    },
    {
      id: "summary-author",
      title: "Summary author",
      criterion: "A pathway summary accepted",
      earned: summaries.length >= 1,
      at: nth(summaries, 1),
    },
  ];
}

/** Points per activity, in the order of CREDIT_ACTIVITIES. */
export function breakdown(events: CreditEvent[]): { activity: CreditActivity; count: number; points: number }[] {
  return (Object.keys(CREDIT_ACTIVITIES) as CreditActivity[])
    .map((activity) => {
      const list = events.filter((e) => e.activity === activity);
      return { activity, count: list.length, points: list.reduce((s, e) => s + e.points, 0) };
    })
    .filter((b) => b.count > 0);
}

/** Gaps contributors have closed in a pathway: accepted work whose gap is no longer open. */
export async function pathwayClosedGaps(pathwayId: string): Promise<number> {
  const [r] = await query(
    `SELECT count(*)::int AS n FROM (
       SELECT DISTINCT s.gap_type, s.reaction_id FROM submission s
         JOIN pathway_reaction pr ON pr.reaction_id = s.reaction_id AND pr.pathway_id = $1
        WHERE s.status = 'accepted'
          AND NOT EXISTS (SELECT 1 FROM gap g WHERE g.gap_type = s.gap_type AND g.reaction_id = s.reaction_id)) x`,
    [pathwayId],
  );
  return r?.n ?? 0;
}

/** Pathways a contributor has improved, with how many open gaps each still has. */
export async function pathwaysWorkedOn(userId: string): Promise<{ id: string; name: string; accepted: number }[]> {
  return (await query(
    `SELECT p.id, p.name, count(DISTINCT s.id)::int AS accepted
       FROM submission s JOIN pathway_reaction pr ON pr.reaction_id = s.reaction_id JOIN pathway p ON p.id = pr.pathway_id
      WHERE s.user_id = $1 AND s.status = 'accepted'
      GROUP BY p.id, p.name ORDER BY accepted DESC, p.name LIMIT 5`,
    [userId],
  )) as { id: string; name: string; accepted: number }[];
}
