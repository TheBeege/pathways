import { NextResponse } from "next/server";
import { getGene } from "@/lib/data";

export async function GET(_: Request, ctx: RouteContext<"/api/genes/[id]">) {
  const gene = await getGene((await ctx.params).id);
  return gene ? NextResponse.json(gene) : NextResponse.json({ error: "not found" }, { status: 404 });
}
