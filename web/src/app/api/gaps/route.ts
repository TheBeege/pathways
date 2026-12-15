import { NextResponse, type NextRequest } from "next/server";
import { listGaps } from "@/lib/data";
import { parseGapQuery, statusOf } from "@/lib/gap-filters";

/**
 * Gaps with the same filters as the gaps page (type, status, ease, cands, mol, does, where,
 * disease, papers, pathway, q). Unlike the page, every status except dismissed is returned
 * unless ?status= is given.
 */
export async function GET(req: NextRequest) {
  const sp = req.nextUrl.searchParams;
  const query = parseGapQuery((k) => {
    const v = sp.getAll(k);
    return v.length > 1 ? v : (v[0] ?? undefined);
  });
  if (!sp.get("status")) query.selected.status = ["open", "review", "not_human", "fixed"];
  const { rows, total, page, pageSize, options } = await listGaps(query, {
    page: Number(sp.get("page")) || 1,
    pageSize: Math.min(200, Number(sp.get("pageSize")) || 50),
  });
  return NextResponse.json({
    rows: rows.map((g) => ({ ...g, status: statusOf(g) })),
    total,
    page,
    pageSize,
    filters: options.map((f) => ({ param: f.param, label: f.label, values: f.values })),
  });
}
