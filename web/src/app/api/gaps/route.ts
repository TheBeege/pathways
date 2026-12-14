import { NextResponse, type NextRequest } from "next/server";
import { listGaps } from "@/lib/data";
import { isGapType } from "@/lib/domain";

export async function GET(req: NextRequest) {
  const sp = req.nextUrl.searchParams;
  const type = sp.get("type");
  const result = await listGaps({
    type: isGapType(type) ? type : undefined,
    pathway: sp.get("pathway") ?? undefined,
    good: sp.get("good") === "1",
    page: Number(sp.get("page")) || 1,
    pageSize: Math.min(200, Number(sp.get("pageSize")) || 50),
  });
  return NextResponse.json(result);
}
