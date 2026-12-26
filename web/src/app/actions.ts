"use server";

import { revalidatePath } from "next/cache";
import { runAction } from "@/lib/run-action";
import { redirect } from "next/navigation";
import crypto from "node:crypto";
import { demoCuratorsAllowed, demoSignInAllowed, getUser, signIn, signOut } from "@/lib/auth";
import {
  castVote,
  createSubmission,
  curatorDecide,
  CurationError,
  flagSubmission,
  resolveFlag,
  revertSubmission,
  setRole,
} from "@/lib/curation";
import { ROLES, isGapType, isReportProblem, type ReportTarget, type Role } from "@/lib/domain";
import { markAllRead, setWatch, WATCH_KINDS, type WatchKind } from "@/lib/notify";

export async function signOutAction() {
  await signOut();
  redirect("/");
}

function safeNext(next: FormDataEntryValue | null): string {
  const s = typeof next === "string" ? next : "/";
  return s.startsWith("/") && !s.startsWith("//") && !s.includes("\\") ? s : "/";
}

/** A positive integer id from a form field, or a user-facing error for stale or tampered forms. */
function formId(form: FormData, field: string): number {
  const n = Number(form.get(field));
  if (!Number.isSafeInteger(n) || n <= 0) throw new CurationError("That item could not be found. Please reload the page.");
  return n;
}

export async function demoSignInAction(_: unknown, form: FormData): Promise<{ error?: string }> {
  if (!demoSignInAllowed) {
    return { error: "Demo sign-in is turned off. Please sign in with ORCID." };
  }
  const name = String(form.get("name") ?? "").trim().slice(0, 60);
  if (name.length < 2) return { error: "Enter a name of at least 2 characters." };
  const curator = form.get("curator") === "on" && demoCuratorsAllowed;
  await signIn({ id: `demo:${crypto.randomUUID().slice(0, 8)}`, name }, curator ? { role: "curator" } : {});
  redirect(safeNext(form.get("next")));
}

export interface ContributionState {
  ok?: boolean;
  at?: number;
  error?: string;
}

export async function submitContributionAction(_: ContributionState, form: FormData): Promise<ContributionState> {
  const user = await getUser();
  if (!user) return { error: "Please sign in first." };
  const gapType = String(form.get("gapType") ?? "");
  if (!isGapType(gapType)) return { error: "Unknown gap type." };
  try {
    await createSubmission(user, {
      gapType,
      reactionId: (form.get("reactionId") as string) || null,
      moleculeId: (form.get("moleculeId") as string) || null,
      compartmentId: (form.get("compartmentId") as string) || null,
      geneId: (form.get("geneId") as string) || null,
      citation: (form.get("citation") as string) || null,
      note: (form.get("note") as string) || null,
    });
  } catch (err) {
    if (err instanceof CurationError) return { error: err.message };
    throw err;
  }
  revalidatePath("/", "layout");
  return { ok: true, at: Date.now() };
}

export async function submitPaperAction(_: ContributionState, form: FormData): Promise<ContributionState & { filed?: number; skipped?: string[] }> {
  const user = await getUser();
  if (!user) return { error: "Please sign in first." };
  const citation = String(form.get("citation") ?? "");
  const statements = form
    .getAll("statement")
    .map(String)
    .map((v) => {
      const [reactionId, geneId] = v.split("|");
      return { reactionId, geneId: geneId || null };
    })
    .filter((s) => s.reactionId);
  try {
    const { createPaperSubmissions } = await import("@/lib/curation");
    const { filed, skipped } = await createPaperSubmissions(user, citation, statements, String(form.get("note") ?? "").trim() || null);
    revalidatePath("/", "layout");
    return { ok: filed > 0, at: Date.now(), filed, skipped, error: filed ? undefined : skipped[0] };
  } catch (err) {
    if (err instanceof CurationError) return { error: err.message };
    throw err;
  }
}

export async function voteAction(
  _: { error?: string; status?: string },
  form: FormData,
): Promise<{ error?: string; status?: string }> {
  const user = await getUser();
  if (!user) return { error: "Please sign in to review." };
  const value = Number(form.get("value")) === -1 ? -1 : 1;
  try {
    const status = await castVote(user, formId(form, "submissionId"), value);
    revalidatePath("/", "layout");
    return { status };
  } catch (err) {
    if (err instanceof CurationError) return { error: err.message };
    throw err;
  }
}

export interface ActionState {
  ok?: boolean;
  at?: number;
  error?: string;
}

/** Curator tools: accept, reject or revert a submission directly. */
export async function moderateAction(_: ActionState, form: FormData): Promise<ActionState> {
  const user = await getUser();
  if (!user) return { error: "Please sign in." };
  const op = String(form.get("op"));
  const note = (form.get("note") as string) || null;
  return runAction(() =>
    op === "revert"
      ? revertSubmission(user, formId(form, "submissionId"), note)
      : curatorDecide(user, formId(form, "submissionId"), op === "accept" ? "accepted" : "rejected", note),
  );
}

export async function flagAction(_: ActionState, form: FormData): Promise<ActionState> {
  const user = await getUser();
  if (!user) return { error: "Please sign in to flag." };
  return runAction(() => flagSubmission(user, formId(form, "submissionId"), String(form.get("reason") ?? "")));
}

export async function resolveFlagAction(_: ActionState, form: FormData): Promise<ActionState> {
  const user = await getUser();
  if (!user) return { error: "Please sign in." };
  const outcome = form.get("outcome") === "upheld" ? "upheld" : "dismissed";
  return runAction(() => resolveFlag(user, formId(form, "flagId"), outcome, (form.get("note") as string) || null));
}

export async function setRoleAction(_: ActionState, form: FormData): Promise<ActionState> {
  const user = await getUser();
  if (!user) return { error: "Please sign in." };
  const role = String(form.get("role")) as Role;
  if (!ROLES.includes(role)) return { error: "Unknown role." };
  return runAction(() => setRole(user, String(form.get("userId")), role));
}

export async function watchAction(_: ActionState, form: FormData): Promise<ActionState> {
  const user = await getUser();
  if (!user) return { error: "Please sign in to follow updates." };
  const kind = String(form.get("kind")) as WatchKind;
  if (!WATCH_KINDS.includes(kind)) return { error: "Unknown item." };
  return runAction(() => setWatch(user.id, kind, String(form.get("id")), form.get("on") === "1"));
}

export async function markReadAction() {
  const user = await getUser();
  if (!user) return;
  await markAllRead(user.id);
  revalidatePath("/", "layout");
}

export async function overlayAction(text: string, opts: { background?: string; excludeHubs?: boolean } = {}) {
  const { parseOverlayTable, resolveOverlay } = await import("@/lib/overlay");
  const { items, columns } = parseOverlayTable(String(text ?? "").slice(0, 400_000));
  return resolveOverlay(items, {
    background: typeof opts.background === "string" ? opts.background.slice(0, 400_000) : undefined,
    excludeHubs: opts.excludeHubs !== false,
    columns,
  });
}

/** Two pasted lists compared: only in one, only in the other, in both. */
export async function compareOverlayAction(
  text1: string,
  text2: string,
  opts: { background?: string; excludeHubs?: boolean; names?: [string, string] } = {},
) {
  const { parseOverlay, compareOverlay } = await import("@/lib/overlay");
  const name = (v: unknown, d: string) => (typeof v === "string" && v.trim() ? v.trim().slice(0, 60) : d);
  return compareOverlay(parseOverlay(String(text1 ?? "").slice(0, 400_000)), parseOverlay(String(text2 ?? "").slice(0, 400_000)), {
    background: typeof opts.background === "string" ? opts.background.slice(0, 400_000) : undefined,
    excludeHubs: opts.excludeHubs !== false,
    names: [name(opts.names?.[0], "List 1"), name(opts.names?.[1], "List 2")],
  });
}

/** Store the pasted lists under a random link, only when the user asks for one. */
export async function createOverlayShareAction(
  payload: unknown,
): Promise<{ token: string; deleteKey: string; expiresAt: string } | { error: string }> {
  const { cleanShare, createShare, ShareLimitError } = await import("@/lib/overlay-share");
  const clean = cleanShare(payload);
  if (!clean) return { error: "There's nothing to share, or the list is too long to share." };
  try {
    const user = await getUser();
    const { clientIp, hashSender } = await import("@/lib/sender");
    return await createShare(clean, user ? { userId: user.id } : { ipHash: hashSender(await clientIp(), "share") });
  } catch (err) {
    if (err instanceof ShareLimitError) return { error: err.message };
    console.error("Couldn't create an overlay share link", err);
    return { error: "Couldn't create a link. Please try again." };
  }
}

export async function deleteOverlayShareAction(token: string, deleteKey: string): Promise<boolean> {
  const { deleteShare } = await import("@/lib/overlay-share");
  return deleteShare(String(token), String(deleteKey));
}

export async function saveLayoutAction(pathwayId: string, positions: Record<string, [number, number]> | null): Promise<ActionState> {
  const user = await getUser();
  if (!user) return { error: "Please sign in." };
  const { saveLayout, resetLayout } = await import("@/lib/layouts");
  return runAction(() => (positions ? saveLayout(user, pathwayId, positions) : resetLayout(user, pathwayId)));
}

/** Pathway enrichment for an overlay already stored in the browser. */
export async function overlayEnrichmentAction(
  geneIds: string[],
  moleculeIds: string[],
  opts: { backgroundGenes?: string[] | null; backgroundMolecules?: string[] | null; excludeHubs?: boolean } = {},
) {
  const { enrich } = await import("@/lib/overlay");
  const ids = (a: unknown) => (Array.isArray(a) ? a.slice(0, 20000).map(String) : null);
  return enrich(ids(geneIds) ?? [], ids(moleculeIds) ?? [], {
    backgroundGenes: ids(opts.backgroundGenes),
    backgroundMolecules: ids(opts.backgroundMolecules),
    excludeHubs: opts.excludeHubs !== false,
  });
}

export async function reportProblemAction(_: ActionState, form: FormData): Promise<ActionState> {
  const user = await getUser();
  if (!user) return { error: "Please sign in to report a problem." };
  const { createReport, REPORT_TARGETS } = await import("@/lib/reports");
  const targetKind = String(form.get("targetKind")) as ReportTarget;
  const problem = String(form.get("problem") ?? "");
  if (!REPORT_TARGETS.includes(targetKind)) return { error: "Unknown item." };
  if (!isReportProblem(problem)) return { error: "Pick what kind of problem it is." };
  return runAction(() =>
    createReport(user, {
      targetKind,
      targetId: String(form.get("targetId") ?? ""),
      problem,
      details: String(form.get("details") ?? ""),
      citation: (form.get("citation") as string) || null,
    }),
  );
}

export async function resolveReportAction(_: ActionState, form: FormData): Promise<ActionState> {
  const user = await getUser();
  if (!user) return { error: "Please sign in." };
  const { resolveReport } = await import("@/lib/reports");
  const outcome = form.get("outcome") === "resolved" ? "resolved" : "dismissed";
  return runAction(() => resolveReport(user, formId(form, "reportId"), outcome, (form.get("note") as string) || null));
}

/** Curator: settle a conflict that Sync data found (/review?tab=conflicts). */
export async function resolveConflictAction(_: ActionState, form: FormData): Promise<ActionState> {
  const user = await getUser();
  if (!user) return { error: "Please sign in." };
  const { resolveConflict } = await import("@/lib/data-status");
  const outcome = form.get("outcome") === "kept_community" ? "kept_community" : "took_upstream";
  return runAction(() => resolveConflict(user, formId(form, "conflictId"), outcome, (form.get("note") as string) || null));
}

/** Curator: "not a gap, because ...". */
export async function dismissGapAction(_: ActionState, form: FormData): Promise<ActionState> {
  const user = await getUser();
  if (!user) return { error: "Please sign in." };
  const { dismissGap, isDismissReason } = await import("@/lib/quality");
  const gapType = String(form.get("gapType") ?? "");
  const reason = String(form.get("reason") ?? "");
  if (!isGapType(gapType)) return { error: "Unknown gap type." };
  if (!isDismissReason(reason)) return { error: "Pick a reason." };
  return runAction(() =>
    dismissGap(user, {
      gapType,
      reactionId: (form.get("reactionId") as string) || null,
      moleculeId: (form.get("moleculeId") as string) || null,
      compartmentId: (form.get("compartmentId") as string) || null,
      reason,
      note: String(form.get("note") ?? ""),
    }),
  );
}

export async function restoreGapAction(_: ActionState, form: FormData): Promise<ActionState> {
  const user = await getUser();
  if (!user) return { error: "Please sign in." };
  const { restoreGap } = await import("@/lib/quality");
  return runAction(() => restoreGap(user, formId(form, "dismissalId")));
}

/** Beta tester feedback. Signed-in testers are linked to their account; everyone else can send it too. */
export async function betaFeedbackAction(_: ActionState, form: FormData): Promise<ActionState> {
  // A hidden field people never see. Bots that fill every field get a quiet "thanks".
  if (String(form.get("website") ?? "")) return { ok: true, at: Date.now() };
  const { parseFeedback, saveFeedback } = await import("@/lib/beta-store");
  const { clientIp } = await import("@/lib/sender");
  const ip = await clientIp();
  const user = await getUser();
  try {
    await saveFeedback(parseFeedback(form), user, ip);
  } catch (err) {
    if (err instanceof CurationError) return { error: err.message };
    throw err;
  }
  return { ok: true, at: Date.now() };
}

/** The forecast game: stake game points on whether curators will accept a prediction. */
export async function forecastAction(_: ActionState, form: FormData): Promise<ActionState> {
  const user = await getUser();
  if (!user) return { error: "Please sign in to forecast." };
  const { isSide, placeForecast } = await import("@/lib/forecasts");
  const side = form.get("side");
  if (!isSide(side)) return { error: "Pick whether you think it's right or wrong." };
  return runAction(() => placeForecast(user, formId(form, "predictionId"), side, Number(form.get("stake"))));
}
