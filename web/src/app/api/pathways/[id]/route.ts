import { NextResponse } from "next/server";
import { getPathway, getPathwayDeadEnds, getPathwayReactions } from "@/lib/data";

export async function GET(_: Request, ctx: RouteContext<"/api/pathways/[id]">) {
  const { id } = await ctx.params;
  const pathway = await getPathway(id);
  if (!pathway) return NextResponse.json({ error: "not found" }, { status: 404 });
  const [reactions, deadEnds] = await Promise.all([getPathwayReactions(id), getPathwayDeadEnds(id)]);
  return NextResponse.json({ ...pathway, reactions, deadEndMetabolites: deadEnds });
}
