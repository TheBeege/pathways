import { NextResponse } from "next/server";
import { buildExport, dataVersion, isExportName } from "@/lib/export";
import { siteUrl } from "@/lib/site";

export async function GET(_: Request, ctx: RouteContext<"/api/export/[file]">) {
  const { file } = await ctx.params;
  if (!isExportName(file)) return NextResponse.json({ error: "Unknown export" }, { status: 404 });
  const [{ body, type }, version] = await Promise.all([buildExport(file, siteUrl()), dataVersion()]);
  const date = version.generatedAt.slice(0, 10);
  return new Response(body, {
    headers: {
      "Content-Type": `${type}; charset=utf-8`,
      // The date in the name keeps downloads from different days apart; release.json says exactly what's inside.
      "Content-Disposition": `attachment; filename="pathways-${date}-${file}"`,
      "X-Pathways-Data-Version": version.label,
      // Data changes when contributions are accepted; an hour of CDN caching keeps exports cheap.
      "Cache-Control": "public, max-age=0, s-maxage=3600, stale-while-revalidate=86400",
    },
  });
}
