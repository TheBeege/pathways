import { NextResponse, type NextRequest } from "next/server";
import { orcidBase, orcidEnabled, signIn } from "@/lib/auth";

export async function GET(req: NextRequest) {
  const fail = (reason: string) => NextResponse.redirect(new URL(`/signin?error=${encodeURIComponent(reason)}`, req.url));
  if (!orcidEnabled) return fail("ORCID sign-in isn't configured.");

  const code = req.nextUrl.searchParams.get("code");
  const state = req.nextUrl.searchParams.get("state");
  if (!code || !state || state !== req.cookies.get("orcid_state")?.value) return fail("Sign-in expired. Please try again.");

  // ORCID can be down or slow; send people back to the sign-in page instead of an error page.
  let token: { orcid?: string; name?: string };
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
      signal: AbortSignal.timeout(15_000),
    });
    if (!tokenRes.ok) return fail("ORCID didn't accept the sign-in.");
    // ORCID's token response includes the iD and the name the researcher made public.
    token = (await tokenRes.json()) as { orcid?: string; name?: string };
  } catch {
    return fail("ORCID isn't responding right now. Please try again in a few minutes.");
  }
  if (!token.orcid) return fail("ORCID didn't return an iD.");

  await signIn({ id: token.orcid, name: token.name?.trim() || token.orcid });
  const next = req.cookies.get("orcid_next")?.value ?? "/";
  const res = NextResponse.redirect(new URL(next, req.url));
  res.cookies.delete("orcid_state");
  res.cookies.delete("orcid_next");
  return res;
}
