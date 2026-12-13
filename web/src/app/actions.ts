"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import crypto from "node:crypto";
import { getUser, orcidEnabled, signIn, signOut } from "@/lib/auth";
import { castVote, createSubmission, CurationError } from "@/lib/curation";
import { isGapType } from "@/lib/domain";

export async function signOutAction() {
  await signOut();
  redirect("/");
}

function safeNext(next: FormDataEntryValue | null): string {
  const s = typeof next === "string" ? next : "/";
  return s.startsWith("/") && !s.startsWith("//") ? s : "/";
}

export async function demoSignInAction(_: unknown, form: FormData): Promise<{ error?: string }> {
  if (orcidEnabled && process.env.ALLOW_DEMO_SIGNIN !== "true") {
    return { error: "Demo sign-in is turned off. Please sign in with ORCID." };
  }
  const name = String(form.get("name") ?? "").trim().slice(0, 60);
  if (name.length < 2) return { error: "Enter a name of at least 2 characters." };
  await signIn({ id: `demo:${crypto.randomUUID().slice(0, 8)}`, name });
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

export async function voteAction(
  _: { error?: string; status?: string },
  form: FormData,
): Promise<{ error?: string; status?: string }> {
  const user = await getUser();
  if (!user) return { error: "Please sign in to review." };
  const id = Number(form.get("submissionId"));
  const value = Number(form.get("value")) === -1 ? -1 : 1;
  try {
    const status = await castVote(user, id, value);
    revalidatePath("/", "layout");
    return { status };
  } catch (err) {
    if (err instanceof CurationError) return { error: err.message };
    throw err;
  }
}
