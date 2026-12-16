"use server";

import { revalidatePath } from "next/cache";
import { getUser } from "@/lib/auth";
import { CurationError } from "@/lib/curation";
import type { ActionState } from "@/app/actions";

async function run(fn: () => Promise<unknown>, path = "/"): Promise<ActionState> {
  try {
    await fn();
  } catch (err) {
    if (err instanceof CurationError) return { error: err.message };
    throw err;
  }
  revalidatePath(path, "layout");
  return { ok: true, at: Date.now() };
}

export async function proposeSummaryAction(_: ActionState, form: FormData): Promise<ActionState> {
  const user = await getUser();
  if (!user) return { error: "Please sign in first." };
  const { proposeSummary } = await import("@/lib/summaries");
  return run(() => proposeSummary(user, String(form.get("pathwayId") ?? ""), String(form.get("text") ?? "")));
}

export async function resolveSummaryAction(_: ActionState, form: FormData): Promise<ActionState> {
  const user = await getUser();
  if (!user) return { error: "Please sign in." };
  const { resolveSummaryProposal } = await import("@/lib/summaries");
  const accept = form.get("decision") === "accept";
  const id = Number(form.get("id"));
  if (!Number.isSafeInteger(id) || id <= 0) return { error: "That proposal could not be found. Please reload the page." };
  return run(() =>
    resolveSummaryProposal(user, id, accept, {
      text: (form.get("text") as string) || null,
      note: (form.get("note") as string) || null,
    }),
  );
}

export async function setRouteStepAction(pathwayId: string, reactionId: string, onRoute: boolean): Promise<ActionState> {
  const user = await getUser();
  if (!user) return { error: "Please sign in." };
  const { setRouteStep } = await import("@/lib/summaries");
  return run(() => setRouteStep(user, pathwayId, reactionId, onRoute), `/pathways/${pathwayId}`);
}
