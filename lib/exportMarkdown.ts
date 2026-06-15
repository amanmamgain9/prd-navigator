import fs from "node:fs/promises";
import { buildPrdGraph } from "./prdGraph";
import type { ExplorerSettings } from "./settings";
import { assertInside, resolveInside } from "./path-utils";

export async function buildCombinedMarkdownExport(settings: ExplorerSettings): Promise<{
  filename: string;
  markdown: string;
  documentCount: number;
}> {
  const graph = await buildPrdGraph(settings);
  const generatedAt = new Date();
  const indexLines = graph.nodes.map((node) => `- \`${node.path}\` - ${oneLine(node.title)}`);
  const sections = await Promise.all(
    graph.nodes.map(async (node) => {
      const absolutePath = resolveInside(settings.repoRoot, node.path);
      assertInside(settings.prdRoot, absolutePath);
      const source = (await fs.readFile(absolutePath, "utf8")).replace(/\r\n/g, "\n").trimEnd();

      return [
        `## Document: ${oneLine(node.title)}`,
        "",
        `Source: \`${node.path}\``,
        "",
        source ? shiftMarkdownHeadings(source, 2) : "_Empty document._"
      ].join("\n");
    })
  );

  const markdown = [
    "# PRD Markdown Export",
    "",
    `Generated: ${generatedAt.toISOString()}`,
    `Repo root: \`${settings.repoRoot}\``,
    `PRD dir: \`${settings.prdDir}\``,
    `Documents: ${graph.nodes.length}`,
    "",
    "## Document Index",
    "",
    indexLines.length ? indexLines.join("\n") : "_No Markdown documents found._",
    "",
    ...sections
  ].join("\n\n");

  return {
    filename: `prd-export-${safeFilenamePart(settings.prdDir)}-${timestampForFilename(generatedAt)}.md`,
    markdown: `${markdown}\n`,
    documentCount: graph.nodes.length
  };
}

function shiftMarkdownHeadings(markdown: string, levels: number): string {
  const lines = markdown.split("\n");
  let inFence = false;
  let fenceMarker = "";

  return lines
    .map((line) => {
      const fenceMatch = /^(\s*)(```|~~~)/.exec(line);
      if (fenceMatch) {
        const marker = fenceMatch[2];
        if (!inFence) {
          inFence = true;
          fenceMarker = marker;
        } else if (marker === fenceMarker) {
          inFence = false;
          fenceMarker = "";
        }
        return line;
      }

      if (inFence) {
        return line;
      }

      return line.replace(/^(#{1,6})(\s+)/, (match, hashes: string, space: string) => {
        const nextLevel = Math.min(6, hashes.length + levels);
        return `${"#".repeat(nextLevel)}${space}`;
      });
    })
    .join("\n");
}

function oneLine(input: string): string {
  return input.replace(/\s+/g, " ").trim() || "Untitled";
}

function safeFilenamePart(input: string): string {
  return (
    input
      .replace(/\\/g, "/")
      .split("/")
      .filter(Boolean)
      .join("-")
      .toLowerCase()
      .replace(/[^a-z0-9-]+/g, "-")
      .replace(/-+/g, "-")
      .replace(/^-|-$/g, "") || "prds"
  );
}

function timestampForFilename(date: Date): string {
  return date.toISOString().replace(/\.\d{3}Z$/, "Z").replace(/[:]/g, "");
}
