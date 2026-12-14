import { NextResponse } from "next/server";
import { MAX_PORTFOLIO_CHARS, comparePortfolio, landscapeReady } from "@/lib/landscape";

/** Body: plain text with gene symbols, Ensembl or UniProt ids, PMIDs, DOIs or abstracts. Nothing is stored. */
export async function POST(req: Request) {
  if (!(await landscapeReady())) return NextResponse.json({ error: "Landscape data is not set up yet." }, { status: 503 });
  const text = (await req.text()).slice(0, MAX_PORTFOLIO_CHARS);
  if (!text.trim()) return NextResponse.json({ error: "Paste some genes, papers or abstracts." }, { status: 400 });
  return NextResponse.json(await comparePortfolio(text));
}
