import { NextResponse } from "next/server";
import { listPathways } from "@/lib/data";

export async function GET() {
  return NextResponse.json({ results: await listPathways() });
}
