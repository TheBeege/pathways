import { NextResponse, type NextRequest } from "next/server";
import { findRoutesBetween, resolveMolecule } from "@/lib/routes";

/** Routes between two molecules, as on /route. `from` and `to` take a molecule id or name. */
export async function GET(req: NextRequest) {
  const sp = req.nextUrl.searchParams;
  const fromQ = sp.get("from")?.trim();
  const toQ = sp.get("to")?.trim();
  if (!fromQ || !toQ) return NextResponse.json({ error: "Give both from and to (molecule id or name)." }, { status: 400 });
  const [from, to] = await Promise.all([resolveMolecule(fromQ), resolveMolecule(toQ)]);
  if (!from || !to) return NextResponse.json({ error: `No molecule matches "${!from ? fromQ : toQ}".` }, { status: 404 });
  const k = Math.min(5, Math.max(1, Number(sp.get("limit")) || 3));
  return NextResponse.json(await findRoutesBetween(from.id, to.id, k));
}
