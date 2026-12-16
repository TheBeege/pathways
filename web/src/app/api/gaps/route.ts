import { NextResponse, type NextRequest } from "next/server";
import { listGaps } from "@/lib/data";
import { parseGapQuery, statusOf } from "@/lib/gap-filters";

/**
 * Gaps with the same filters as the gaps page (type, status, ease, cands, mol, does, where,
 * disease, papers, pathway, tissue, q). Unlike the page, every status except dismissed is returned
 * unless ?status= is given. Near-identical gaps come as one row with a `family` (members listed);
 * ?similar=each lists them one by one, ?family=<key> lists one family.
 */
export async function GET(req: NextRequest) {
  const sp = req.nextUrl.searchParams;
  const query = parseGapQuery((k) => {
    const v = sp.getAll(k);
    return v.length > 1 ? v : (v[0] ?? undefined);
  });
  if (!sp.get("status")) query.selected.status = ["open", "review", "not_human", "fixed"];
  const { rows, total, gaps, page, pageSize, options } = await listGaps(query, {
    page: Number(sp.get("page")) || 1,
    pageSize: Math.min(200, Number(sp.get("pageSize")) || 50),
  });
  return NextResponse.json({
        rows: rows.map((g) => {
      // eslint-disable-next-line @typescript-eslint/no-unused-vars
      const { near_reactions, gene_ids, ...rest } = g;
      return { ...rest, status: statusOf(g) };
    }),
    total,
    gaps,
    page,
    pageSize,
    filters: options.map((f) => ({ param: f.param, label: f.label, values: f.values })),
  });
}
