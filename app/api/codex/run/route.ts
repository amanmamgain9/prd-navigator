import { NextResponse } from "next/server";
import { prepareCodexRequest, type CodexRequestInput } from "@/lib/codexPrompt";
import { buildPrdGraph } from "@/lib/prdGraph";
import { startCodexJob } from "@/lib/codexJobs";
import { validateSettings } from "@/lib/settings";

export const runtime = "nodejs";

export async function POST(request: Request) {
  const validation = await validateSettings();
  if (!validation.ok) {
    return NextResponse.json(validation, { status: 400 });
  }

  try {
    const body = (await request.json()) as CodexRequestInput;
    const graph = await buildPrdGraph(validation.settings);
    const prepared = prepareCodexRequest({
      body,
      graph,
      repoRoot: validation.settings.repoRoot,
      prdDir: validation.settings.prdDir
    });
    const job = startCodexJob({
      action: prepared.action,
      cwd: validation.settings.repoRoot,
      prompt: prepared.prompt,
      sandbox: prepared.sandbox
    });

    return NextResponse.json({
      ok: true,
      job,
      allowedPaths: prepared.allowedPaths,
      sandbox: prepared.sandbox
    });
  } catch (error) {
    return NextResponse.json(
      {
        ok: false,
        message: error instanceof Error ? error.message : "Unable to launch Codex."
      },
      { status: 400 }
    );
  }
}
