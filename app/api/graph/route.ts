import { NextResponse } from "next/server";
import { buildPrdGraph } from "@/lib/prdGraph";
import { validateSettings } from "@/lib/settings";

export const runtime = "nodejs";

export async function GET() {
  const validation = await validateSettings();
  if (!validation.ok) {
    return NextResponse.json({ ...validation, graph: null }, { status: 400 });
  }

  try {
    const graph = await buildPrdGraph(validation.settings);
    return NextResponse.json({ settings: validation.settings, ok: true, graph });
  } catch (error) {
    return NextResponse.json(
      {
        settings: validation.settings,
        ok: false,
        graph: null,
        message: error instanceof Error ? error.message : "Unable to scan PRDs."
      },
      { status: 500 }
    );
  }
}
