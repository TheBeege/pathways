import { NextResponse, type NextRequest } from "next/server";
import { getPathway } from "@/lib/data";
import { listTissues, pathwayTissueLevels } from "@/lib/tissue";

/**
 * How strongly each reaction's enzymes are made in a tissue (Human Protein Atlas RNA, nTPM), for
 * the pathway map's tissue view. ?tissue=liver, optionally &vs=skeletal%20muscle to compare.
 * Without ?tissue, lists the tissues.
 */
export async function GET(req: NextRequest, ctx: RouteContext<"/api/pathways/[id]/tissue">) {
  const { id } = await ctx.params;
  const pathway = await getPathway(id);
  if (!pathway) return NextResponse.json({ error: "not found" }, { status: 404 });
  const known = await listTissues();
  const sp = req.nextUrl.searchParams;
  const asked = [sp.get("tissue"), sp.get("vs")].filter((t): t is string => !!t);
  if (!asked.length) return NextResponse.json({ tissues: known });
  const unknown = asked.find((t) => !known.includes(t));
  if (unknown) return NextResponse.json({ error: `unknown tissue: ${unknown}`, tissues: known }, { status: 400 });
  const levels = await pathwayTissueLevels(id, [...new Set(asked)]);
  return NextResponse.json(
    { source: "Human Protein Atlas, RNA consensus tissue expression (nTPM), CC BY 4.0", threshold: 1, levels },
    { headers: { "Cache-Control": "public, max-age=300, s-maxage=3600" } },
  );
}
