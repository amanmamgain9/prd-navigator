import fs from "node:fs/promises";
import path from "node:path";
import type { ExplorerSettings } from "./settings";
import { assertInside, relativeToRoot, resolveInside, toPosixPath } from "./path-utils";
import {
  extractHeadings,
  extractLinks,
  resolveLink,
  type Heading,
  type ResolvedLink
} from "./markdown";

export type PrdNode = {
  path: string;
  title: string;
  headings: Heading[];
  links: ResolvedLink[];
  backlinks: Array<{ path: string; label: string; line: number }>;
  size: number;
  updatedAt: string;
  excerpt: string;
};

export type PrdGraph = {
  nodes: PrdNode[];
  nodeMap: Record<string, PrdNode>;
  brokenLinks: Array<{
    from: string;
    label: string;
    href: string;
    line: number;
    reason: string;
  }>;
  scannedAt: string;
};

const ignoredDirectories = new Set([
  ".git",
  ".next",
  ".prd-explorer",
  "node_modules",
  "dist",
  "out",
  "coverage"
]);

export async function buildPrdGraph(settings: ExplorerSettings): Promise<PrdGraph> {
  assertInside(settings.repoRoot, settings.prdRoot);
  const files = await scanMarkdownFiles(settings.repoRoot, settings.prdRoot);
  const knownDocs = new Set(files.map((file) => file.relativePath));

  const nodesWithoutBacklinks = await Promise.all(
    files.map(async (file) => {
      const markdown = await fs.readFile(file.absolutePath, "utf8");
      const stat = await fs.stat(file.absolutePath);
      const headings = extractHeadings(markdown);
      const title =
        headings.find((heading) => heading.level === 1)?.text ??
        headings[0]?.text ??
        titleFromPath(file.relativePath);
      const links = extractLinks(markdown).map((link) => ({
        ...link,
        target: resolveLink(file.relativePath, link.href, knownDocs)
      }));

      return {
        path: file.relativePath,
        title,
        headings,
        links,
        backlinks: [],
        size: stat.size,
        updatedAt: new Date(stat.mtimeMs).toISOString(),
        excerpt: firstParagraph(markdown)
      } satisfies PrdNode;
    })
  );

  const nodeMap: Record<string, PrdNode> = {};
  for (const node of nodesWithoutBacklinks.sort((a, b) => a.path.localeCompare(b.path))) {
    nodeMap[node.path] = node;
  }

  const brokenLinks: PrdGraph["brokenLinks"] = [];
  for (const node of Object.values(nodeMap)) {
    for (const link of node.links) {
      if (link.target.kind === "doc") {
        nodeMap[link.target.path]?.backlinks.push({
          path: node.path,
          label: link.label,
          line: link.line
        });
      }
      if (link.target.kind === "broken") {
        brokenLinks.push({
          from: node.path,
          label: link.label,
          href: link.href,
          line: link.line,
          reason: link.target.reason
        });
      }
    }
  }

  return {
    nodes: Object.values(nodeMap),
    nodeMap,
    brokenLinks,
    scannedAt: new Date().toISOString()
  };
}

export async function readPrdDoc(
  settings: ExplorerSettings,
  docPath: string
): Promise<{
  path: string;
  markdown: string;
  node: PrdNode | null;
}> {
  const absolutePath = resolveInside(settings.repoRoot, docPath);
  assertInside(settings.prdRoot, absolutePath);
  const markdown = await fs.readFile(absolutePath, "utf8");
  const graph = await buildPrdGraph(settings);
  return {
    path: toPosixPath(path.relative(settings.repoRoot, absolutePath)),
    markdown,
    node: graph.nodeMap[toPosixPath(path.relative(settings.repoRoot, absolutePath))] ?? null
  };
}

export function reachableFrom(graph: PrdGraph, rootPath: string): Set<string> {
  const seen = new Set<string>();
  const queue = [rootPath];
  while (queue.length > 0) {
    const current = queue.shift()!;
    if (seen.has(current)) {
      continue;
    }
    seen.add(current);
    const node = graph.nodeMap[current];
    if (!node) {
      continue;
    }
    for (const link of node.links) {
      if (link.target.kind === "doc" && !seen.has(link.target.path)) {
        queue.push(link.target.path);
      }
    }
  }
  return seen;
}

export function directLinkedDocs(graph: PrdGraph, docPath: string): string[] {
  const node = graph.nodeMap[docPath];
  if (!node) {
    return [];
  }
  return Array.from(
    new Set(
      node.links
        .filter((link) => link.target.kind === "doc" && link.target.path !== docPath)
        .map((link) => (link.target.kind === "doc" ? link.target.path : ""))
        .filter(Boolean)
    )
  );
}

async function scanMarkdownFiles(
  repoRoot: string,
  currentRoot: string
): Promise<Array<{ absolutePath: string; relativePath: string }>> {
  const entries = await fs.readdir(currentRoot, { withFileTypes: true });
  const result: Array<{ absolutePath: string; relativePath: string }> = [];

  for (const entry of entries) {
    if (ignoredDirectories.has(entry.name)) {
      continue;
    }

    const absolutePath = path.join(currentRoot, entry.name);
    if (entry.isDirectory()) {
      result.push(...(await scanMarkdownFiles(repoRoot, absolutePath)));
      continue;
    }

    if (entry.isFile() && entry.name.toLowerCase().endsWith(".md")) {
      result.push({
        absolutePath,
        relativePath: relativeToRoot(repoRoot, absolutePath)
      });
    }
  }

  return result;
}

function titleFromPath(docPath: string): string {
  const basename = path.posix.basename(docPath, ".md");
  return basename
    .split(/[-_]/g)
    .filter(Boolean)
    .map((part) => part[0]?.toUpperCase() + part.slice(1))
    .join(" ");
}

function firstParagraph(markdown: string): string {
  const lines = markdown.split(/\r?\n/);
  const paragraph: string[] = [];
  let inFence = false;

  for (const line of lines) {
    if (/^\s*```/.test(line) || /^\s*~~~/.test(line)) {
      inFence = !inFence;
      continue;
    }
    if (inFence || !line.trim() || /^#{1,6}\s+/.test(line) || /^\s*[-*+]\s+/.test(line)) {
      if (paragraph.length > 0) {
        break;
      }
      continue;
    }
    paragraph.push(line.trim());
    if (paragraph.join(" ").length > 180) {
      break;
    }
  }

  return paragraph.join(" ").slice(0, 220);
}
