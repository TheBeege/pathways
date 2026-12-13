import { NextResponse, type NextRequest } from "next/server";
import { genesForPicker } from "@/lib/data";

export async function GET(req: NextRequest) {
  return NextResponse.json({ results: await genesForPicker(req.nextUrl.searchParams.get("q") ?? "") });
}
