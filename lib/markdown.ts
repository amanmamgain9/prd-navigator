import path from "node:path";

export type Heading = {
  level: number;
  text: string;
  slug: string;
  line: number;
};

export type RawMarkdownLink = {
  label: string;
  href: string;
  line: number;
  kind: "markdown" | "wiki";
};

export type ResolvedLink = RawMarkdownLink & {
  target: LinkTarget;
};

export type LinkTarget =
  | { kind: "doc"; path: string; anchor?: string }
  | { kind: "external"; href: string }
  | { kind: "asset"; path: string; anchor?: string }
  | { kind: "broken"; path?: string; href: string; reason: string };

export function slugifyHeading(text: string, used?: Map<string, number>): string {
  const base =
    text
      .toLowerCase()
      .trim()
      .replace(/[`*_~[\]()]/g, "")
      .replace(/[^\p{Letter}\p{Number}\s-]/gu, "")
      .replace(/\s+/g, "-")
      .replace(/-+/g, "-")
      .replace(/^-|-$/g, "") || "section";

  if (!used) {
    return base;
  }

  const count = used.get(base) ?? 0;
  used.set(base, count + 1);
  return count === 0 ? base : `${base}-${count}`;
}

export function extractHeadings(markdown: string): Heading[] {
  const used = new Map<string, number>();
  return markdown
    .split(/\r?\n/)
    .map((line, index) => {
      const match = /^(#{1,6})\s+(.+?)\s*#*$/.exec(line);
      if (!match) {
        return null;
      }
      const text = stripInlineMarkdown(match[2].trim());
      return {
        level: match[1].length,
        text,
        slug: slugifyHeading(text, used),
        line: index + 1
      } satisfies Heading;
    })
    .filter((heading): heading is Heading => Boolean(heading));
}

export function extractLinks(markdown: string): RawMarkdownLink[] {
  const links: RawMarkdownLink[] = [];
  const lines = markdown.split(/\r?\n/);
  let inFence = false;

  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index];
    if (/^\s*```/.test(line) || /^\s*~~~/.test(line)) {
      inFence = !inFence;
      continue;
    }
    if (inFence) {
      continue;
    }

    const markdownLinkRegex = /(?<!!)\[([^\]]+)\]\(([^)]+)\)/g;
    let markdownMatch: RegExpExecArray | null;
    while ((markdownMatch = markdownLinkRegex.exec(line))) {
      const href = cleanHref(markdownMatch[2]);
      if (!href) {
        continue;
      }
      links.push({
        label: stripInlineMarkdown(markdownMatch[1]),
        href,
        line: index + 1,
        kind: "markdown"
      });
    }

    const wikiLinkRegex = /\[\[([^\]]+)\]\]/g;
    let wikiMatch: RegExpExecArray | null;
    while ((wikiMatch = wikiLinkRegex.exec(line))) {
      const [target, label] = wikiMatch[1].split("|").map((part) => part.trim());
      if (!target) {
        continue;
      }
      links.push({
        label: label || target,
        href: target,
        line: index + 1,
        kind: "wiki"
      });
    }
  }

  return links;
}

export function resolveLink(
  currentDocPath: string,
  href: string,
  knownDocs: Set<string>
): LinkTarget {
  const trimmed = href.trim();
  if (!trimmed) {
    return { kind: "broken", href, reason: "Empty link target." };
  }

  if (/^(https?:|mailto:|tel:)/i.test(trimmed)) {
    return { kind: "external", href: trimmed };
  }

  const [targetPathRaw, anchorRaw] = splitAnchor(trimmed);
  const anchor = anchorRaw ? decodeURIComponent(anchorRaw) : undefined;

  if (!targetPathRaw) {
    return { kind: "doc", path: currentDocPath, anchor };
  }

  const currentDir = path.posix.dirname(currentDocPath);
  const targetPath = targetPathRaw.startsWith("/")
    ? normalizeCandidate(targetPathRaw.slice(1))
    : normalizeCandidate(path.posix.join(currentDir, targetPathRaw));

  if (!targetPath || targetPath.startsWith("../") || targetPath === "..") {
    return {
      kind: "broken",
      href: trimmed,
      reason: "Link escapes the repository root."
    };
  }

  const candidates = candidateDocPaths(targetPath);
  const matched = candidates.find((candidate) => knownDocs.has(candidate));
  if (matched) {
    return { kind: "doc", path: matched, anchor };
  }

  const extension = path.posix.extname(targetPath).toLowerCase();
  if (extension === ".md" || !extension) {
    return {
      kind: "broken",
      href: trimmed,
      path: candidates[0] ?? targetPath,
      reason: "Markdown target is not indexed."
    };
  }

  return { kind: "asset", path: targetPath, anchor };
}

export function stripInlineMarkdown(input: string): string {
  return input
    .replace(/`([^`]+)`/g, "$1")
    .replace(/\*\*([^*]+)\*\*/g, "$1")
    .replace(/\*([^*]+)\*/g, "$1")
    .replace(/__([^_]+)__/g, "$1")
    .replace(/_([^_]+)_/g, "$1")
    .trim();
}

function cleanHref(raw: string): string {
  const trimmed = raw.trim();
  const noTitle = trimmed.match(/^<([^>]+)>$/)?.[1] ?? trimmed;
  const titleIndex = noTitle.search(/\s+["']/);
  return titleIndex === -1 ? noTitle : noTitle.slice(0, titleIndex);
}

function splitAnchor(href: string): [string, string?] {
  const hashIndex = href.indexOf("#");
  if (hashIndex === -1) {
    return [decodeUriLoose(href)];
  }
  return [decodeUriLoose(href.slice(0, hashIndex)), href.slice(hashIndex + 1)];
}

function decodeUriLoose(input: string): string {
  try {
    return decodeURIComponent(input);
  } catch {
    return input;
  }
}

function normalizeCandidate(input: string): string {
  return path.posix.normalize(input.replace(/\\/g, "/").replace(/^\.\/+/, ""));
}

function candidateDocPaths(targetPath: string): string[] {
  const extension = path.posix.extname(targetPath);
  if (extension) {
    return [targetPath];
  }
  return [`${targetPath}.md`, path.posix.join(targetPath, "index.md"), targetPath];
}
