import { NextResponse } from "next/server";
import { readPrdDoc } from "@/lib/prdGraph";
import { normalizeRelativePath } from "@/lib/path-utils";
import { validateSettings } from "@/lib/settings";

export const runtime = "nodejs";

export async function GET(request: Request) {
  const validation = await validateSettings();
  if (!validation.ok) {
    return NextResponse.json(validation, { status: 400 });
  }

  try {
    const url = new URL(request.url);
    const docPath = normalizeRelativePath(url.searchParams.get("path") ?? "");
    const doc = await readPrdDoc(validation.settings, docPath);
    return NextResponse.json({ ok: true, settings: validation.settings, doc });
  } catch (error) {
    return NextResponse.json(
      {
        ok: false,
        settings: validation.settings,
        message: error instanceof Error ? error.message : "Unable to read PRD."
      },
      { status: 400 }
    );
  }
}
