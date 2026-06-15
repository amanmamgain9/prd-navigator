import { NextResponse } from "next/server";
import { getSettings, saveSettings, validateSettings } from "@/lib/settings";

export const runtime = "nodejs";

export async function GET() {
  const validation = await validateSettings();
  return NextResponse.json(validation);
}

export async function POST(request: Request) {
  try {
    const body = (await request.json()) as {
      repoRoot?: string;
      prdDir?: string;
    };
    const settings = await saveSettings({
      repoRoot: body.repoRoot ?? "",
      prdDir: body.prdDir ?? ""
    });
    return NextResponse.json({ settings, ok: true });
  } catch (error) {
    const settings = await getSettings();
    return NextResponse.json(
      {
        settings,
        ok: false,
        message: error instanceof Error ? error.message : "Unable to save settings."
      },
      { status: 400 }
    );
  }
}
