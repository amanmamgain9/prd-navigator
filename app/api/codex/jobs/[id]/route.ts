import { NextResponse } from "next/server";
import { getCodexJob } from "@/lib/codexJobs";

export const runtime = "nodejs";

export async function GET(
  _request: Request,
  context: { params: Promise<{ id: string }> }
) {
  const { id } = await context.params;
  const job = getCodexJob(id);
  if (!job) {
    return NextResponse.json({ ok: false, message: "Unknown job." }, { status: 404 });
  }
  return NextResponse.json({ ok: true, job });
}
