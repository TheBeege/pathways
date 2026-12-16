import { getUser } from "@/lib/auth";
import { canReadFeedback, feedbackCsv, listFeedback } from "@/lib/beta-store";

export const dynamic = "force-dynamic";

export async function GET() {
  if (!(await canReadFeedback(await getUser()))) return new Response("Not found", { status: 404 });
  const rows = (await listFeedback()) ?? [];
  const date = new Date().toISOString().slice(0, 10);
  return new Response(feedbackCsv(rows), {
    headers: {
      "content-type": "text/csv; charset=utf-8",
      "content-disposition": `attachment; filename="pathways-beta-feedback-${date}.csv"`,
      "cache-control": "no-store",
    },
  });
}
