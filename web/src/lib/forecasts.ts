/**
 * Forecasts (migration 025): a game played on predictions.
 *
 * A player stakes game points on whether curators will accept a prediction as the answer to its
 * gap. It is a game and only a game: game points are not credit, they never reach the credit
 * leaderboard or a contributor's credit record, and nothing here touches claims, trust or the
 * upstream gate. See docs/forecasts.md.
 *
 * Rules that keep it honest:
 * - Points only move when the curation record decides something: a matching submission accepted
 *   (right), rejected or reverted (wrong), or a different answer accepted for the same gap
 *   (wrong). Nothing is stored about the outcome; it is read from the record every time.
 * - Forecasting closes on a gap as soon as anyone files something that could decide it, so nobody
 *   can forecast with the votes in front of them.
 * - Your own rejected submission never settles your own forecast, so you can't sink a prediction
 *   you bet against.
 * - Anyone with a forecast on a gap can't vote on, accept, reject or revert contributions to it.
 * - Odds come from how often the prediction's method is right when tested, so a forecast on the
 *   obvious side pays little.
 *
 * Production only migrates when the Sync data workflow runs, so every read works on a database
 * without the table: it returns nothing instead of failing.
 */
import { query, tableExists, transaction, type Query } from "./db";
import type { Viewer } from "./auth";
import { CurationError, assertActive } from "./curation";
import { METHODS, hasPredictions, listBenchmarks, type Benchmark, type Prediction } from "./predictions";

/** Game points every player starts with. */
export const STARTING_POINTS = 100;
/** The most one forecast can stake. */
export const MAX_STAKE = 20;
/** New forecasts per player per rolling 24 hours. */
export const DAILY_FORECASTS = 30;
/** Odds never go beyond these, so no forecast is free and none is hopeless. */
export const MIN_CHANCE = 0.05;
export const MAX_CHANCE = 0.9;

export type Side = "right" | "wrong";
export type ForecastState = "open" | "right" | "wrong" | "void";

export const isSide = (v: unknown): v is Side => v === "right" || v === "wrong";

/** Which predictions can be forecast: only those a submission can be matched against. */
export function forecastable(p: Pick<Prediction, "suggests" | "reaction_id" | "gene_id">): boolean {
  if (!p.reaction_id) return false;
  if (p.suggests === "citation") return true;
  return p.suggests === "enzyme" && !!p.gene_id;
}

/**
 * The chance a prediction is right, from its method's tested numbers and where it sits in that
 * method's list for the gap (1 = the method's first guess). The first guess gets the method's
 * first-guess hit rate; the next two share what the method's top-three hit rate adds on top;
 * anything further down gets the floor.
 */
export function chanceFor(rank: number, benchmarks: Pick<Benchmark, "metric" | "value">[]): number {
  const metric = (m: string) => {
    const b = benchmarks.find((x) => x.metric === m);
    return b && Number.isFinite(Number(b.value)) ? Number(b.value) : null;
  };
  const hit = metric("hit_rate") ?? 0.3;
  const top = metric("top_hit_rate") ?? hit / 2;
  const raw = rank <= 1 ? top : rank <= 3 ? Math.max(hit - top, 0) / 2 : 0;
  return Math.round(Math.min(MAX_CHANCE, Math.max(MIN_CHANCE, raw)) * 100) / 100;
}

/** What a winning forecast gains on top of getting its stake back. Fair odds at `chance`. */
export function winnings(stake: number, side: Side, chance: number): number {
  const ratio = side === "right" ? (1 - chance) / chance : chance / (1 - chance);
  return Math.max(1, Math.round(stake * ratio));
}

/** What a forecast does to the player's points once it is settled. */
export function net(f: { state: ForecastState; side: Side; stake: number; chance: number }): number {
  if (f.state === "open" || f.state === "void") return 0;
  return f.state === f.side ? winnings(f.stake, f.side, f.chance) : -f.stake;
}

/** True once migration 025 has run. */
export function hasForecasts(): Promise<boolean> {
  return tableExists("forecast");
}

// A submission that names what the forecast's prediction names, on the same reaction.
const MATCHES = `s.reaction_id = f.reaction_id AND (
    (f.suggests = 'enzyme' AND s.gene_id = f.gene_id)
    OR (f.suggests = 'citation' AND s.citation_kind = 'pmid' AND s.citation = f.value))`;
// A submission on the same gap.
const SAME_GAP = `s.gap_type = f.gap_type AND s.reaction_id IS NOT DISTINCT FROM f.reaction_id
    AND s.molecule_id IS NOT DISTINCT FROM f.molecule_id`;

/**
 * SQL for every forecast with its state, read from the curation record. Right wins over wrong
 * (a matching answer accepted settles it even if another answer was accepted too), and wrong
 * over void.
 */
async function forecastsSql(): Promise<string> {
  const [predictions, dismissals] = await Promise.all([hasPredictions(), tableExists("gap_dismissal")]);
  const stillPredicted = predictions
    ? `EXISTS (SELECT 1 FROM prediction p WHERE p.method = f.method AND p.gap_type = f.gap_type
         AND p.reaction_id IS NOT DISTINCT FROM f.reaction_id AND p.molecule_id IS NOT DISTINCT FROM f.molecule_id
         AND p.compartment_id IS NOT DISTINCT FROM f.compartment_id AND p.value = f.value)`
    : "false";
  const dismissed = dismissals
    ? `EXISTS (SELECT 1 FROM gap_dismissal d WHERE d.gap_type = f.gap_type
         AND d.reaction_id IS NOT DISTINCT FROM f.reaction_id AND d.molecule_id IS NOT DISTINCT FROM f.molecule_id)`
    : "false";
  return `SELECT f.id::int AS id, f.user_id, f.method, f.gap_type, f.reaction_id, f.molecule_id, f.compartment_id,
                 f.suggests, f.value, f.gene_id, f.label, f.side, f.stake, f.chance::float8 AS chance, f.created_at,
                 r.name AS reaction_name,
                 CASE
                   WHEN EXISTS (SELECT 1 FROM submission s WHERE ${MATCHES} AND s.status = 'accepted') THEN 'right'
                   WHEN EXISTS (SELECT 1 FROM submission s WHERE ${MATCHES} AND s.status IN ('rejected', 'reverted')
                                  AND s.user_id <> f.user_id)
                     OR EXISTS (SELECT 1 FROM submission s WHERE ${SAME_GAP} AND s.status = 'accepted'
                                  AND NOT (${MATCHES})) THEN 'wrong'
                   WHEN ${dismissed} OR NOT ${stillPredicted} THEN 'void'
                   ELSE 'open'
                 END AS state,
                 (SELECT max(s.resolved_at) FROM submission s WHERE ${SAME_GAP} AND s.status <> 'open') AS decided_at
            FROM forecast f LEFT JOIN reaction r ON r.id = f.reaction_id`;
}

export interface Forecast {
  id: number;
  user_id: string;
  method: string;
  gap_type: string;
  reaction_id: string | null;
  reaction_name: string | null;
  molecule_id: string | null;
  compartment_id: string | null;
  suggests: "citation" | "enzyme";
  value: string;
  gene_id: string | null;
  label: string;
  side: Side;
  stake: number;
  chance: number;
  created_at: string;
  state: ForecastState;
  decided_at: string | null;
  /** Points won or lost; 0 while open or void. */
  net: number;
}

function withNet(rows: Record<string, unknown>[]): Forecast[] {
  return rows.map((r) => {
    const f = { ...r, stake: Number(r.stake), chance: Number(r.chance) } as unknown as Forecast;
    return { ...f, net: net(f) };
  });
}

export async function forecastsFor(userId: string): Promise<Forecast[]> {
  if (!(await hasForecasts())) return [];
  return withNet(await query(`SELECT * FROM (${await forecastsSql()}) x WHERE x.user_id = $1 ORDER BY x.created_at DESC`, [userId]));
}

export interface Purse {
  /** Points free to stake now. */
  available: number;
  /** Points riding on open forecasts. */
  staked: number;
  /** Won minus lost, over settled forecasts. */
  net: number;
}

export function purseOf(forecasts: Pick<Forecast, "state" | "stake" | "net">[]): Purse {
  const staked = forecasts.filter((f) => f.state === "open").reduce((a, f) => a + f.stake, 0);
  const won = forecasts.reduce((a, f) => a + f.net, 0);
  return { available: STARTING_POINTS + won - staked, staked, net: won };
}

export interface ForecasterRow {
  id: string;
  name: string;
  net: number;
  settled: number;
  right: number;
  open: number;
}

/** Players ranked by points won. Bots and banned accounts are left out. */
export async function forecasters(limit = 50): Promise<ForecasterRow[]> {
  if (!(await hasForecasts())) return [];
  const rows = withNet(await query(await forecastsSql()));
  const users = await query<{ id: string; name: string }>(
    `SELECT id, name FROM app_user WHERE id = ANY($1) AND role NOT IN ('bot', 'banned')`,
    [[...new Set(rows.map((r) => r.user_id))]],
  );
  const board = users.map((u) => {
    const mine = rows.filter((r) => r.user_id === u.id);
    const settled = mine.filter((r) => r.state === "right" || r.state === "wrong");
    return {
      id: u.id,
      name: u.name,
      net: mine.reduce((a, r) => a + r.net, 0),
      settled: settled.length,
      right: settled.filter((r) => r.state === r.side).length,
      open: mine.filter((r) => r.state === "open").length,
    };
  });
  return board.sort((a, b) => b.net - a.net || b.settled - a.settled || a.name.localeCompare(b.name)).slice(0, limit);
}

/** What the forecast controls on a prediction need: its odds, whether it is open, the crowd. */
export interface ForecastInfo {
  chance: number;
  /** Why forecasting is closed on this prediction, or null when it is open. */
  closed: string | null;
  right: number;
  wrong: number;
  /** The viewer's own forecast on it, if any. */
  mine: { side: Side; stake: number; chance: number } | null;
}

/** Why nobody can forecast on this gap now, or null. Run inside the placing transaction too. */
async function closedReason(
  q: Query,
  p: Pick<Prediction, "suggests" | "reaction_id" | "molecule_id" | "gap_type" | "gene_id" | "value">,
): Promise<string | null> {
  const f = `(SELECT $1::text AS reaction_id, $2::text AS molecule_id, $3::text AS gap_type, $4::text AS suggests,
                     $5::text AS gene_id, $6::text AS value) f`;
  const params = [p.reaction_id, p.molecule_id, p.gap_type, p.suggests, p.gene_id, p.value];
  const [row] = await q(
    `SELECT EXISTS (SELECT 1 FROM submission s, ${f} WHERE ${MATCHES}) AS named,
            EXISTS (SELECT 1 FROM submission s, ${f} WHERE ${SAME_GAP} AND s.status IN ('open', 'accepted')) AS filed`,
    params,
  );
  if (row?.named) return "Someone has already filed this answer, so forecasting on it is closed.";
  if (row?.filed) return "A contribution to this gap is already filed or accepted, so forecasting on it is closed.";
  return null;
}

/** Odds, state and the crowd's forecasts for each forecastable prediction, by prediction id. */
export async function forecastInfo(predictions: Prediction[], viewer: Viewer | null): Promise<Record<number, ForecastInfo>> {
  const list = predictions.filter(forecastable);
  if (!list.length || !(await hasForecasts())) return {};
  // bigserial ids arrive as strings from Postgres and numbers from PGlite.
  const ids = list.map((p) => Number(p.id));
  const [ranks, benchmarks, crowd] = await Promise.all([
    query<{ id: number; rank: number }>(
      `SELECT p.id::int AS id, (SELECT count(*) FROM prediction o
                 WHERE o.method = p.method AND o.gap_type = p.gap_type
                   AND o.reaction_id IS NOT DISTINCT FROM p.reaction_id AND o.molecule_id IS NOT DISTINCT FROM p.molecule_id
                   AND o.compartment_id IS NOT DISTINCT FROM p.compartment_id
                   AND (o.score > p.score OR (o.score = p.score AND o.id < p.id)))::int + 1 AS rank
         FROM prediction p WHERE p.id = ANY($1)`,
      [ids],
    ),
    listBenchmarks(),
    query<{ pid: number; user_id: string; side: Side; stake: number; chance: number }>(
      `SELECT p.id::int AS pid, f.user_id, f.side, f.stake, f.chance::float8 AS chance
         FROM prediction p JOIN forecast f ON f.method = p.method AND f.gap_type = p.gap_type
          AND f.reaction_id IS NOT DISTINCT FROM p.reaction_id AND f.molecule_id IS NOT DISTINCT FROM p.molecule_id
          AND f.compartment_id IS NOT DISTINCT FROM p.compartment_id AND f.value = p.value
        WHERE p.id = ANY($1)`,
      [ids],
    ),
  ]);
  const out: Record<number, ForecastInfo> = {};
  for (const p of list) {
    const pid = Number(p.id);
    const rank = ranks.find((r) => r.id === pid)?.rank ?? 1;
    const here = crowd.filter((c) => c.pid === pid);
    const mine = viewer ? here.find((c) => c.user_id === viewer.id) : undefined;
    out[p.id] = {
      chance: chanceFor(rank, benchmarks.filter((b) => b.method === p.method)),
      closed: await closedReason(query, p),
      right: here.filter((c) => c.side === "right").length,
      wrong: here.filter((c) => c.side === "wrong").length,
      mine: mine ? { side: mine.side, stake: Number(mine.stake), chance: Number(mine.chance) } : null,
    };
  }
  return out;
}

/** Stake game points on a prediction. Returns the new forecast's id. */
export async function placeForecast(user: Viewer, predictionId: number, side: Side, stake: number): Promise<number> {
  assertActive(user);
  if (!isSide(side)) throw new CurationError("Pick right or wrong.");
  if (!Number.isInteger(stake) || stake < 1 || stake > MAX_STAKE) {
    throw new CurationError(`Stake between 1 and ${MAX_STAKE} points.`);
  }
  if (!(await hasForecasts())) throw new CurationError("Forecasts aren't switched on yet. They arrive with the next data sync.");
  // Everything that reads through the shared pool happens before the transaction: PGlite has one
  // connection, so a query outside `q` inside the transaction would wait forever.
  const [benchmarks, sql] = await Promise.all([listBenchmarks(), forecastsSql()]);
  return transaction(async (q) => {
    // One player at a time: their purse is checked and spent in the same transaction.
    await q(`SELECT 1 FROM app_user WHERE id = $1 FOR UPDATE`, [user.id]);
    const [p] = (await q(`SELECT * FROM prediction WHERE id = $1`, [predictionId])) as Prediction[];
    if (!p) throw new CurationError("That prediction is gone: predictions are rebuilt with each data sync. Reload the page.");
    if (!METHODS[p.method]) throw new CurationError("Unknown method.");
    if (!forecastable(p)) throw new CurationError("This kind of prediction can't be settled by a contribution, so it can't be forecast.");
    const closed = await closedReason(q, p);
    if (closed) throw new CurationError(closed);

    const [{ n }] = await q(
      `SELECT count(*)::int AS n FROM forecast WHERE user_id = $1 AND created_at > now() - interval '24 hours'`,
      [user.id],
    );
    if (n >= DAILY_FORECASTS) throw new CurationError(`That's ${DAILY_FORECASTS} forecasts today. Come back tomorrow.`);

    const mine = withNet(await q(`SELECT * FROM (${sql}) x WHERE x.user_id = $1`, [user.id]));
    const purse = purseOf(mine);
    if (stake > purse.available) {
      throw new CurationError(`You have ${purse.available} game points free to stake.`);
    }

    const [{ rank }] = await q(
      `SELECT (SELECT count(*) FROM prediction o WHERE o.method = p.method AND o.gap_type = p.gap_type
                 AND o.reaction_id IS NOT DISTINCT FROM p.reaction_id AND o.molecule_id IS NOT DISTINCT FROM p.molecule_id
                 AND o.compartment_id IS NOT DISTINCT FROM p.compartment_id
                 AND (o.score > p.score OR (o.score = p.score AND o.id < p.id)))::int + 1 AS rank
         FROM prediction p WHERE p.id = $1`,
      [predictionId],
    );
    const chance = chanceFor(rank, benchmarks.filter((b) => b.method === p.method));
    const [row] = await q(
      `INSERT INTO forecast (user_id, method, gap_type, reaction_id, molecule_id, compartment_id, suggests, value, gene_id,
                             label, side, stake, chance)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13)
       ON CONFLICT DO NOTHING
       RETURNING id::int AS id`,
      [user.id, p.method, p.gap_type, p.reaction_id, p.molecule_id, p.compartment_id, p.suggests, p.value, p.gene_id, p.label,
        side, stake, chance],
    );
    if (!row) throw new CurationError("You've already made a forecast on this prediction.");
    return row.id as number;
  });
}
