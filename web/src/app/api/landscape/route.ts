import { NextResponse } from "next/server";
import { CAVEATS, getLandscape, landscapeReady } from "@/lib/landscape";

/**
 * How well each pathway (or area) of human metabolism is understood.
 * ?format=csv for a spreadsheet; ?area=<id> to limit to one area; ?by=area for area totals.
 */
export async function GET(req: Request) {
  if (!(await landscapeReady())) return NextResponse.json({ error: "Landscape data is not set up yet." }, { status: 503 });
  const url = new URL(req.url);
  const l = await getLandscape();
  const areaId = url.searchParams.get("area");
  const byArea = url.searchParams.get("by") === "area";
  const rows = (
    byArea
      ? l.areas.map((a) => ({ id: a.id, name: a.name, area: a.name, counts: a, signals: a.signals }))
      : l.pathways.map((p) => ({ id: p.id, name: p.name, area: p.area.name, counts: p, signals: p.signals, areaId: p.area.id }))
  ).filter((r) => !areaId || ("areaId" in r ? r.areaId === areaId : r.id === areaId));

  if (url.searchParams.get("format") === "csv") {
    const head = [
      byArea ? "area_id" : "pathway_id",
      "name",
      "area",
      "steps",
      "documented",
      "enzyme_no_paper",
      "no_known_enzyme",
      "share_no_known_enzyme",
      "genes",
      "disease_linked_genes",
      "median_papers_per_gene",
      "linked_pathways",
    ];
    const esc = (v: unknown) => {
      const s = v === null || v === undefined ? "" : String(v);
      return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
    };
    const lines = [
      `# Pathways landscape. Data: Human-GEM ${l.version ?? "unknown"}${l.importedAt ? `, imported ${l.importedAt}` : ""}. Generated ${new Date().toISOString().slice(0, 10)}.`,
      ...CAVEATS.map((c) => `# ${c}`),
      head.join(","),
      ...rows.map((r) =>
        [
          r.id,
          r.name,
          r.area,
          r.counts.reactions,
          r.counts.documented,
          r.counts.no_paper,
          r.counts.no_enzyme,
          r.counts.reactions ? (r.counts.no_enzyme / r.counts.reactions).toFixed(3) : "",
          r.signals.genes,
          r.signals.diseaseGenes,
          r.signals.medianPapers,
          r.signals.linkedPathways,
        ]
          .map(esc)
          .join(","),
      ),
    ];
    return new NextResponse(lines.join("\n") + "\n", {
      headers: {
        "content-type": "text/csv; charset=utf-8",
        "content-disposition": `attachment; filename="pathways-landscape${areaId ? `-${areaId}` : ""}.csv"`,
      },
    });
  }
  return NextResponse.json({
    data_version: l.version,
    imported_at: l.importedAt,
    caveats: CAVEATS,
    totals: l.totals,
    loaded: l.loaded,
    rows: rows.map(({ id, name, area, counts, signals }) => ({
      id,
      name,
      area,
      steps: counts.reactions,
      documented: counts.documented,
      enzyme_no_paper: counts.no_paper,
      no_known_enzyme: counts.no_enzyme,
      signals,
    })),
  });
}
