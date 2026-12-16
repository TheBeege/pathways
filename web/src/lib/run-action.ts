import { revalidatePath } from "next/cache";
import type { ActionState } from "@/app/actions";
import { CurationError } from "./curation";

/**
 * Shared body of the server actions: run `fn`, turn a CurationError into a message for the form,
 * and refresh cached pages under `path` on success. Lives outside the "use server" files so it
 * isn't itself exposed as an action.
 */
export async function runAction(fn: () => Promise<unknown>, path = "/"): Promise<ActionState> {
  try {
    await fn();
  } catch (err) {
    if (err instanceof CurationError) return { error: err.message };
    throw err;
  }
  revalidatePath(path, "layout");
  return { ok: true, at: Date.now() };
}
