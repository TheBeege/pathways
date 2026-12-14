import { NextResponse, type NextRequest } from "next/server";
import { search } from "@/lib/data";

export async function GET(req: NextRequest) {
  const q = req.nextUrl.searchParams.get("q") ?? "";
  const limit = Math.min(25, Math.max(1, Number(req.nextUrl.searchParams.get("limit")) || 6));
  return NextResponse.json({ query: q, results: await search(q, limit) });
}
