"use server";

import { getUser } from "@/lib/auth";
import { runAction } from "@/lib/run-action";
import type { ActionState } from "@/app/actions";

export async function proposeSummaryAction(_: ActionState, form: FormData): Promise<ActionState> {
  const user = await getUser();
  if (!user) return { error: "Please sign in first." };
  const { proposeSummary } = await import("@/lib/summaries");
  return runAction(() => proposeSummary(user, String(form.get("pathwayId") ?? ""), String(form.get("text") ?? "")));
}

export async function resolveSummaryAction(_: ActionState, form: FormData): Promise<ActionState> {
  const user = await getUser();
  if (!user) return { error: "Please sign in." };
  const { resolveSummaryProposal } = await import("@/lib/summaries");
  const accept = form.get("decision") === "accept";
  const id = Number(form.get("id"));
  if (!Number.isSafeInteger(id) || id <= 0) return { error: "That proposal could not be found. Please reload the page." };
  return runAction(() =>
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
  return runAction(() => setRouteStep(user, pathwayId, reactionId, onRoute), `/pathways/${pathwayId}`);
}
