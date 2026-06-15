import path from "node:path";

export function expandHome(input: string): string {
  if (input === "~") {
    return process.env.HOME ?? input;
  }
  if (input.startsWith("~/")) {
    return path.join(process.env.HOME ?? "", input.slice(2));
  }
  return input;
}

export function toPosixPath(input: string): string {
  return input.replace(/\\/g, "/");
}

export function normalizeRelativePath(input: string): string {
  const normalized = path.posix.normalize(toPosixPath(input).replace(/^\/+/, ""));
  if (normalized === "." || normalized.startsWith("../") || normalized === "..") {
    throw new Error("Path must stay inside the configured repository.");
  }
  return normalized;
}

export function resolveInside(root: string, relativePath: string): string {
  const normalized = normalizeRelativePath(relativePath);
  const absolute = path.resolve(root, normalized);
  assertInside(root, absolute);
  return absolute;
}

export function assertInside(root: string, candidate: string): void {
  const resolvedRoot = path.resolve(root);
  const resolvedCandidate = path.resolve(candidate);
  if (
    resolvedCandidate !== resolvedRoot &&
    !resolvedCandidate.startsWith(resolvedRoot + path.sep)
  ) {
    throw new Error("Path escapes the configured root.");
  }
}

export function relativeToRoot(root: string, absolutePath: string): string {
  assertInside(root, absolutePath);
  return toPosixPath(path.relative(root, absolutePath));
}

export function joinPosix(...parts: string[]): string {
  return path.posix.normalize(parts.filter(Boolean).join("/"));
}
