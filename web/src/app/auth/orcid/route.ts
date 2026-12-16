import crypto from "node:crypto";
import { NextResponse, type NextRequest } from "next/server";
import { orcidBase, orcidEnabled } from "@/lib/auth";

export async function GET(req: NextRequest) {
  if (!orcidEnabled) return NextResponse.redirect(new URL("/signin", req.url));
  const state = crypto.randomBytes(16).toString("base64url");
  const next = req.nextUrl.searchParams.get("next") ?? "/";
  const url = new URL(`${orcidBase}/oauth/authorize`);
  url.searchParams.set("client_id", process.env.ORCID_CLIENT_ID!);
  url.searchParams.set("response_type", "code");
  url.searchParams.set("scope", "/authenticate");
  url.searchParams.set("redirect_uri", new URL("/auth/orcid/callback", req.url).toString());
  url.searchParams.set("state", state);
  const res = NextResponse.redirect(url);
  const secure = process.env.NODE_ENV === "production";
  res.cookies.set("orcid_state", state, { httpOnly: true, sameSite: "lax", secure, maxAge: 600, path: "/" });
  res.cookies.set("orcid_next", next.startsWith("/") && !next.startsWith("//") && !next.includes("\\") ? next : "/", {
    httpOnly: true,
    sameSite: "lax",
    secure,
    maxAge: 600,
    path: "/",
  });
  return res;
}
