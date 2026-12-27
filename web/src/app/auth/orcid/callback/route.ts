import { NextResponse, type NextRequest } from "next/server";
import { orcidBase, orcidEnabled, signIn } from "@/lib/auth";
import { ReadOnlyError } from "@/lib/db";

const ORCID_TIMEOUT_MS = 10_000;

export async function GET(req: NextRequest) {
  const fail = (reason: string) => {
    const res = NextResponse.redirect(new URL(`/signin?error=${encodeURIComponent(reason)}`, req.url));
    res.cookies.delete("orcid_state");
    return res;
  };
  if (!orcidEnabled) return fail("ORCID sign-in isn't configured.");

  // The researcher pressed "Deny" on ORCID, or ORCID reported a problem.
  if (req.nextUrl.searchParams.get("error")) return fail("Sign-in with ORCID was cancelled. You can try again any time.");

  const code = req.nextUrl.searchParams.get("code");
  const state = req.nextUrl.searchParams.get("state");
  if (!code || !state || state !== req.cookies.get("orcid_state")?.value) return fail("Sign-in expired. Please try again.");

  let token: { orcid?: unknown; name?: unknown };
  try {
    const tokenRes = await fetch(`${orcidBase}/oauth/token`, {
      method: "POST",
      headers: { Accept: "application/json", "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        client_id: process.env.ORCID_CLIENT_ID!,
        client_secret: process.env.ORCID_CLIENT_SECRET!,
        grant_type: "authorization_code",
        code,
        redirect_uri: new URL("/auth/orcid/callback", req.url).toString(),
      }),
      signal: AbortSignal.timeout(ORCID_TIMEOUT_MS),
      cache: "no-store",
    });
    if (!tokenRes.ok) {
      return fail(
        tokenRes.status >= 500
          ? "ORCID isn't responding right now. Please try again in a few minutes."
          : "ORCID didn't accept the sign-in. Please try again.",
      );
    }
    // ORCID's token response includes the iD and the name the researcher made public.
    token = (await tokenRes.json()) as typeof token;
  } catch (err) {
    console.error("ORCID token exchange failed", err);
    return fail("We couldn't reach ORCID. Please try again in a few minutes.");
  }
  const orcid = typeof token.orcid === "string" ? token.orcid : "";
  if (!/^\d{4}-\d{4}-\d{4}-\d{3}[\dX]$/.test(orcid)) return fail("ORCID didn't return an iD. Please try again.");
  const name = typeof token.name === "string" && token.name.trim() ? token.name.trim().slice(0, 120) : orcid;

  try {
    await signIn({ id: orcid, name });
  } catch (err) {
    if (err instanceof ReadOnlyError) return fail("Signing in is paused while our database is unavailable. Please try again later.");
    console.error("Sign-in failed after ORCID", err);
    return fail("Something went wrong on our side while signing you in. Please try again in a few minutes.");
  }
  const next = req.cookies.get("orcid_next")?.value ?? "/";
  const safe = next.startsWith("/") && !next.startsWith("//") && !next.includes("\\") ? next : "/";
  const res = NextResponse.redirect(new URL(safe, req.url));
  res.cookies.delete("orcid_state");
  res.cookies.delete("orcid_next");
  return res;
}
