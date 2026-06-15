import { NextResponse } from "next/server";
import { buildCombinedMarkdownExport } from "@/lib/exportMarkdown";
import { validateSettings } from "@/lib/settings";

export const runtime = "nodejs";

export async function GET() {
  const validation = await validateSettings();
  if (!validation.ok) {
    return NextResponse.json(validation, { status: 400 });
  }

  try {
    const result = await buildCombinedMarkdownExport(validation.settings);
    return new NextResponse(result.markdown, {
      headers: {
        "Content-Type": "text/markdown; charset=utf-8",
        "Content-Disposition": `attachment; filename="${result.filename}"`,
        "X-Document-Count": String(result.documentCount)
      }
    });
  } catch (error) {
    return NextResponse.json(
      {
        settings: validation.settings,
        ok: false,
        message: error instanceof Error ? error.message : "Unable to export Markdown."
      },
      { status: 500 }
    );
  }
}
