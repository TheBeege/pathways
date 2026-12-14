import { NextResponse, type NextRequest } from "next/server";
import { getPathway, getPathwayDeadEnds, getPathwayReactions } from "@/lib/data";
import { buildSbml } from "@/lib/export";
import { reactionTitle } from "@/lib/domain";

/** One pathway as JSON (default), ?format=tsv or ?format=sbml. */
export async function GET(req: NextRequest, ctx: RouteContext<"/api/pathways/[id]">) {
  const { id } = await ctx.params;
  const pathway = await getPathway(id);
  if (!pathway) return NextResponse.json({ error: "not found" }, { status: 404 });
  const format = req.nextUrl.searchParams.get("format");
  if (format === "sbml") {
    return new Response(await buildSbml(id), {
      headers: {
        "Content-Type": "application/sbml+xml; charset=utf-8",
        "Content-Disposition": `attachment; filename="pathways-${id}.sbml"`,
      },
    });
  }
  const [reactions, deadEnds] = await Promise.all([getPathwayReactions(id), getPathwayDeadEnds(id)]);
  if (format === "tsv") {
    const side = (r: (typeof reactions)[number], sign: number) =>
      r.participants
        .filter((p) => Math.sign(p.stoichiometry) === sign)
        .map((p) => `${Math.abs(p.stoichiometry) === 1 ? "" : `${Math.abs(p.stoichiometry)} `}${p.name}[${p.compartment_id}]`)
        .join(" + ");
    const lines = [
      ["id", "name", "equation", "reversible", "genes", "ec_codes", "rhea_id", "gaps", "citations"].join("\t"),
      ...reactions.map((r) =>
        [
          r.id,
          reactionTitle(r.name, r.id, r.participants),
          `${side(r, -1)} ${r.reversible ? "<=>" : "=>"} ${side(r, 1)}`,
          r.reversible,
          r.genes.map((g) => g.symbol).join(";"),
          r.ec_codes.join(";"),
          r.rhea_id ?? "",
          r.gaps.join(";"),
          r.evidence,
        ].join("\t"),
      ),
    ];
    return new Response(lines.join("\n") + "\n", {
      headers: {
        "Content-Type": "text/tab-separated-values; charset=utf-8",
        "Content-Disposition": `attachment; filename="pathways-${id}.tsv"`,
      },
    });
  }
  return NextResponse.json({ ...pathway, reactions, deadEndMetabolites: deadEnds });
}
