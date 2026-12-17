import { NextResponse, type NextRequest } from "next/server";
import { METHODS, SCREENS, listBenchmarks, listPredictions } from "@/lib/predictions";

/**
 * Predictions: what Pathways' own methods guess might fill a gap. Filter by ?method=, ?type=
 * (gap type) and ?suggests= (citation, enzyme, reaction); page with ?page= and ?pageSize=.
 *
 * Nothing here is a claim or evidence. Every row says which method produced it, how sure that
 * method is (score, 0 to 1) and why, and the response repeats each method's measured accuracy so
 * a consumer can weigh it. Don't cite these; follow them to the reaction and judge for yourself.
 */
export async function GET(req: NextRequest) {
  const sp = req.nextUrl.searchParams;
  const pageSize = Math.min(200, Number(sp.get("pageSize")) || 50);
  const page = Math.max(1, Number(sp.get("page")) || 1);
  const [{ rows, total }, benchmarks] = await Promise.all([
    listPredictions({
      method: sp.get("method") ?? undefined,
      gapType: sp.get("type") ?? undefined,
      suggests: sp.get("suggests") ?? undefined,
      limit: pageSize,
      offset: (page - 1) * pageSize,
    }),
    listBenchmarks(),
  ]);
  return NextResponse.json({
    disclaimer:
      "Predictions are machine suggestions, not claims. Nobody has checked them, they close no gap, and they are not evidence.",
    rows,
    total,
    page,
    pageSize,
    methods: Object.values(METHODS).map((m) => ({
      id: m.id,
      title: m.title,
      how: m.how,
      limits: m.limits,
      tested: m.tested,
      suggests: m.suggests,
      gap_types: m.gapTypes,
      sources: m.sources,
      accuracy: benchmarks
        .filter((b) => b.method === m.id)
        .map((b) => ({ metric: b.metric, value: Number(b.value), sample: b.sample, detail: b.detail, run_at: b.run_at })),
    })),
    screens: Object.values(SCREENS).map((s) => ({
      id: s.id,
      title: s.title,
      how: s.how,
      limits: s.limits,
      tested: s.tested,
      applies_to: s.applies,
      sources: s.sources,
      accuracy: benchmarks
        .filter((b) => b.method === s.id)
        .map((b) => ({ metric: b.metric, value: Number(b.value), sample: b.sample, detail: b.detail, run_at: b.run_at })),
    })),
  });
}
