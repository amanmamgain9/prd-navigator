"use client";

import {
  Download,
  ExternalLink,
  Folder,
  GitBranch,
  GitMerge,
  Loader2,
  Plus,
  Send,
  Settings,
  Shield,
  Trash2
} from "lucide-react";
import {
  Fragment,
  type ReactNode,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState
} from "react";

type Heading = {
  level: number;
  text: string;
  slug: string;
  line: number;
};

type LinkTarget =
  | { kind: "doc"; path: string; anchor?: string }
  | { kind: "external"; href: string }
  | { kind: "asset"; path: string; anchor?: string }
  | { kind: "broken"; path?: string; href: string; reason: string };

type ResolvedLink = {
  label: string;
  href: string;
  line: number;
  kind: "markdown" | "wiki";
  target: LinkTarget;
};

type PrdNode = {
  path: string;
  title: string;
  headings: Heading[];
  links: ResolvedLink[];
  backlinks: Array<{ path: string; label: string; line: number }>;
  size: number;
  updatedAt: string;
  excerpt: string;
};

type PrdGraph = {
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

type ExplorerSettings = {
  repoRoot: string;
  prdDir: string;
  prdRoot: string;
  configPath: string;
  source: "default" | "env" | "saved";
};

type CodexAction =
  | "chat"
  | "revise-current"
  | "revise-main-linked"
  | "merge-into-main"
  | "delete-doc"
  | "analyze-orphans";

type ChatMessage = {
  id: string;
  role: "user" | "assistant";
  text: string;
  status?: "running" | "completed" | "failed";
  jobId?: string;
  createdAt: string;
};

type ChatThread = {
  id: string;
  title: string;
  docPath: string;
  messages: ChatMessage[];
  createdAt: string;
  updatedAt: string;
};

type CodexJob = {
  id: string;
  status: "running" | "completed" | "failed";
  action: string;
  cwd: string;
  promptPreview: string;
  events: Array<{ at: string; stream: "stdout" | "stderr" | "system"; text: string }>;
  summary: string;
  exitCode: number | null;
  startedAt: string;
  finishedAt: string | null;
};

type ApiResult<T> =
  | ({ ok: true; message?: string } & T)
  | ({ ok: false; message?: string } & Partial<T>);

type HistoryMode = "push" | "replace" | "none";

export default function Home() {
  const [settings, setSettings] = useState<ExplorerSettings | null>(null);
  const [repoDraft, setRepoDraft] = useState("");
  const [prdDirDraft, setPrdDirDraft] = useState("");
  const [graph, setGraph] = useState<PrdGraph | null>(null);
  const [selectedPath, setSelectedPath] = useState("");
  const [mainPath, setMainPath] = useState("");
  const [markdown, setMarkdown] = useState("");
  const [navigationParents, setNavigationParents] = useState<Record<string, string>>({});
  const [chatThreads, setChatThreads] = useState<ChatThread[]>([]);
  const [activeChatId, setActiveChatId] = useState("");
  const [chatDraft, setChatDraft] = useState("");
  const [chatDraftKey, setChatDraftKey] = useState("");
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [isLoadingGraph, setIsLoadingGraph] = useState(true);
  const [isLoadingDoc, setIsLoadingDoc] = useState(false);
  const [isSavingSettings, setIsSavingSettings] = useState(false);
  const [isExportingMarkdown, setIsExportingMarkdown] = useState(false);
  const [isLaunchingCodex, setIsLaunchingCodex] = useState(false);
  const [jobs, setJobs] = useState<CodexJob[]>([]);
  const contentRef = useRef<HTMLElement | null>(null);
  const pendingAnchor = useRef<string | null>(null);
  const pendingScrollTop = useRef(false);
  const refreshedJobIds = useRef<Set<string>>(new Set());

  const selectedNode = selectedPath && graph ? graph.nodeMap[selectedPath] : null;
  const isMainSelected = Boolean(selectedPath && mainPath && selectedPath === mainPath);
  const activeChat = useMemo(
    () => chatThreads.find((thread) => thread.id === activeChatId) ?? chatThreads[0] ?? null,
    [activeChatId, chatThreads]
  );

  const reachablePaths = useMemo(() => {
    if (!graph || !mainPath) {
      return new Set<string>();
    }
    return computeReachable(graph, mainPath);
  }, [graph, mainPath]);

  const orphanNodes = useMemo(() => {
    if (!graph || !mainPath) {
      return [];
    }
    return graph.nodes.filter((node) => !reachablePaths.has(node.path));
  }, [graph, mainPath, reachablePaths]);

  const backlinkGroups = useMemo(() => {
    if (!graph || !selectedNode) {
      return [];
    }

    const groups = new Map<
      string,
      { path: string; count: number; labels: string[]; firstLine: number }
    >();
    for (const backlink of selectedNode.backlinks) {
      const existing = groups.get(backlink.path);
      if (existing) {
        existing.count += 1;
        existing.labels.push(backlink.label);
        existing.firstLine = Math.min(existing.firstLine, backlink.line);
        continue;
      }
      groups.set(backlink.path, {
        path: backlink.path,
        count: 1,
        labels: [backlink.label],
        firstLine: backlink.line
      });
    }

    return Array.from(groups.values())
      .map((group) => ({
        ...group,
        node: graph.nodeMap[group.path]
      }))
      .sort((a, b) => a.path.localeCompare(b.path));
  }, [graph, selectedNode]);

  const breadcrumbItems = useMemo(() => {
    if (!graph || !selectedPath) {
      return [];
    }
    return buildBreadcrumb(graph, mainPath, selectedPath, navigationParents);
  }, [graph, mainPath, navigationParents, selectedPath]);

  const runningJobKey = useMemo(
    () =>
      jobs
        .filter((job) => job.status === "running")
        .map((job) => job.id)
        .join("|"),
    [jobs]
  );

  const loadDoc = useCallback(
    async (
      path: string,
      anchor?: string | null,
      historyMode: HistoryMode = "push",
      sourcePath?: string | null
    ) => {
      if (!path) {
        return;
      }
      setIsLoadingDoc(true);
      setError(null);
      pendingAnchor.current = anchor ?? null;
      pendingScrollTop.current = !anchor;
      try {
        const response = await fetch(`/api/doc?path=${encodeURIComponent(path)}`);
        const payload = (await response.json()) as ApiResult<{
          doc: { path: string; markdown: string; node: PrdNode | null };
        }>;
        if (!response.ok || !payload.ok || !payload.doc) {
          throw new Error(payload.message ?? "Unable to load document.");
        }
        setSelectedPath(payload.doc.path);
        setMarkdown(payload.doc.markdown);
        if (sourcePath && sourcePath !== payload.doc.path) {
          setNavigationParents((current) => ({
            ...current,
            [payload.doc.path]: sourcePath
          }));
        }
        if (historyMode !== "none") {
          const nextUrl = readableDocUrl(payload.doc.path, anchor);
          const currentUrl = `${window.location.search}${window.location.hash}`;
          if (nextUrl !== currentUrl) {
            if (historyMode === "replace") {
              window.history.replaceState(null, "", nextUrl);
            } else {
              window.history.pushState(null, "", nextUrl);
            }
          }
        }
      } catch (loadError) {
        setError(loadError instanceof Error ? loadError.message : "Unable to load document.");
      } finally {
        setIsLoadingDoc(false);
      }
    },
    []
  );

  const loadGraph = useCallback(
    async (preserveSelection = true) => {
      setIsLoadingGraph(true);
      setError(null);
      try {
        const response = await fetch("/api/graph");
        const payload = (await response.json()) as ApiResult<{
          settings: ExplorerSettings;
          graph: PrdGraph;
        }>;
        if (!response.ok || !payload.ok || !payload.graph || !payload.settings) {
          throw new Error(payload.message ?? "Unable to scan PRD folder.");
        }
        setSettings(payload.settings);
        setRepoDraft(payload.settings.repoRoot);
        setPrdDirDraft(payload.settings.prdDir);
        setGraph(payload.graph);

        const url = new URL(window.location.href);
        const requestedDoc = url.searchParams.get("doc");
        const storedMainPath = window.localStorage.getItem(mainStorageKey(payload.settings));
        const nextMainPath =
          (mainPath && payload.graph.nodeMap[mainPath] && mainPath) ||
          (storedMainPath && payload.graph.nodeMap[storedMainPath] && storedMainPath) ||
          (requestedDoc && payload.graph.nodeMap[requestedDoc] && requestedDoc) ||
          pickMainCandidate(payload.graph);
        const preferredPath =
          (preserveSelection && selectedPath && payload.graph.nodeMap[selectedPath] && selectedPath) ||
          (requestedDoc && payload.graph.nodeMap[requestedDoc] && requestedDoc) ||
          nextMainPath;

        setMainPath(nextMainPath);

        if (preferredPath) {
          await loadDoc(
            preferredPath,
            url.hash ? decodeURIComponent(url.hash.slice(1)) : null,
            "replace"
          );
        } else {
          setSelectedPath("");
          setMarkdown("");
        }
      } catch (loadError) {
        setError(loadError instanceof Error ? loadError.message : "Unable to scan PRDs.");
      } finally {
        setIsLoadingGraph(false);
      }
    },
    [loadDoc, mainPath, selectedPath]
  );

  useEffect(() => {
    void loadGraph(false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    function handlePopState() {
      const url = new URL(window.location.href);
      const requestedDoc = url.searchParams.get("doc");
      const anchor = url.hash ? decodeURIComponent(url.hash.slice(1)) : null;
      if (requestedDoc) {
        void loadDoc(requestedDoc, anchor, "none");
      }
    }

    window.addEventListener("popstate", handlePopState);
    return () => window.removeEventListener("popstate", handlePopState);
  }, [loadDoc]);

  useEffect(() => {
    if (!pendingAnchor.current && !pendingScrollTop.current) {
      return;
    }
    const anchor = pendingAnchor.current;
    const timeout = window.setTimeout(() => {
      if (anchor) {
        document.getElementById(anchor)?.scrollIntoView({ block: "start" });
      } else {
        contentRef.current?.scrollTo({ top: 0, left: 0 });
      }
      pendingAnchor.current = null;
      pendingScrollTop.current = false;
    }, 80);
    return () => window.clearTimeout(timeout);
  }, [markdown, selectedPath]);

  useEffect(() => {
    if (!settings || !graph || !mainPath || !graph.nodeMap[mainPath]) {
      return;
    }
    window.localStorage.setItem(mainStorageKey(settings), mainPath);
  }, [graph, mainPath, settings]);

  useEffect(() => {
    if (!settings || !selectedPath) {
      setChatThreads([]);
      setActiveChatId("");
      setChatDraft("");
      setChatDraftKey("");
      return;
    }

    const saved = window.localStorage.getItem(chatStorageKey(settings, selectedPath));
    const parsed = parseSavedChatThreads(saved, selectedPath);
    const threads = parsed.length ? parsed : [createChatThread(selectedPath, 1)];
    const nextActiveChatId = threads[0]?.id ?? "";
    setChatThreads(threads);
    setActiveChatId(nextActiveChatId);
    if (nextActiveChatId) {
      const nextDraftKey = chatDraftStorageKey(settings, selectedPath, nextActiveChatId);
      setChatDraftKey(nextDraftKey);
      setChatDraft(window.localStorage.getItem(nextDraftKey) ?? "");
    } else {
      setChatDraftKey("");
      setChatDraft("");
    }
  }, [selectedPath, settings]);

  useEffect(() => {
    if (!settings || !selectedPath || !activeChatId || activeChat?.docPath !== selectedPath) {
      return;
    }
    const nextDraftKey = chatDraftStorageKey(settings, selectedPath, activeChatId);
    setChatDraftKey(nextDraftKey);
    setChatDraft(window.localStorage.getItem(nextDraftKey) ?? "");
  }, [activeChat?.docPath, activeChatId, selectedPath, settings]);

  useEffect(() => {
    if (!settings || !selectedPath || !activeChatId || activeChat?.docPath !== selectedPath) {
      return;
    }
    const expectedDraftKey = chatDraftStorageKey(settings, selectedPath, activeChatId);
    if (!chatDraftKey || chatDraftKey !== expectedDraftKey) {
      return;
    }
    if (chatDraft) {
      window.localStorage.setItem(chatDraftKey, chatDraft);
    } else {
      window.localStorage.removeItem(chatDraftKey);
    }
  }, [activeChat?.docPath, activeChatId, chatDraft, chatDraftKey, selectedPath, settings]);

  useEffect(() => {
    if (!settings || !selectedPath || chatThreads.length === 0) {
      return;
    }
    window.localStorage.setItem(
      chatStorageKey(settings, selectedPath),
      JSON.stringify(chatThreads)
    );
  }, [chatThreads, selectedPath, settings]);

  useEffect(() => {
    if (!runningJobKey) {
      return;
    }
    const interval = window.setInterval(async () => {
      const running = jobs.filter((job) => job.status === "running");
      const updates = await Promise.all(
        running.map(async (job) => {
          const response = await fetch(`/api/codex/jobs/${job.id}`);
          if (response.status === 404) {
            return {
              ...job,
              status: "failed" as const,
              finishedAt: new Date().toISOString(),
              events: [
                ...job.events,
                {
                  at: new Date().toISOString(),
                  stream: "system" as const,
                  text: "Job state expired after the local server restarted."
                }
              ]
            };
          }
          if (!response.ok) {
            return job;
          }
          const payload = (await response.json()) as ApiResult<{ job: CodexJob }>;
          return payload.ok && payload.job ? payload.job : job;
        })
      );
      setJobs((current) =>
        current.map((job) => updates.find((updated) => updated.id === job.id) ?? job)
      );
    }, 1400);

    return () => window.clearInterval(interval);
  }, [jobs, runningJobKey]);

  useEffect(() => {
    const completedJob = jobs.find(
      (job) => job.status === "completed" && !refreshedJobIds.current.has(job.id)
    );
    if (!completedJob) {
      return;
    }

    refreshedJobIds.current.add(completedJob.id);
    setMessage("Codex finished. Refreshing PRD graph.");
    void loadGraph(true);
  }, [jobs, loadGraph]);

  useEffect(() => {
    if (!jobs.length) {
      return;
    }

    setChatThreads((current) =>
      current.map((thread) => ({
        ...thread,
        messages: thread.messages.map((message) => {
          if (!message.jobId) {
            return message;
          }
          const job = jobs.find((candidate) => candidate.id === message.jobId);
          if (!job) {
            return message;
          }
          return {
            ...message,
            status: job.status,
            text: chatTextFromJob(job)
          };
        })
      }))
    );
  }, [jobs]);

  async function saveFolderSettings() {
    setIsSavingSettings(true);
    setError(null);
    setMessage(null);
    try {
      const response = await fetch("/api/config", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ repoRoot: repoDraft, prdDir: prdDirDraft })
      });
      const payload = (await response.json()) as ApiResult<{ settings: ExplorerSettings }>;
      if (!response.ok || !payload.ok || !payload.settings) {
        throw new Error(payload.message ?? "Unable to save folder settings.");
      }
      setSettings(payload.settings);
      setMessage("Folder saved.");
      await loadGraph(false);
    } catch (saveError) {
      setError(saveError instanceof Error ? saveError.message : "Unable to save folder settings.");
    } finally {
      setIsSavingSettings(false);
    }
  }

  async function exportCombinedMarkdown() {
    if (isExportingMarkdown) {
      return;
    }

    setIsExportingMarkdown(true);
    setError(null);
    setMessage(null);
    try {
      const response = await fetch("/api/export/markdown");
      if (!response.ok) {
        const payload = (await response.json().catch(() => null)) as ApiResult<unknown> | null;
        throw new Error(payload?.message ?? "Unable to export Markdown.");
      }

      const blob = await response.blob();
      const filename =
        filenameFromContentDisposition(response.headers.get("content-disposition")) ??
        "prd-export.md";
      const url = window.URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = filename;
      document.body.appendChild(link);
      link.click();
      link.remove();
      window.URL.revokeObjectURL(url);
      const documentCount = response.headers.get("x-document-count");
      setMessage(
        documentCount ? `Exported ${documentCount} Markdown files.` : "Markdown export created."
      );
    } catch (exportError) {
      setError(exportError instanceof Error ? exportError.message : "Unable to export Markdown.");
    } finally {
      setIsExportingMarkdown(false);
    }
  }

  function createNewChat() {
    if (!selectedPath) {
      return;
    }
    const thread = createChatThread(selectedPath, chatThreads.length + 1);
    setChatThreads((current) => [thread, ...current]);
    setActiveChatId(thread.id);
    setChatDraft("");
  }

  async function sendChatMessage() {
    const text = chatDraft.trim();
    if (!selectedPath || !mainPath || !text || isLaunchingCodex) {
      return;
    }

    const existingThread = activeChat ?? createChatThread(selectedPath, chatThreads.length + 1);
    const now = new Date().toISOString();
    const userMessage: ChatMessage = {
      id: crypto.randomUUID(),
      role: "user",
      text,
      createdAt: now
    };
    const assistantMessage: ChatMessage = {
      id: crypto.randomUUID(),
      role: "assistant",
      text: "Working...",
      status: "running",
      createdAt: now
    };
    const history = [...existingThread.messages, userMessage]
      .slice(-10)
      .map((message) => ({ role: message.role, text: message.text }));

    setChatDraft("");
    setError(null);
    setMessage(null);
    setIsLaunchingCodex(true);
    setChatThreads((current) => {
      const hasThread = current.some((thread) => thread.id === existingThread.id);
      const nextThread: ChatThread = {
        ...existingThread,
        title: titleForChat(existingThread, text),
        messages: [...existingThread.messages, userMessage, assistantMessage],
        updatedAt: now
      };
      return hasThread
        ? current.map((thread) => (thread.id === existingThread.id ? nextThread : thread))
        : [nextThread, ...current];
    });
    setActiveChatId(existingThread.id);

    try {
      const job = await runCodexAction({
        action: "chat",
        instruction: text,
        history,
        targetPath: undefined
      });
      setChatThreads((current) =>
        current.map((thread) =>
          thread.id === existingThread.id
            ? {
                ...thread,
                messages: thread.messages.map((message) =>
                  message.id === assistantMessage.id
                    ? { ...message, jobId: job.id, text: chatTextFromJob(job), status: job.status }
                    : message
                )
              }
            : thread
        )
      );
    } catch (launchError) {
      const text =
        launchError instanceof Error ? launchError.message : "Unable to launch Codex chat.";
      setError(text);
      setChatThreads((current) =>
        current.map((thread) =>
          thread.id === existingThread.id
            ? {
                ...thread,
                messages: thread.messages.map((message) =>
                  message.id === assistantMessage.id
                    ? { ...message, text, status: "failed" }
                    : message
                )
              }
            : thread
        )
      );
    } finally {
      setIsLaunchingCodex(false);
    }
  }

  async function launchCodex(action: CodexAction, targetPath?: string) {
    if (!selectedPath || !mainPath) {
      return;
    }
    if (
      action === "delete-doc" &&
      !window.confirm(`Delete or retire ${targetPath ?? "this PRD"} through Codex?`)
    ) {
      return;
    }

    setIsLaunchingCodex(true);
    setError(null);
    setMessage(null);
    try {
      const job = await runCodexAction({ action, targetPath });
      setMessage(`Codex job started: ${job.id}`);
    } catch (launchError) {
      setError(launchError instanceof Error ? launchError.message : "Unable to launch Codex.");
    } finally {
      setIsLaunchingCodex(false);
    }
  }

  async function runCodexAction(input: {
    action: CodexAction;
    instruction?: string;
    history?: Array<{ role: "user" | "assistant"; text: string }>;
    targetPath?: string;
  }): Promise<CodexJob> {
    const response = await fetch("/api/codex/run", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        action: input.action,
        instruction: input.instruction,
        history: input.history,
        docPath: selectedPath,
        mainPath,
        targetPath: input.targetPath
      })
    });
    const payload = (await response.json()) as ApiResult<{
      job: CodexJob;
      allowedPaths: string[];
      sandbox: "read-only" | "workspace-write";
    }>;
    if (!response.ok || !payload.ok || !payload.job) {
      throw new Error(payload.message ?? "Unable to launch Codex.");
    }
    setJobs((current) => [payload.job, ...current].slice(0, 12));
    return payload.job;
  }

  return (
    <main className="app-shell">
      <header className="topbar">
        <div className="brand">
          <span className="brand-icon">
            <GitBranch size={17} />
          </span>
          <span>PRD Navigator</span>
        </div>

        <div className="settings-row">
          <label className="field">
            <span>Repo root</span>
            <input
              className="input"
              value={repoDraft}
              onChange={(event) => setRepoDraft(event.target.value)}
            />
          </label>
          <label className="field">
            <span>PRD dir</span>
            <input
              className="input"
              value={prdDirDraft}
              onChange={(event) => setPrdDirDraft(event.target.value)}
            />
          </label>
          <button
            className="text-button primary"
            type="button"
            onClick={saveFolderSettings}
            disabled={isSavingSettings}
          >
            {isSavingSettings ? <Loader2 className="spin" size={16} /> : <Settings size={16} />}
            Apply
          </button>
        </div>

        <div className="topbar-actions">
          <button
            className="icon-button"
            type="button"
            title="Export Markdown"
            onClick={exportCombinedMarkdown}
            disabled={!graph?.nodes.length || isExportingMarkdown}
          >
            {isExportingMarkdown ? <Loader2 className="spin" size={16} /> : <Download size={16} />}
          </button>
        </div>
      </header>

      <section className="main-grid">
        <section className="content" ref={contentRef}>
          {error ? <div className="error-state">{error}</div> : null}
          {message ? <div className="empty-state">{message}</div> : null}

          {selectedNode ? (
            <>
              <div className="doc-header">
                <div className="doc-heading">
                  <Breadcrumb
                    items={breadcrumbItems}
                    currentPath={selectedPath}
                    onOpen={(path) => loadDoc(path)}
                  />
                  <h1>{selectedNode.title}</h1>
                </div>
                <div className="doc-actions">
                  <div className="doc-role-actions" aria-label="Document role">
                    {isMainSelected ? (
                      <span className="status-pill good">
                        <Shield size={14} />
                        Main PRD
                      </span>
                    ) : null}
                    <button
                      className="text-button"
                      type="button"
                      onClick={() => setMainPath(selectedPath)}
                      disabled={isMainSelected}
                    >
                      <Shield size={14} />
                      Set Main
                    </button>
                    <button
                      className="text-button"
                      type="button"
                      onClick={() => mainPath && loadDoc(mainPath)}
                      disabled={!mainPath || isMainSelected}
                    >
                      <Folder size={14} />
                      Open Main
                    </button>
                  </div>
                </div>
              </div>

              <div className="markdown-wrap">
                {isLoadingDoc ? (
                  <div className="empty-state">Loading document.</div>
                ) : (
                  <MarkdownView
                    markdown={markdown}
                    currentPath={selectedPath}
                    graph={graph}
                    onNavigate={(path, anchor, sourcePath) =>
                      loadDoc(path, anchor, "push", sourcePath)
                    }
                  />
                )}
              </div>
            </>
          ) : (
            <div className="markdown-wrap">
              <div className="empty-state">
                {isLoadingGraph ? "Scanning PRD folder." : "No Markdown PRDs found."}
              </div>
            </div>
          )}
        </section>

        <aside className="inspector">
          <div className="side-section">
            <div className="side-title">
              <span>Chat</span>
              {selectedNode ? <span>{isMainSelected ? "main" : "linked"}</span> : null}
            </div>
            <div className="chat-toolbar">
              <label className="field">
                <span>Thread</span>
                <select
                  className="input"
                  value={activeChat?.id ?? ""}
                  onChange={(event) => setActiveChatId(event.target.value)}
                  disabled={!selectedNode || chatThreads.length === 0}
                >
                  {chatThreads.map((thread) => (
                    <option key={thread.id} value={thread.id}>
                      {thread.title}
                    </option>
                  ))}
                </select>
              </label>
              <button
                className="icon-button"
                type="button"
                title="New chat"
                onClick={createNewChat}
                disabled={!selectedNode}
              >
                <Plus size={16} />
              </button>
            </div>

            <div className="chat-history">
              {activeChat?.messages.length ? (
                activeChat.messages.map((chatMessage) => (
                  <div
                    className={`chat-message ${chatMessage.role} ${chatMessage.status ?? ""}`}
                    key={chatMessage.id}
                  >
                    <div className="chat-message-head">
                      <span>
                        {chatMessage.role === "user" ? "You" : "Codex"}
                      </span>
                      {chatMessage.status === "running" ? (
                        <Loader2 className="spin" size={13} />
                      ) : chatMessage.status ? (
                        <span className={`status-dot ${chatMessage.status}`} />
                      ) : null}
                    </div>
                    <div className="chat-message-text">{chatMessage.text}</div>
                  </div>
                ))
              ) : (
                <div className="empty-state">
                  Ask a question or request a PRD edit. Edits only happen when your message asks for a change.
                </div>
              )}
            </div>

            <textarea
              className="textarea chat-input"
              value={chatDraft}
              onChange={(event) => setChatDraft(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === "Enter" && !event.shiftKey) {
                  event.preventDefault();
                  if (chatDraft.trim() && selectedNode && !isLaunchingCodex) {
                    void sendChatMessage();
                  }
                }
              }}
              disabled={!selectedNode || isLaunchingCodex}
            />
            <div className="chat-actions">
              <button
                className="text-button primary"
                type="button"
                onClick={() => sendChatMessage()}
                disabled={!selectedNode || !chatDraft.trim() || isLaunchingCodex}
              >
                {isLaunchingCodex ? <Loader2 className="spin" size={15} /> : <Send size={15} />}
                Send
              </button>
            </div>
          </div>

          <div className="side-section">
            <div className="side-title">
              <span>Links In</span>
              <span>{backlinkGroups.length}</span>
            </div>
            <div className="panel-list">
              {backlinkGroups.length ? (
                backlinkGroups.map((backlink) => {
                  const node = backlink.node;
                  return (
                    <DocMiniRow
                      key={backlink.path}
                      node={
                        node ?? {
                          path: backlink.path,
                          title: backlink.path,
                          excerpt: `First reference at line ${backlink.firstLine}`,
                          headings: [],
                          links: [],
                          backlinks: [],
                          size: 0,
                          updatedAt: ""
                        }
                      }
                      onOpen={() => loadDoc(backlink.path)}
                      actions={
                        <span
                          className="count-badge"
                          title={`${backlink.count} link${backlink.count === 1 ? "" : "s"} from this document`}
                        >
                          {backlink.count}
                        </span>
                      }
                    />
                  );
                })
              ) : (
                <div className="empty-state">No inbound PRD links.</div>
              )}
            </div>
          </div>

          {isMainSelected ? (
            <div className="side-section">
              <div className="side-title">
                <span>Orphans</span>
                <span>{orphanNodes.length}</span>
              </div>
              <div className="panel-list">
                {orphanNodes.length ? (
                  orphanNodes.map((node) => (
                    <DocMiniRow
                      key={node.path}
                      node={node}
                      onOpen={() => loadDoc(node.path)}
                      actions={
                        <>
                          <button
                            className="icon-button"
                            type="button"
                            title="Merge into main"
                            onClick={() => launchCodex("merge-into-main", node.path)}
                            disabled={isLaunchingCodex}
                          >
                            <GitMerge size={15} />
                          </button>
                          <button
                            className="icon-button"
                            type="button"
                            title="Delete"
                            onClick={() => launchCodex("delete-doc", node.path)}
                            disabled={isLaunchingCodex}
                          >
                            <Trash2 size={15} />
                          </button>
                        </>
                      }
                    />
                  ))
                ) : (
                  <div className="empty-state">No orphan PRDs.</div>
                )}
              </div>
            </div>
          ) : null}

          <div className="side-section">
            <div className="side-title">
              <span>Codex Jobs</span>
              {isLaunchingCodex ? <Loader2 className="spin" size={14} /> : null}
            </div>
            <div className="panel-list">
              {jobs.length ? (
                jobs.map((job) => <JobBox key={job.id} job={job} />)
              ) : (
                <div className="empty-state">No jobs started.</div>
              )}
            </div>
          </div>
        </aside>
      </section>
    </main>
  );
}

function MarkdownView({
  markdown,
  currentPath,
  graph,
  onNavigate
}: {
  markdown: string;
  currentPath: string;
  graph: PrdGraph | null;
  onNavigate: (path: string, anchor?: string | null, sourcePath?: string | null) => void;
}) {
  const blocks = useMemo(() => parseMarkdownBlocks(markdown), [markdown]);

  return (
    <article className="markdown">
      {blocks.map((block, index) => {
        if (block.type === "heading") {
          const Tag = headingTags[block.level] ?? "h6";
          return (
            <Tag id={block.slug} key={`${block.slug}:${index}`}>
              {renderInline(block.text, currentPath, graph, onNavigate, `${index}`)}
            </Tag>
          );
        }
        if (block.type === "paragraph") {
          const embeds = extractEmbeddableAssetLinks(block.text, currentPath, graph);
          return (
            <Fragment key={index}>
              <p>{renderInline(block.text, currentPath, graph, onNavigate, `${index}`)}</p>
              {renderEmbeddedAssetPreviews(embeds)}
            </Fragment>
          );
        }
        if (block.type === "blockquote") {
          const embeds = extractEmbeddableAssetLinks(block.lines.join("\n"), currentPath, graph);
          return (
            <Fragment key={index}>
              <blockquote>
                {block.lines.map((line, lineIndex) => (
                  <p key={lineIndex}>
                    {renderInline(line, currentPath, graph, onNavigate, `${index}:${lineIndex}`)}
                  </p>
                ))}
              </blockquote>
              {renderEmbeddedAssetPreviews(embeds)}
            </Fragment>
          );
        }
        if (block.type === "code") {
          return (
            <pre key={index}>
              <code>{block.text}</code>
            </pre>
          );
        }
        if (block.type === "list") {
          const ListTag = block.ordered ? "ol" : "ul";
          const embeds = extractEmbeddableAssetLinks(block.items.join("\n"), currentPath, graph);
          return (
            <Fragment key={index}>
              <ListTag>
                {block.items.map((item, itemIndex) => (
                  <li key={itemIndex}>
                    {renderInline(item, currentPath, graph, onNavigate, `${index}:${itemIndex}`)}
                  </li>
                ))}
              </ListTag>
              {renderEmbeddedAssetPreviews(embeds)}
            </Fragment>
          );
        }
        if (block.type === "table") {
          const embeds = extractEmbeddableAssetLinks(
            [...block.headers, ...block.rows.flat()].join("\n"),
            currentPath,
            graph
          );
          return (
            <Fragment key={index}>
              <div className="table-wrap">
                <table>
                  <thead>
                    <tr>
                      {block.headers.map((header, headerIndex) => (
                        <th
                          key={headerIndex}
                          className={block.alignments[headerIndex] ? `align-${block.alignments[headerIndex]}` : ""}
                        >
                          {renderInline(header, currentPath, graph, onNavigate, `${index}:h:${headerIndex}`)}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {block.rows.map((row, rowIndex) => (
                      <tr key={rowIndex}>
                        {block.headers.map((_, cellIndex) => (
                          <td
                            key={cellIndex}
                            className={block.alignments[cellIndex] ? `align-${block.alignments[cellIndex]}` : ""}
                          >
                            {renderInline(row[cellIndex] ?? "", currentPath, graph, onNavigate, `${index}:${rowIndex}:${cellIndex}`)}
                          </td>
                        ))}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              {renderEmbeddedAssetPreviews(embeds)}
            </Fragment>
          );
        }
        if (block.type === "rule") {
          return <hr key={index} />;
        }
        return null;
      })}
    </article>
  );
}

type MarkdownBlock =
  | { type: "heading"; level: number; text: string; slug: string }
  | { type: "paragraph"; text: string }
  | { type: "blockquote"; lines: string[] }
  | { type: "code"; text: string }
  | { type: "list"; ordered: boolean; items: string[] }
  | {
      type: "table";
      headers: string[];
      alignments: Array<"left" | "center" | "right" | null>;
      rows: string[][];
    }
  | { type: "rule" };

type EmbeddedAsset = { label: string; path: string; kind: "html" };

const headingTags = ["h1", "h1", "h2", "h3", "h4", "h5", "h6"] as const;

function renderEmbeddedAssetPreviews(embeds: EmbeddedAsset[]): ReactNode[] {
  return embeds.map((embed) => (
    <EmbeddedAssetPreview
      key={`${embed.path}:${embed.label}`}
      label={embed.label}
      path={embed.path}
      kind={embed.kind}
    />
  ));
}

function parseMarkdownBlocks(markdown: string): MarkdownBlock[] {
  const lines = markdown.split(/\r?\n/);
  const blocks: MarkdownBlock[] = [];
  const usedSlugs = new Map<string, number>();
  let index = 0;

  while (index < lines.length) {
    const line = lines[index];

    if (!line.trim()) {
      index += 1;
      continue;
    }

    if (/^\s*(```|~~~)/.test(line)) {
      const fence = line.trim().slice(0, 3);
      const code: string[] = [];
      index += 1;
      while (index < lines.length && !lines[index].trim().startsWith(fence)) {
        code.push(lines[index]);
        index += 1;
      }
      index += 1;
      blocks.push({ type: "code", text: code.join("\n") });
      continue;
    }

    const heading = /^(#{1,6})\s+(.+?)\s*#*$/.exec(line);
    if (heading) {
      const text = heading[2].trim();
      blocks.push({
        type: "heading",
        level: heading[1].length,
        text,
        slug: slugify(text, usedSlugs)
      });
      index += 1;
      continue;
    }

    if (/^\s*[-*_]{3,}\s*$/.test(line)) {
      blocks.push({ type: "rule" });
      index += 1;
      continue;
    }

    if (isTableStart(lines, index)) {
      const headers = splitTableRow(lines[index]);
      const alignments = splitTableRow(lines[index + 1]).map(parseTableAlignment);
      const rows: string[][] = [];
      index += 2;
      while (index < lines.length && isTableRow(lines[index])) {
        rows.push(splitTableRow(lines[index]));
        index += 1;
      }
      blocks.push({ type: "table", headers, alignments, rows });
      continue;
    }

    if (/^\s*>\s?/.test(line)) {
      const quote: string[] = [];
      while (index < lines.length && /^\s*>\s?/.test(lines[index])) {
        quote.push(lines[index].replace(/^\s*>\s?/, ""));
        index += 1;
      }
      blocks.push({ type: "blockquote", lines: quote });
      continue;
    }

    if (/^\s*[-*+]\s+/.test(line) || /^\s*\d+\.\s+/.test(line)) {
      const ordered = /^\s*\d+\.\s+/.test(line);
      const items: string[] = [];
      const pattern = ordered ? /^\s*\d+\.\s+/ : /^\s*[-*+]\s+/;
      while (index < lines.length && pattern.test(lines[index])) {
        items.push(lines[index].replace(pattern, ""));
        index += 1;
      }
      blocks.push({ type: "list", ordered, items });
      continue;
    }

    const paragraph: string[] = [];
    while (
      index < lines.length &&
      lines[index].trim() &&
      !/^(#{1,6})\s+/.test(lines[index]) &&
      !/^\s*(```|~~~)/.test(lines[index]) &&
      !/^\s*[-*+]\s+/.test(lines[index]) &&
      !/^\s*\d+\.\s+/.test(lines[index]) &&
      !/^\s*>\s?/.test(lines[index])
    ) {
      paragraph.push(lines[index].trim());
      index += 1;
    }
    blocks.push({ type: "paragraph", text: paragraph.join(" ") });
  }

  return blocks;
}

function isTableStart(lines: string[], index: number): boolean {
  return (
    index + 1 < lines.length &&
    isTableRow(lines[index]) &&
    /^\s*\|?\s*:?-{3,}:?\s*(\|\s*:?-{3,}:?\s*)+\|?\s*$/.test(lines[index + 1])
  );
}

function isTableRow(line: string): boolean {
  return line.includes("|") && !/^\s*(```|~~~)/.test(line) && Boolean(line.trim());
}

function splitTableRow(line: string): string[] {
  const trimmed = line.trim().replace(/^\|/, "").replace(/\|$/, "");
  const cells: string[] = [];
  let current = "";
  let escaped = false;

  for (const char of trimmed) {
    if (escaped) {
      current += char;
      escaped = false;
      continue;
    }
    if (char === "\\") {
      escaped = true;
      continue;
    }
    if (char === "|") {
      cells.push(current.trim());
      current = "";
      continue;
    }
    current += char;
  }
  cells.push(current.trim());
  return cells;
}

function parseTableAlignment(cell: string): "left" | "center" | "right" | null {
  const value = cell.trim();
  const left = value.startsWith(":");
  const right = value.endsWith(":");
  if (left && right) {
    return "center";
  }
  if (right) {
    return "right";
  }
  if (left) {
    return "left";
  }
  return null;
}

function renderInline(
  text: string,
  currentPath: string,
  graph: PrdGraph | null,
  onNavigate: (path: string, anchor?: string | null, sourcePath?: string | null) => void,
  keyPrefix: string
): ReactNode[] {
  const nodes: ReactNode[] = [];
  const tokenRegex =
    /(`([^`]+)`|\*\*([^*]+)\*\*|!\[([^\]]*)\]\(([^)]+)\)|(?<!!)\[([^\]]+)\]\(([^)]+)\)|\[\[([^\]]+)\]\])/g;
  let lastIndex = 0;
  let match: RegExpExecArray | null;

  while ((match = tokenRegex.exec(text))) {
    if (match.index > lastIndex) {
      nodes.push(text.slice(lastIndex, match.index));
    }

    if (match[2]) {
      nodes.push(<code key={`${keyPrefix}:code:${match.index}`}>{match[2]}</code>);
    } else if (match[3]) {
      nodes.push(<strong key={`${keyPrefix}:strong:${match.index}`}>{match[3]}</strong>);
    } else if (match[4] !== undefined && match[5]) {
      nodes.push(
        <InlineImage
          key={`${keyPrefix}:image:${match.index}`}
          label={match[4]}
          href={cleanHref(match[5])}
          currentPath={currentPath}
          graph={graph}
        />
      );
    } else if (match[6] && match[7]) {
      nodes.push(
        <InlineDocLink
          key={`${keyPrefix}:link:${match.index}`}
          label={match[6]}
          href={cleanHref(match[7])}
          currentPath={currentPath}
          graph={graph}
          onNavigate={onNavigate}
        />
      );
    } else if (match[8]) {
      const [target, label] = match[8].split("|").map((part) => part.trim());
      nodes.push(
        <InlineDocLink
          key={`${keyPrefix}:wiki:${match.index}`}
          label={label || target}
          href={target}
          currentPath={currentPath}
          graph={graph}
          onNavigate={onNavigate}
        />
      );
    }

    lastIndex = tokenRegex.lastIndex;
  }

  if (lastIndex < text.length) {
    nodes.push(text.slice(lastIndex));
  }

  return nodes.map((node, index) => <Fragment key={`${keyPrefix}:part:${index}`}>{node}</Fragment>);
}

function extractEmbeddableAssetLinks(
  text: string,
  currentPath: string,
  graph: PrdGraph | null
): EmbeddedAsset[] {
  const assets: EmbeddedAsset[] = [];
  const seen = new Set<string>();
  const linkRegex = /!?\[([^\]]+)\]\(([^)]+)\)/g;
  let match: RegExpExecArray | null;

  while ((match = linkRegex.exec(text))) {
    const label = match[1].trim();
    const href = cleanHref(match[2]);
    const target = resolveClientLink(currentPath, href, graph);
    if (target.kind !== "asset") {
      continue;
    }

    if (embeddableAssetKind(target.path) !== "html" || seen.has(target.path)) {
      continue;
    }
    seen.add(target.path);
    assets.push({ label: label || target.path, path: target.path, kind: "html" });
  }

  return assets;
}

function InlineImage({
  label,
  href,
  currentPath,
  graph
}: {
  label: string;
  href: string;
  currentPath: string;
  graph: PrdGraph | null;
}) {
  const target = resolveClientLink(currentPath, href, graph);
  if (target.kind === "asset" && embeddableAssetKind(target.path) === "image") {
    return <img className="markdown-image" src={assetUrl(target.path)} alt={label} loading="lazy" />;
  }
  return (
    <span className="inline-link broken" title="Image target is not a readable local asset.">
      {label || href}
    </span>
  );
}

function InlineDocLink({
  label,
  href,
  currentPath,
  graph,
  onNavigate
}: {
  label: string;
  href: string;
  currentPath: string;
  graph: PrdGraph | null;
  onNavigate: (path: string, anchor?: string | null, sourcePath?: string | null) => void;
}) {
  const target = resolveClientLink(currentPath, href, graph);
  if (target.kind === "external") {
    return (
      <a className="inline-link" href={target.href} target="_blank" rel="noreferrer">
        {label}
      </a>
    );
  }
  if (target.kind === "doc") {
    return (
      <a
        className="inline-link"
        href={readableDocUrl(target.path, target.anchor)}
        onClick={(event) => {
          if (!isPlainLeftClick(event)) {
            return;
          }
          event.preventDefault();
          onNavigate(target.path, target.anchor ?? null, currentPath);
        }}
      >
        {label}
      </a>
    );
  }
  if (target.kind === "asset") {
    return (
      <a
        className="inline-link"
        href={assetUrl(target.path)}
        target="_blank"
        rel="noreferrer"
      >
        {label}
      </a>
    );
  }
  return (
    <span className="inline-link broken" title={target.reason}>
      {label}
    </span>
  );
}

function EmbeddedAssetPreview({
  label,
  path,
  kind
}: {
  label: string;
  path: string;
  kind: "html" | "image";
}) {
  const url = assetUrl(path);
  if (kind === "image") {
    return (
      <figure className="asset-preview image-preview">
        <img src={url} alt={label} loading="lazy" />
        <figcaption>
          <span>{label}</span>
          <a href={url} target="_blank" rel="noreferrer">
            <ExternalLink size={13} />
            Open
          </a>
        </figcaption>
      </figure>
    );
  }

  return (
    <figure className="asset-preview html-preview">
      <div className="asset-preview-head">
        <span>{label}</span>
        <a href={url} target="_blank" rel="noreferrer">
          <ExternalLink size={13} />
          Open
        </a>
      </div>
      <iframe
        title={label}
        src={url}
        sandbox="allow-forms allow-modals allow-popups allow-scripts"
      />
    </figure>
  );
}

function Breadcrumb({
  items,
  currentPath,
  onOpen
}: {
  items: Array<Pick<PrdNode, "path" | "title">>;
  currentPath: string;
  onOpen: (path: string) => void;
}) {
  if (items.length === 0) {
    return null;
  }

  return (
    <nav className="breadcrumb" aria-label="PRD breadcrumb">
      {items.map((item, index) => {
        const isCurrent = item.path === currentPath || index === items.length - 1;
        return (
          <Fragment key={item.path}>
            {index > 0 ? <span className="breadcrumb-separator">/</span> : null}
            {isCurrent ? (
              <span className="breadcrumb-current" title={item.path}>
                {item.title}
              </span>
            ) : (
              <a
                href={readableDocUrl(item.path)}
                title={item.path}
                onClick={(event) => {
                  if (!isPlainLeftClick(event)) {
                    return;
                  }
                  event.preventDefault();
                  onOpen(item.path);
                }}
              >
                {item.title}
              </a>
            )}
          </Fragment>
        );
      })}
    </nav>
  );
}

function isPlainLeftClick(event: {
  button: number;
  altKey: boolean;
  ctrlKey: boolean;
  metaKey: boolean;
  shiftKey: boolean;
}): boolean {
  return event.button === 0 && !event.altKey && !event.ctrlKey && !event.metaKey && !event.shiftKey;
}

function DocMiniRow({
  node,
  onOpen,
  actions
}: {
  node: Pick<PrdNode, "path" | "title" | "excerpt">;
  onOpen: () => void;
  actions?: ReactNode;
}) {
  return (
    <div className="mini-row">
      <button type="button" onClick={onOpen}>
        <span className="mini-title">{node.title}</span>
        <span className="mini-subtitle">{node.path}</span>
      </button>
      {actions ? <span className="mini-actions">{actions}</span> : null}
    </div>
  );
}

function JobBox({ job }: { job: CodexJob }) {
  const statusClass =
    job.status === "completed" ? "good" : job.status === "failed" ? "bad" : "warn";
  const log = job.events.map((event) => `[${event.stream}] ${event.text}`).join("\n");

  return (
    <div className="job-box">
      <div className="job-head">
        <span className={`status-pill ${statusClass}`}>
          {job.status === "running" ? <Loader2 className="spin" size={13} /> : null}
          {job.status}
        </span>
        <span className="doc-path">{job.action}</span>
      </div>
      {job.summary ? <div className="empty-state">{job.summary}</div> : null}
      <pre className="log-view">{log || "Waiting for output."}</pre>
    </div>
  );
}

function createChatThread(docPath: string, index: number): ChatThread {
  const now = new Date().toISOString();
  return {
    id: crypto.randomUUID(),
    title: `Chat ${index}`,
    docPath,
    messages: [],
    createdAt: now,
    updatedAt: now
  };
}

function parseSavedChatThreads(raw: string | null, docPath: string): ChatThread[] {
  if (!raw) {
    return [];
  }
  try {
    const parsed = JSON.parse(raw) as ChatThread[];
    if (!Array.isArray(parsed)) {
      return [];
    }
    return parsed.filter(
      (thread) =>
        thread &&
        thread.docPath === docPath &&
        typeof thread.id === "string" &&
        typeof thread.title === "string" &&
        Array.isArray(thread.messages)
    );
  } catch {
    return [];
  }
}

function titleForChat(thread: ChatThread, text: string): string {
  if (thread.messages.length > 0 && !/^Chat \d+$/.test(thread.title)) {
    return thread.title;
  }
  const clean = text.replace(/\s+/g, " ").trim();
  return clean.length > 46 ? `${clean.slice(0, 43)}...` : clean || thread.title;
}

function chatTextFromJob(job: CodexJob): string {
  if (job.summary.trim()) {
    return job.summary.trim();
  }

  const lastMeaningfulEvent = [...job.events]
    .reverse()
    .find((event) => event.stream !== "system" || event.text.includes("expired"));

  if (job.status === "running") {
    return lastMeaningfulEvent?.text ? `Working...\n\n${lastMeaningfulEvent.text}` : "Working...";
  }
  if (job.status === "failed") {
    return lastMeaningfulEvent?.text ?? "Codex job failed.";
  }
  return lastMeaningfulEvent?.text ?? "Completed.";
}

function buildBreadcrumb(
  graph: PrdGraph,
  mainPath: string,
  selectedPath: string,
  navigationParents: Record<string, string>
): Array<Pick<PrdNode, "path" | "title">> {
  const selectedNode = graph.nodeMap[selectedPath];
  if (!selectedNode) {
    return [];
  }
  if (!mainPath || selectedPath === mainPath) {
    return [selectedNode];
  }

  const rememberedPath = buildRememberedBreadcrumb(
    graph,
    mainPath,
    selectedPath,
    navigationParents
  );
  if (rememberedPath.length > 0) {
    return rememberedPath;
  }

  const firstReachablePath = findFirstPathFromMain(graph, mainPath, selectedPath);
  if (firstReachablePath.length > 0) {
    return firstReachablePath;
  }

  return [selectedNode];
}

function buildRememberedBreadcrumb(
  graph: PrdGraph,
  mainPath: string,
  selectedPath: string,
  navigationParents: Record<string, string>
): Array<Pick<PrdNode, "path" | "title">> {
  const paths: string[] = [selectedPath];
  const seen = new Set(paths);
  let cursor = selectedPath;

  while (navigationParents[cursor]) {
    const parent = navigationParents[cursor];
    if (seen.has(parent) || !graph.nodeMap[parent]) {
      return [];
    }
    paths.unshift(parent);
    if (parent === mainPath) {
      return paths.map((path) => graph.nodeMap[path]).filter(Boolean);
    }
    seen.add(parent);
    cursor = parent;
  }

  return [];
}

function findFirstPathFromMain(
  graph: PrdGraph,
  mainPath: string,
  selectedPath: string
): Array<Pick<PrdNode, "path" | "title">> {
  if (!graph.nodeMap[mainPath] || !graph.nodeMap[selectedPath]) {
    return [];
  }

  const queue: string[][] = [[mainPath]];
  const seen = new Set([mainPath]);

  while (queue.length > 0) {
    const pathChain = queue.shift()!;
    const currentPath = pathChain[pathChain.length - 1];
    if (currentPath === selectedPath) {
      return pathChain.map((path) => graph.nodeMap[path]).filter(Boolean);
    }

    const node = graph.nodeMap[currentPath];
    if (!node) {
      continue;
    }

    for (const linkedPath of linkedDocPaths(node)) {
      if (seen.has(linkedPath) || !graph.nodeMap[linkedPath]) {
        continue;
      }
      seen.add(linkedPath);
      queue.push([...pathChain, linkedPath]);
    }
  }

  return [];
}

function pickMainCandidate(graph: PrdGraph): string {
  return (
    graph.nodes.find((node) => /(^|\/)(main|index|prd)\.md$/i.test(node.path))?.path ??
    graph.nodes[0]?.path ??
    ""
  );
}

function mainStorageKey(settings: ExplorerSettings): string {
  return `prd-explorer:main:${settings.repoRoot}:${settings.prdDir}`;
}

function chatStorageKey(settings: ExplorerSettings, docPath: string): string {
  return `prd-explorer:chats:${settings.repoRoot}:${settings.prdDir}:${docPath}`;
}

function chatDraftStorageKey(settings: ExplorerSettings, docPath: string, chatId: string): string {
  return `prd-explorer:chat-draft:${settings.repoRoot}:${settings.prdDir}:${docPath}:${chatId}`;
}

function filenameFromContentDisposition(header: string | null): string | null {
  if (!header) {
    return null;
  }
  const encoded = /filename\*=UTF-8''([^;]+)/i.exec(header)?.[1];
  if (encoded) {
    return decodeSafe(encoded);
  }
  return /filename="([^"]+)"/i.exec(header)?.[1] ?? /filename=([^;]+)/i.exec(header)?.[1] ?? null;
}

function readableDocUrl(path: string, anchor?: string | null): string {
  const encodedPath = encodeURIComponent(path).replace(/%2F/gi, "/");
  const encodedAnchor = anchor ? `#${encodeURIComponent(anchor)}` : "";
  return `?doc=${encodedPath}${encodedAnchor}`;
}

function assetUrl(path: string): string {
  return `/api/asset/file/${path
    .split("/")
    .filter(Boolean)
    .map((part) => encodeURIComponent(part))
    .join("/")}`;
}

function embeddableAssetKind(path: string): "html" | "image" | null {
  const extension = extensionForPath(path);
  if (extension === "html" || extension === "htm") {
    return "html";
  }
  if (["png", "jpg", "jpeg", "gif", "webp", "svg"].includes(extension)) {
    return "image";
  }
  return null;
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

function computeReachable(graph: PrdGraph, rootPath: string): Set<string> {
  const seen = new Set<string>();
  const queue = [rootPath];
  while (queue.length) {
    const current = queue.shift()!;
    if (seen.has(current)) {
      continue;
    }
    seen.add(current);
    const node = graph.nodeMap[current];
    if (!node) {
      continue;
    }
    for (const path of linkedDocPaths(node)) {
      if (!seen.has(path)) {
        queue.push(path);
      }
    }
  }
  return seen;
}

function resolveClientLink(
  currentPath: string,
  href: string,
  graph: PrdGraph | null
):
  | { kind: "doc"; path: string; anchor?: string }
  | { kind: "external"; href: string }
  | { kind: "asset"; path: string; anchor?: string }
  | { kind: "broken"; reason: string } {
  const trimmed = href.trim();
  if (/^(https?:|mailto:|tel:)/i.test(trimmed)) {
    return { kind: "external", href: trimmed };
  }

  const hashIndex = trimmed.indexOf("#");
  const rawPath = hashIndex === -1 ? trimmed : trimmed.slice(0, hashIndex);
  const anchor = hashIndex === -1 ? undefined : decodeSafe(trimmed.slice(hashIndex + 1));
  if (!rawPath) {
    return { kind: "doc", path: currentPath, anchor };
  }

  const currentDir = dirname(currentPath);
  const candidate = rawPath.startsWith("/")
    ? normalizePath(rawPath.slice(1))
    : normalizePath(`${currentDir}/${decodeSafe(rawPath)}`);
  const candidates = candidate.endsWith(".md")
    ? [candidate]
    : [`${candidate}.md`, `${candidate}/index.md`, candidate];
  const match = candidates.find((path) => graph?.nodeMap[path]);
  if (match) {
    return { kind: "doc", path: match, anchor };
  }
  const extension = extensionForPath(candidate);
  if (extension && extension !== "md") {
    return { kind: "asset", path: candidate, anchor };
  }
  return { kind: "broken", reason: "Markdown target is not indexed." };
}

function dirname(input: string): string {
  const index = input.lastIndexOf("/");
  return index === -1 ? "." : input.slice(0, index);
}

function normalizePath(input: string): string {
  const parts: string[] = [];
  for (const part of input.replace(/\\/g, "/").split("/")) {
    if (!part || part === ".") {
      continue;
    }
    if (part === "..") {
      parts.pop();
      continue;
    }
    parts.push(part);
  }
  return parts.join("/");
}

function extensionForPath(input: string): string {
  const last = input.split("/").pop() ?? "";
  const dotIndex = last.lastIndexOf(".");
  return dotIndex === -1 ? "" : last.slice(dotIndex + 1).toLowerCase();
}

function cleanHref(raw: string): string {
  const trimmed = raw.trim();
  const angle = trimmed.match(/^<([^>]+)>$/)?.[1] ?? trimmed;
  const titleIndex = angle.search(/\s+["']/);
  return titleIndex === -1 ? angle : angle.slice(0, titleIndex);
}

function decodeSafe(input: string): string {
  try {
    return decodeURIComponent(input);
  } catch {
    return input;
  }
}

function slugify(text: string, used: Map<string, number>): string {
  const base =
    text
      .toLowerCase()
      .trim()
      .replace(/[`*_~[\]()]/g, "")
      .replace(/[^\p{Letter}\p{Number}\s-]/gu, "")
      .replace(/\s+/g, "-")
      .replace(/-+/g, "-")
      .replace(/^-|-$/g, "") || "section";
  const count = used.get(base) ?? 0;
  used.set(base, count + 1);
  return count === 0 ? base : `${base}-${count}`;
}
