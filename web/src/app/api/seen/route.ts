import { NextResponse, type NextRequest } from "next/server";
import { EVIDENCE, RHEA_STATUS, SEEN_SOURCES, listHumanMolecules, listMissingReactions } from "@/lib/seen";

/**
 * Seen in humans: molecules reported in people that the model lacks (?list=molecules, the
 * default), or Rhea reactions human enzymes run that the model lacks (?list=reactions).
 *
 * Molecules: filter by ?status= (human_enzyme, class_reaction, other_enzyme, no_enzyme, none),
 * ?evidence= (detected, reported), ?family= (ChEBI id), ?q=, ?exogenous=1 (include drugs and
 * pollutants), ?inModel=1 (include molecules the model has). Reactions: ?kind= (small_molecule,
 * transport, macromolecule), ?ready=1 (every participant already in the model), ?experimental=1.
 * Page with ?page= and ?pageSize= (max 200). Built from ChEBI, Rhea and UniProt (CC BY 4.0).
 */
export async function GET(req: NextRequest) {
  const sp = req.nextUrl.searchParams;
  const pageSize = Math.min(200, Number(sp.get("pageSize")) || 50);
  const page = Math.max(1, Number(sp.get("page")) || 1);
  const opts = { limit: pageSize, offset: (page - 1) * pageSize };
  const q = sp.get("q") ?? undefined;
  if (sp.get("list") === "reactions") {
    const { rows, total } = await listMissingReactions({
      kind: sp.get("kind") ?? undefined,
      ready: sp.get("ready") === "1",
      experimental: sp.get("experimental") === "1",
      q,
      ...opts,
    });
    return NextResponse.json({ list: "reactions", rows, total, page, pageSize, sources: SEEN_SOURCES });
  }
  const { rows, total } = await listHumanMolecules({
    status: sp.get("status") ?? undefined,
    evidence: sp.get("evidence") ?? undefined,
    family: sp.get("family") ?? undefined,
    q,
    exogenous: sp.get("exogenous") === "1",
    inModel: sp.get("inModel") === "1",
    ...opts,
  });
  return NextResponse.json({
    list: "molecules",
    rows,
    total,
    page,
    pageSize,
    statuses: RHEA_STATUS,
    evidence: EVIDENCE,
    sources: SEEN_SOURCES,
  });
}
