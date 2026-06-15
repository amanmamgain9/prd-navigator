import fs from "node:fs/promises";
import { NextResponse } from "next/server";
import { assertInside, normalizeRelativePath, resolveInside } from "@/lib/path-utils";
import { validateSettings } from "@/lib/settings";

export const runtime = "nodejs";

export async function GET(
  _request: Request,
  context: { params: Promise<{ path: string[] }> }
) {
  const validation = await validateSettings();
  if (!validation.ok) {
    return NextResponse.json(validation, { status: 400 });
  }

  try {
    const { path: pathParts } = await context.params;
    const assetPath = normalizeRelativePath(pathParts.join("/"));
    const absolutePath = resolveInside(validation.settings.repoRoot, assetPath);
    assertInside(validation.settings.repoRoot, absolutePath);

    const stat = await fs.stat(absolutePath);
    if (!stat.isFile()) {
      return NextResponse.json({ ok: false, message: "Asset is not a file." }, { status: 404 });
    }

    const body = await fs.readFile(absolutePath);
    return new NextResponse(body, {
      headers: {
        "Content-Type": contentTypeFor(assetPath),
        "Cache-Control": "no-store",
        "X-Content-Type-Options": "nosniff"
      }
    });
  } catch (error) {
    return NextResponse.json(
      {
        ok: false,
        message: error instanceof Error ? error.message : "Unable to read asset."
      },
      { status: 404 }
    );
  }
}

function contentTypeFor(filePath: string): string {
  const extension = filePath.split(".").pop()?.toLowerCase();
  switch (extension) {
    case "html":
    case "htm":
      return "text/html; charset=utf-8";
    case "css":
      return "text/css; charset=utf-8";
    case "js":
    case "mjs":
      return "text/javascript; charset=utf-8";
    case "json":
      return "application/json; charset=utf-8";
    case "svg":
      return "image/svg+xml";
    case "png":
      return "image/png";
    case "jpg":
    case "jpeg":
      return "image/jpeg";
    case "gif":
      return "image/gif";
    case "webp":
      return "image/webp";
    case "ico":
      return "image/x-icon";
    case "pdf":
      return "application/pdf";
    default:
      return "application/octet-stream";
  }
}
