import { NextResponse } from "next/server";
import { MAX_OVERLAY_LINES, parseOverlay, resolveOverlay } from "@/lib/overlay";

/**
 * Map genes/metabolites to the network and rank pathways by enrichment.
 * Body: plain text (one id per line, optional value) or JSON {"items": [{"id": "HK2", "value": 1.5}]}.
 */
export async function POST(req: Request) {
  const type = req.headers.get("content-type") ?? "";
  let items;
  if (type.includes("application/json")) {
    const body = await req.json().catch(() => null);
    if (!body || !Array.isArray(body.items)) return NextResponse.json({ error: "Expected {items: [...]}" }, { status: 400 });
    items = (body.items as { id?: unknown; value?: unknown }[])
      .slice(0, MAX_OVERLAY_LINES)
      .filter((i) => typeof i?.id === "string" && i.id.trim())
      .map((i) => ({ id: String(i.id).trim(), value: typeof i.value === "number" && Number.isFinite(i.value) ? i.value : null }));
  } else {
    items = parseOverlay((await req.text()).slice(0, 400_000));
  }
  return NextResponse.json(await resolveOverlay(items));
}
