import { NextResponse } from "next/server";
import { buildExport, isExportName } from "@/lib/export";

export async function GET(_: Request, ctx: RouteContext<"/api/export/[file]">) {
  const { file } = await ctx.params;
  if (!isExportName(file)) return NextResponse.json({ error: "Unknown export" }, { status: 404 });
  const { body, type } = await buildExport(file);
  return new Response(body, {
    headers: {
      "Content-Type": `${type}; charset=utf-8`,
      "Content-Disposition": `attachment; filename="pathways-${file}"`,
      // Data changes when contributions are accepted; an hour of CDN caching keeps exports cheap.
      "Cache-Control": "public, max-age=0, s-maxage=3600, stale-while-revalidate=86400",
    },
  });
}
