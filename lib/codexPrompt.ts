import type { PrdGraph, PrdNode } from "./prdGraph";
import path from "node:path";

export type CodexAction =
  | "chat"
  | "revise-current"
  | "revise-main-linked"
  | "merge-into-main"
  | "delete-doc"
  | "analyze-orphans";

export type CodexRequestInput = {
  action: CodexAction;
  instruction?: string;
  history?: Array<{ role: "user" | "assistant"; text: string }>;
  docPath: string;
  mainPath?: string;
  targetPath?: string;
};

export type PreparedCodexRequest = {
  action: CodexAction;
  prompt: string;
  sandbox: "read-only" | "workspace-write";
  allowedPaths: string[];
};

export function prepareCodexRequest(input: {
  body: CodexRequestInput;
  graph: PrdGraph;
  repoRoot: string;
  prdDir: string;
}): PreparedCodexRequest {
  const { body, graph, repoRoot, prdDir } = input;
  const doc = requireNode(graph, body.docPath);
  const main = body.mainPath ? requireNode(graph, body.mainPath) : doc;
  const target = body.targetPath ? requireNode(graph, body.targetPath) : undefined;
  const instruction = body.instruction?.trim() || defaultInstruction(body.action, doc, main, target);

  if (!instruction) {
    throw new Error("Instruction is required for this action.");
  }

  const reachable = reachablePaths(graph, main.path);
  const orphans = graph.nodes.filter((node) => !reachable.has(node.path));
  const directLinks = linkedDocPaths(doc);
  let allowedPaths: string[] = [];
  let allowedScopeLines: string[] = [];
  let sandbox: "read-only" | "workspace-write" = "workspace-write";
  let scope = "";

  switch (body.action) {
    case "chat":
      sandbox = "workspace-write";
      allowedPaths = graph.nodes.map((node) => node.path);
      allowedScopeLines = [
        `- PRD folder: ${normalizePrdDir(prdDir)}/**`,
        "- Existing PRD files in that folder",
        "- New markdown files and subfolders inside that PRD folder"
      ];
      scope =
        "General PRD chat. Decide from the user's message whether to answer a question or edit PRDs. PRD edits may create, split, move, merge, or update markdown files anywhere under the configured PRD folder.";
      break;
    case "revise-current":
      allowedPaths = [doc.path];
      if (doc.path === main.path) {
        const mainDir = path.posix.dirname(main.path);
        const newDocPattern = mainDir === "." ? "*.md" : `${mainDir}/*.md`;
        allowedScopeLines = [
          `- Existing main PRD: ${doc.path}`,
          `- New linked PRDs for explicit split/extract requests: ${newDocPattern}`
        ];
        scope =
          "Revise the selected main PRD. If the user explicitly asks to split, extract, or move a section into its own linked document, create a new linked PRD in the same PRD directory and update the main PRD link.";
      } else {
        allowedScopeLines = [`- Existing linked PRD: ${doc.path}`];
        scope = "Revise only the selected linked PRD document.";
      }
      break;
    case "revise-main-linked":
      assertMainDoc(doc, main);
      allowedPaths = Array.from(reachable);
      allowedScopeLines = [
        ...allowedPaths.map((path) => `- Existing reachable PRD: ${path}`),
        `- New linked PRDs for explicit split/extract requests: ${path.posix.dirname(main.path) === "." ? "*.md" : `${path.posix.dirname(main.path)}/*.md`}`
      ];
      scope =
        "Revise the main PRD and documents reachable from it. If the user explicitly asks to split, extract, or move a section into its own linked document, create a new linked PRD in the same PRD directory and update the main PRD link.";
      break;
    case "merge-into-main":
      assertMainDoc(doc, main);
      if (!target) {
        throw new Error("Target doc is required for merge.");
      }
      allowedPaths = [main.path, target.path];
      allowedScopeLines = allowedPaths.map((path) => `- ${path}`);
      scope = "Merge the target PRD into the main PRD, then remove or neutralize the obsolete link.";
      break;
    case "delete-doc":
      assertMainDoc(doc, main);
      if (!target) {
        throw new Error("Target doc is required for delete.");
      }
      allowedPaths = [main.path, target.path];
      allowedScopeLines = allowedPaths.map((path) => `- ${path}`);
      scope = "Delete the target PRD only if the instruction clearly says it is obsolete; update links from the main PRD.";
      break;
    case "analyze-orphans":
      assertMainDoc(doc, main);
      allowedPaths = [];
      sandbox = "read-only";
      scope = "Analyze orphan PRDs and recommend link, merge, delete, or standalone decisions. Do not edit files.";
      break;
    default:
      assertNever(body.action);
  }

  const prompt = [
    "You are running from a local PRD Navigator tool.",
    "",
    `Repository root: ${repoRoot}`,
    `Action: ${body.action}`,
    `Scope: ${scope}`,
    "",
    "Selected PRD:",
    formatNode(doc),
    "",
    "Main PRD:",
    formatNode(main),
    target ? ["", "Target PRD:", formatNode(target)].join("\n") : "",
    "",
    "Direct linked PRDs from the selected document:",
    directLinks.length ? directLinks.map((path) => `- ${path}`).join("\n") : "- none",
    "",
    "Backlinks to selected document:",
    doc.backlinks.length
      ? doc.backlinks.map((link) => `- ${link.path}:${link.line} (${link.label})`).join("\n")
      : "- none",
    "",
    "Broken links in the PRD graph:",
    graph.brokenLinks.length
      ? graph.brokenLinks
          .slice(0, 25)
          .map((link) => `- ${link.from}:${link.line} -> ${link.href} (${link.reason})`)
          .join("\n")
      : "- none",
    body.action === "analyze-orphans" || (body.action === "chat" && doc.path === main.path)
      ? [
          "",
          "Orphan candidates relative to the main PRD:",
          orphans.length ? orphans.map(formatCompactNode).join("\n") : "- none"
        ].join("\n")
      : "",
    body.history?.length
      ? [
          "",
          "Recent chat history:",
          ...body.history.slice(-10).map((message) => {
            const label = message.role === "user" ? "User" : "Assistant";
            return `${label}: ${message.text}`;
          })
        ].join("\n")
      : "",
    (allowedScopeLines.length || allowedPaths.length)
      ? [
          "",
          "Allowed PRD edit scope:",
          (allowedScopeLines.length
            ? allowedScopeLines
            : allowedPaths.map((path) => `- ${path}`)
          ).join("\n"),
          "",
          "Do not edit PRD markdown files outside the allowed PRD edit scope."
        ].join("\n")
      : "",
    body.action === "chat"
      ? [
          "",
          "Chat behavior:",
          "- Decide whether the user is asking a question or requesting a PRD edit.",
          "- For questions, analysis, explanations, or brainstorming, answer directly without editing files.",
          "- For requested PRD changes, make the smallest useful edit inside the configured PRD folder.",
          "- You may create subfolders and new markdown files inside the PRD folder when that is the clean structure.",
          "- Do not implement product code from chat unless the user explicitly asks to leave PRD editing and modify the product."
        ].join("\n")
      : "",
    body.action !== "analyze-orphans"
      ? [
          "",
          "Document-editing guardrails:",
          "- Keep edits narrowly scoped to the requested PRD change.",
          "- For split/extract requests, create the new PRD with a clear slug filename, move only the relevant section content, and replace the source section with a concise summary plus a relative Markdown link.",
          "- Preserve Markdown links unless the requested merge or delete requires updating them.",
          "- If a requested delete is unsafe, do not delete; explain why."
        ].join("\n")
      : "",
    "",
    "User instruction:",
    instruction,
    "",
    body.action === "chat"
      ? "If you edited files, report changed files and checks. If you only answered a question, just answer clearly."
      : "Before finishing, report changed files and any checks you ran. If you did not run checks, say why."
  ]
    .filter(Boolean)
    .join("\n");

  return {
    action: body.action,
    prompt,
    sandbox,
    allowedPaths
  };
}

function requireNode(graph: PrdGraph, docPath: string): PrdNode {
  const node = graph.nodeMap[docPath];
  if (!node) {
    throw new Error(`Unknown PRD path: ${docPath}`);
  }
  return node;
}

function assertMainDoc(doc: PrdNode, main: PrdNode): void {
  if (doc.path !== main.path) {
    throw new Error("This action must be launched from the main PRD.");
  }
}

function linkedDocPaths(node: PrdNode): string[] {
  return Array.from(
    new Set(
      node.links
        .filter((link) => link.target.kind === "doc" && link.target.path !== node.path)
        .map((link) => (link.target.kind === "doc" ? link.target.path : ""))
        .filter(Boolean)
    )
  );
}

function reachablePaths(graph: PrdGraph, rootPath: string): Set<string> {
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

function formatNode(node: PrdNode): string {
  const headings = node.headings
    .slice(0, 18)
    .map((heading) => `  - ${"#".repeat(heading.level)} ${heading.text} (line ${heading.line})`)
    .join("\n");
  return [
    `- Path: ${node.path}`,
    `- Title: ${node.title}`,
    node.excerpt ? `- Excerpt: ${node.excerpt}` : "",
    headings ? `- Outline:\n${headings}` : "- Outline: none"
  ]
    .filter(Boolean)
    .join("\n");
}

function formatCompactNode(node: PrdNode): string {
  return `- ${node.path} — ${node.title}${node.excerpt ? ` — ${node.excerpt}` : ""}`;
}

function defaultInstruction(
  action: CodexAction,
  doc: PrdNode,
  main: PrdNode,
  target?: PrdNode
): string {
  switch (action) {
    case "merge-into-main":
      return target
        ? `Merge ${target.path} into ${main.path}. Preserve important requirements, remove duplication, and update Markdown links.`
        : "";
    case "delete-doc":
      return target
        ? `Delete ${target.path} if it is obsolete, and update ${main.path} so it no longer links to the deleted document.`
        : "";
    case "analyze-orphans":
      return `Analyze orphan PRDs relative to ${main.path} and recommend whether each should be linked, merged, deleted, or left standalone.`;
    case "chat":
    case "revise-current":
    case "revise-main-linked":
      return "";
    default:
      assertNever(action);
  }
}

function normalizePrdDir(prdDir: string): string {
  return prdDir.replace(/\\/g, "/").replace(/\/+$/, "") || ".";
}

function assertNever(value: never): never {
  throw new Error(`Unsupported action: ${value}`);
}
