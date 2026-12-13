import { NextResponse } from "next/server";
import { getReaction } from "@/lib/data";

export async function GET(_: Request, ctx: RouteContext<"/api/reactions/[id]">) {
  const reaction = await getReaction((await ctx.params).id);
  return reaction ? NextResponse.json(reaction) : NextResponse.json({ error: "not found" }, { status: 404 });
}
