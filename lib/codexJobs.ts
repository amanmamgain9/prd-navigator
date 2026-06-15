import { spawn } from "node:child_process";

export type CodexJobStatus = "running" | "completed" | "failed";

export type CodexJobEvent = {
  at: string;
  stream: "stdout" | "stderr" | "system";
  text: string;
};

export type CodexJob = {
  id: string;
  status: CodexJobStatus;
  action: string;
  cwd: string;
  promptPreview: string;
  events: CodexJobEvent[];
  summary: string;
  exitCode: number | null;
  startedAt: string;
  finishedAt: string | null;
};

type JobStore = Map<string, CodexJob>;

const globalWithJobs = globalThis as typeof globalThis & {
  __prdExplorerCodexJobs?: JobStore;
};

const jobs: JobStore = globalWithJobs.__prdExplorerCodexJobs ?? new Map();
globalWithJobs.__prdExplorerCodexJobs = jobs;

export function startCodexJob(input: {
  action: string;
  cwd: string;
  prompt: string;
  sandbox: "read-only" | "workspace-write";
}): CodexJob {
  const id = crypto.randomUUID();
  const job: CodexJob = {
    id,
    status: "running",
    action: input.action,
    cwd: input.cwd,
    promptPreview: input.prompt.slice(0, 700),
    events: [
      {
        at: new Date().toISOString(),
        stream: "system",
        text: `Starting codex exec with ${input.sandbox} sandbox.`
      }
    ],
    summary: "",
    exitCode: null,
    startedAt: new Date().toISOString(),
    finishedAt: null
  };

  jobs.set(id, job);
  trimOldJobs();

  const child = spawn("codex", ["exec", "--json", "--sandbox", input.sandbox, input.prompt], {
    cwd: input.cwd,
    env: process.env,
    stdio: ["ignore", "pipe", "pipe"]
  });

  child.stdout.on("data", (chunk: Buffer) => {
    appendOutput(job, "stdout", chunk.toString("utf8"));
  });

  child.stderr.on("data", (chunk: Buffer) => {
    appendOutput(job, "stderr", chunk.toString("utf8"));
  });

  child.on("error", (error) => {
    job.status = "failed";
    job.finishedAt = new Date().toISOString();
    job.events.push({
      at: new Date().toISOString(),
      stream: "system",
      text: `Failed to start Codex: ${error.message}`
    });
  });

  child.on("close", (code) => {
    job.exitCode = code;
    job.status = code === 0 ? "completed" : "failed";
    job.finishedAt = new Date().toISOString();
    job.events.push({
      at: new Date().toISOString(),
      stream: "system",
      text: `Codex exited with code ${code ?? "unknown"}.`
    });
  });

  return job;
}

export function getCodexJob(id: string): CodexJob | null {
  return jobs.get(id) ?? null;
}

function appendOutput(job: CodexJob, stream: "stdout" | "stderr", text: string): void {
  const lines = text.split(/\r?\n/).filter(Boolean);
  for (const line of lines) {
    const formatted = stream === "stdout" ? formatJsonLine(line, job) : line;
    if (!formatted) {
      continue;
    }
    job.events.push({
      at: new Date().toISOString(),
      stream,
      text: formatted
    });
  }

  if (job.events.length > 600) {
    job.events.splice(0, job.events.length - 600);
  }
}

function formatJsonLine(line: string, job: CodexJob): string {
  try {
    const event = JSON.parse(line) as {
      type?: string;
      thread_id?: string;
      item?: {
        type?: string;
        text?: string;
        command?: string;
        status?: string;
      };
      usage?: Record<string, unknown>;
      message?: string;
    };

    if (event.type === "thread.started") {
      return `Thread started: ${event.thread_id ?? "unknown"}`;
    }
    if (event.type === "turn.started") {
      return "Turn started.";
    }
    if (event.type === "turn.completed") {
      return `Turn completed${event.usage ? `: ${JSON.stringify(event.usage)}` : "."}`;
    }
    if (event.type === "turn.failed") {
      return `Turn failed${event.message ? `: ${event.message}` : "."}`;
    }
    if (event.type === "item.started" && event.item?.type === "command_execution") {
      return `Command started: ${event.item.command ?? ""}`.trim();
    }
    if (event.type === "item.completed" && event.item?.type === "command_execution") {
      return `Command completed: ${event.item.command ?? ""}`.trim();
    }
    if (event.type === "item.completed" && event.item?.type === "agent_message") {
      const text = event.item.text ?? "";
      if (text) {
        job.summary = text;
        return `Codex: ${text}`;
      }
    }
    if (event.type === "error") {
      return `Error: ${event.message ?? line}`;
    }
    return event.type ?? line;
  } catch {
    return line;
  }
}

function trimOldJobs(): void {
  if (jobs.size <= 50) {
    return;
  }

  const completed = Array.from(jobs.values())
    .filter((job) => job.status !== "running")
    .sort((a, b) => a.startedAt.localeCompare(b.startedAt));

  for (const job of completed.slice(0, jobs.size - 50)) {
    jobs.delete(job.id);
  }
}
