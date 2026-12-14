import { NextResponse } from "next/server";
import { getMolecule } from "@/lib/data";

export async function GET(_: Request, ctx: RouteContext<"/api/molecules/[id]">) {
  const molecule = await getMolecule((await ctx.params).id);
  return molecule ? NextResponse.json(molecule) : NextResponse.json({ error: "not found" }, { status: 404 });
}
