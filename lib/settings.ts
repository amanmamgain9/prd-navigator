import fs from "node:fs/promises";
import path from "node:path";
import { expandHome } from "./path-utils";

export type ExplorerSettings = {
  repoRoot: string;
  prdDir: string;
  prdRoot: string;
  configPath: string;
  source: "default" | "env" | "saved";
};

type SavedSettings = {
  repoRoot?: string;
  prdDir?: string;
};

const configDir = path.join(process.cwd(), ".prd-explorer");
const configPath = path.join(configDir, "config.json");

async function pathExists(target: string): Promise<boolean> {
  try {
    await fs.access(target);
    return true;
  } catch {
    return false;
  }
}

async function readSavedSettings(): Promise<SavedSettings | null> {
  try {
    const raw = await fs.readFile(configPath, "utf8");
    return JSON.parse(raw) as SavedSettings;
  } catch {
    return null;
  }
}

async function defaultPrdDir(): Promise<string> {
  if (await pathExists(path.join(process.cwd(), "sample-prds"))) {
    return "sample-prds";
  }
  return "docs";
}

export async function getSettings(): Promise<ExplorerSettings> {
  const saved = await readSavedSettings();
  const hasEnv = Boolean(process.env.PRD_REPO || process.env.PRD_DIR);

  const baseRepo = process.env.PRD_REPO ?? process.cwd();
  const baseDir = process.env.PRD_DIR ?? (await defaultPrdDir());
  const repoRoot = path.resolve(expandHome(saved?.repoRoot ?? baseRepo));
  const prdDir = (saved?.prdDir ?? baseDir).replace(/^\/+/, "").replace(/\\/g, "/");
  const prdRoot = path.resolve(repoRoot, prdDir);

  return {
    repoRoot,
    prdDir,
    prdRoot,
    configPath,
    source: saved ? "saved" : hasEnv ? "env" : "default"
  };
}

export async function saveSettings(input: {
  repoRoot: string;
  prdDir: string;
}): Promise<ExplorerSettings> {
  const repoRoot = path.resolve(expandHome(input.repoRoot.trim()));
  const prdDir = input.prdDir.trim().replace(/^\/+/, "").replace(/\\/g, "/");

  if (!repoRoot || !prdDir) {
    throw new Error("Repo root and PRD dir are required.");
  }

  const repoStat = await fs.stat(repoRoot).catch(() => null);
  if (!repoStat?.isDirectory()) {
    throw new Error("Repo root is not a directory.");
  }

  const prdRoot = path.resolve(repoRoot, prdDir);
  const prdStat = await fs.stat(prdRoot).catch(() => null);
  if (!prdStat?.isDirectory()) {
    throw new Error("PRD dir is not a directory inside the repo root.");
  }

  await fs.mkdir(configDir, { recursive: true });
  await fs.writeFile(
    configPath,
    JSON.stringify({ repoRoot, prdDir }, null, 2) + "\n",
    "utf8"
  );

  return {
    repoRoot,
    prdDir,
    prdRoot,
    configPath,
    source: "saved"
  };
}

export async function validateSettings(): Promise<{
  settings: ExplorerSettings;
  ok: boolean;
  message?: string;
}> {
  const settings = await getSettings();
  const repoStat = await fs.stat(settings.repoRoot).catch(() => null);
  if (!repoStat?.isDirectory()) {
    return { settings, ok: false, message: "Repo root does not exist." };
  }

  const prdStat = await fs.stat(settings.prdRoot).catch(() => null);
  if (!prdStat?.isDirectory()) {
    return { settings, ok: false, message: "PRD dir does not exist." };
  }

  return { settings, ok: true };
}
