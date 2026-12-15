import { NextResponse } from "next/server";
import { isOrcid } from "@/lib/auth";
import { getUserProfile } from "@/lib/curation";
import { creditEvents } from "@/lib/credit";
import { CREDIT_ACTIVITIES } from "@/lib/domain";
import { siteUrl } from "@/lib/site";

/** PROV category for each activity, as APICURON asks for: new data, a change, or removal of wrong data. */
const PROV: Record<string, "generation" | "revision" | "invalidation"> = {
  enzyme_assigned: "generation",
  chemistry_mapped: "revision",
  dead_end_explained: "generation",
  citation_added: "revision",
  report_fixed: "revision",
  summary_written: "generation",
  flag_upheld: "invalidation",
  review_confirmed: "revision",
};

const ENTITY_PATH = { reaction: "reactions", molecule: "molecules", gene: "genes", pathway: "pathways" } as const;

/**
 * A contributor's credit record: one row per credited event (entity, activity, agent, timestamp),
 * the shape APICURON uses for biocuration credit. ?format=csv for a spreadsheet.
 */
export async function GET(req: Request, ctx: RouteContext<"/api/contributors/[id]/credit">) {
  const id = decodeURIComponent((await ctx.params).id);
  const profile = await getUserProfile(id);
  if (!profile) return NextResponse.json({ error: "not found" }, { status: 404 });
  const events = await creditEvents({ userId: id });
  const base = siteUrl();
  const rows = events.map((e) => ({
    timestamp: e.at,
    activity: e.activity,
    activity_label: CREDIT_ACTIVITIES[e.activity].label,
    category: PROV[e.activity],
    points: e.points,
    entity: `${base}/${ENTITY_PATH[e.entity_kind]}/${encodeURIComponent(e.entity_id)}`,
    entity_name: e.entity_name,
    submission: e.submission_id ? `${base}/review?id=${e.submission_id}` : null,
  }));
  const agent = { name: profile.name, orcid: isOrcid(profile.id) ? profile.id : null, page: `${base}/contributors/${encodeURIComponent(id)}` };

  if (new URL(req.url).searchParams.get("format") === "csv") {
    const cols = ["timestamp", "activity", "activity_label", "category", "points", "entity", "entity_name", "submission"] as const;
    const esc = (v: unknown) => {
      const s = v === null || v === undefined ? "" : String(v);
      return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
    };
    const lines = [["agent_orcid", "agent_name", ...cols].join(","), ...rows.map((r) => [agent.orcid ?? "", agent.name, ...cols.map((c) => r[c])].map(esc).join(","))];
    const file = `pathways-credit-${(agent.orcid ?? "demo").replace(/[^\w-]/g, "")}.csv`;
    return new NextResponse(lines.join("\n") + "\n", {
      headers: { "content-type": "text/csv; charset=utf-8", "content-disposition": `attachment; filename="${file}"` },
    });
  }
  return NextResponse.json({
    resource: "Pathways",
    agent,
    total_points: rows.reduce((s, r) => s + r.points, 0),
    events: rows,
  });
}
