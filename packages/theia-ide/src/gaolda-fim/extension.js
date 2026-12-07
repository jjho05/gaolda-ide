const fs = require("node:fs");
const http = require("node:http");
const os = require("node:os");
const path = require("node:path");

const LOOPBACK_HOSTS = new Set(["127.0.0.1", "localhost", "::1"]);
const DEBOUNCE_MS = 160;
const REQUEST_TIMEOUT_MS = 4500;
const MAX_PREFIX_CHARS = 2400;
const MAX_SUFFIX_CHARS = 800;

function resolveRunDir() {
  const override = process.env.GAOLDA_RUN_DIR;
  if (typeof override === "string" && override.trim().length > 0) {
    return override.trim();
  }
  return path.join(os.homedir(), ".gaolda", "run");
}

function readDaemonConnection() {
  try {
    const raw = fs.readFileSync(path.join(resolveRunDir(), "daemon.json"), "utf8");
    const parsed = JSON.parse(raw);
    if (
      !parsed ||
      typeof parsed.host !== "string" ||
      !LOOPBACK_HOSTS.has(parsed.host.toLowerCase()) ||
      typeof parsed.port !== "number" ||
      typeof parsed.token !== "string" ||
      parsed.token.length < 32
    ) {
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

function sendDaemonRpcFireAndForget(conn, method, params) {
  try {
    const body = JSON.stringify({
      jsonrpc: "2.0",
      id: Date.now(),
      method,
      params,
    });
    const req = http.request({
      hostname: conn.host,
      port: conn.port,
      path: "/rpc",
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "Content-Length": Buffer.byteLength(body),
        Authorization: `Bearer ${conn.token}`,
      },
      timeout: 2000,
    });
    req.on("error", () => {});
    req.on("timeout", () => req.destroy());
    req.write(body);
    req.end();
  } catch {
    // non-fatal bridge sync
  }
}

function requestFimCompletion(conn, params, signal) {
  return new Promise((resolve) => {
    if (signal.aborted) {
      resolve(null);
      return;
    }

    const body = JSON.stringify({
      jsonrpc: "2.0",
      id: Date.now(),
      method: "cursor.fim",
      params,
    });

    const req = http.request(
      {
        hostname: conn.host,
        port: conn.port,
        path: "/rpc",
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "Content-Length": Buffer.byteLength(body),
          Authorization: `Bearer ${conn.token}`,
        },
        timeout: REQUEST_TIMEOUT_MS,
      },
      (res) => {
        const chunks = [];
        res.on("data", (chunk) => chunks.push(chunk));
        res.on("end", () => {
          try {
            const parsed = JSON.parse(Buffer.concat(chunks).toString("utf8"));
            const completion = parsed?.result?.completion;
            if (typeof completion === "string" && completion.length > 0) {
              resolve(completion);
            } else {
              resolve(null);
            }
          } catch {
            resolve(null);
          }
        });
      },
    );

    const onAbort = () => {
      req.destroy();
      resolve(null);
    };
    signal.addEventListener("abort", onAbort, { once: true });

    req.on("timeout", () => {
      req.destroy();
      resolve(null);
    });
    req.on("error", () => {
      resolve(null);
    });

    req.write(body);
    req.end();
  });
}

const { analyzeDocumentText } = require("./diagnostics.js");

const COLORED_TERMINAL_ENV = {
  PYTHON_COLORS: "1",
  FORCE_COLOR: "1",
  CLICOLOR_FORCE: "1",
  TERM: "xterm-256color",
};

function resolveColoredTerminalOptions(name, cwd, platform = process.platform) {
  const options = {
    name,
    env: { ...COLORED_TERMINAL_ENV },
    ...(cwd ? { cwd } : {}),
  };
  if (platform === "win32") {
    const winPsPath = "C:\\WINDOWS\\System32\\WindowsPowerShell\\v1.0\\powershell.exe";
    options.shellPath = fs.existsSync(winPsPath) ? winPsPath : "powershell.exe";
    options.shellArgs = ["-NoLogo"];
  }
  return options;
}

function quoteShellArg(arg, platform = process.platform) {
  if (platform === "win32") {
    return `"${String(arg).replaceAll('"', '""')}"`;
  }
  return `'${String(arg).replaceAll("'", "'\\''")}'`;
}

function buildRunCommandForFile(filePath, platform = process.platform) {
  const ext = path.extname(filePath).toLowerCase();
  const qFile = quoteShellArg(filePath, platform);
  const isWin = platform === "win32";
  const outBin = quoteShellArg(
    path.join(os.tmpdir(), `gaolda-run-${path.basename(filePath, ext)}${isWin ? ".exe" : ""}`),
    platform,
  );

  switch (ext) {
    case ".js":
    case ".mjs":
    case ".cjs":
    case ".jsx":
      return `node ${qFile}`;
    case ".ts":
    case ".mts":
    case ".cts":
    case ".tsx":
      return `node --experimental-strip-types ${qFile}`;
    case ".py":
      return `${isWin ? "python" : "python3"} ${qFile}`;
    case ".sh":
    case ".bash":
      return `bash ${qFile}`;
    case ".zsh":
      return `zsh ${qFile}`;
    case ".ps1":
      return isWin ? `powershell -ExecutionPolicy Bypass -File ${qFile}` : `pwsh -File ${qFile}`;
    case ".rb":
      return `ruby ${qFile}`;
    case ".go":
      return `go run ${qFile}`;
    case ".php":
      return `php ${qFile}`;
    case ".dart":
      return `dart run ${qFile}`;
    case ".swift":
      return `swift ${qFile}`;
    case ".r":
      return `Rscript ${qFile}`;
    case ".lua":
      return `lua ${qFile}`;
    case ".pl":
      return `perl ${qFile}`;
    case ".rs":
      return `rustc ${qFile} -o ${outBin} && ${outBin}`;
    case ".c":
      return `cc ${qFile} -o ${outBin} && ${outBin}`;
    case ".cpp":
    case ".cc":
    case ".cxx":
      return `c++ -std=c++17 ${qFile} -o ${outBin} && ${outBin}`;
    case ".java":
      return `java ${qFile}`;
    default:
      return null;
  }
}

function resolveRunCommand(filePath, platform = process.platform) {
  const ext = path.extname(filePath).toLowerCase();
  const quoted = `"${filePath.replaceAll('"', '\\"')}"`;
  const runners = {
    ".py": platform === "win32" ? `python ${quoted}` : `python3 ${quoted}`,
    ".js": `node ${quoted}`,
    ".mjs": `node ${quoted}`,
    ".cjs": `node ${quoted}`,
    ".ts": `node ${quoted}`,
    ".mts": `node ${quoted}`,
    ".ps1": `powershell -ExecutionPolicy Bypass -File ${quoted}`,
    ".sh": `bash ${quoted}`,
  };
  return runners[ext] ?? null;
}

function normalizeLineEndings(text) {
  return typeof text === "string" ? text.replace(/\r\n/g, "\n") : "";
}

function evaluateDiskReloadAction(opts) {
  const diskNorm = normalizeLineEndings(opts.diskText);
  const lastDiskNorm = normalizeLineEndings(opts.lastDiskText);
  const bufferNorm = normalizeLineEndings(opts.bufferText);

  if (diskNorm === lastDiskNorm) {
    return { action: "none", nextLastDiskText: opts.lastDiskText };
  }
  if (bufferNorm === diskNorm) {
    return { action: "none", nextLastDiskText: opts.diskText };
  }
  return { action: "sync", nextLastDiskText: opts.diskText };
}

function activate(context) {
  // Dynamically require vscode inside activate so unit tests can import helper functions outside Theia
  const vscode = require("vscode");
  let enabled = true;
  let pendingTimer = null;
  let activeAbort = null;
  let runnerTerminal = null;

  const toggleCmd = vscode.commands.registerCommand("gaolda.fim.toggle", () => {
    enabled = !enabled;
    vscode.window.setStatusBarMessage(
      enabled ? "Gaolda Tab FIM: Enabled" : "Gaolda Tab FIM: Paused",
      2500,
    );
  });

  const runFileCmd = vscode.commands.registerCommand("gaolda.runActiveFile", async (uriArg) => {
    const editor =
      vscode.window.activeTextEditor ||
      (Array.isArray(vscode.window.visibleTextEditors)
        ? vscode.window.visibleTextEditors.find((ed) => ed?.document?.uri?.scheme === "file")
        : undefined);
    const resolvedArgUri =
      uriArg && typeof uriArg === "object" && (uriArg.fsPath || uriArg.path)
        ? uriArg
        : typeof uriArg === "string" && uriArg.startsWith("file:")
          ? vscode.Uri.parse(uriArg)
          : null;
    const targetUri = resolvedArgUri || editor?.document?.uri;
    const filePath = targetUri?.fsPath || (targetUri?.scheme === "file" ? targetUri.path : "");
    if (!targetUri || targetUri.scheme !== "file" || !filePath) {
      vscode.window.showWarningMessage("Gaolda Run: Open or save a file on disk before running.");
      return;
    }
    if (
      editor &&
      editor.document.uri.toString() === targetUri.toString() &&
      editor.document.isDirty
    ) {
      await editor.document.save();
    }
    const command = buildRunCommandForFile(filePath);
    if (!command) {
      vscode.window.showWarningMessage(
        `Gaolda Run: No built-in runner for "${path.extname(filePath) || path.basename(filePath)}". Run it from the integrated terminal.`,
      );
      return;
    }

    const cwd = vscode.workspace.workspaceFolders?.[0]?.uri?.fsPath || path.dirname(filePath);
    vscode.window.setStatusBarMessage(`Gaolda Run: ${path.basename(filePath)}`, 3500);

    // Reuse our dedicated Gaolda Run terminal if still alive
    const existing =
      runnerTerminal && vscode.window.terminals.includes(runnerTerminal)
        ? runnerTerminal
        : vscode.window.terminals.find((term) => term.name === "Gaolda Run") || null;

    const terminal =
      existing || vscode.window.createTerminal(resolveColoredTerminalOptions("Gaolda Run", cwd));
    runnerTerminal = terminal;
    terminal.show(false);
    if (!existing) {
      // Wait for freshly spawned shell PTY to finish initializing before sending the first command
      await Promise.race([
        Promise.resolve(terminal.processId).catch(() => undefined),
        new Promise((r) => setTimeout(r, 1200)),
      ]);
      await new Promise((r) => setTimeout(r, 650));
    }
    terminal.sendText(command, true);
  });

  const debugFileCmd = vscode.commands.registerCommand("gaolda.debugActiveFile", async () => {
    try {
      await vscode.commands.executeCommand("workbench.action.debug.start");
    } catch {
      try {
        await vscode.commands.executeCommand("workbench.view.debug");
      } catch {
        vscode.window.showInformationMessage(
          "Gaolda Debug: Configure a launch.json or install a debugger extension from Open VSX.",
        );
      }
    }
  });

  const runTaskCmd = vscode.commands.registerCommand("gaolda.runTask", async () => {
    try {
      await vscode.commands.executeCommand("workbench.action.tasks.runTask");
    } catch {
      vscode.window.showInformationMessage(
        "Gaolda Tasks: No tasks.json or package.json scripts detected in this workspace.",
      );
    }
  });

  const newTerminalCmd = vscode.commands.registerCommand("gaolda.newTerminal", () => {
    const editorPath = vscode.window.activeTextEditor?.document?.uri?.fsPath;
    const cwd =
      vscode.workspace.workspaceFolders?.[0]?.uri?.fsPath ||
      (editorPath ? path.dirname(editorPath) : undefined);
    const term = vscode.window.createTerminal(resolveColoredTerminalOptions("Terminal", cwd));
    term.show(false);
  });

  const openTerminalCmd = vscode.commands.registerCommand("gaolda.openTerminal", () => {
    const activeDoc = vscode.window.activeTextEditor?.document;
    const cwd =
      activeDoc && activeDoc.uri.scheme === "file"
        ? path.dirname(activeDoc.uri.fsPath)
        : vscode.workspace.workspaceFolders?.[0]?.uri.fsPath;
    const terminal =
      vscode.window.activeTerminal ??
      vscode.window.createTerminal(resolveColoredTerminalOptions("Gaolda Terminal", cwd));
    terminal.show(false);
  });

  const terminalCloseSub = vscode.window.onDidCloseTerminal((closed) => {
    if (closed === runnerTerminal) {
      runnerTerminal = null;
    }
  });

  // Auto-open Explorer sidebar when a workspace folder is open so Theia never greets
  // users with an empty black canvas and collapsed file tree.
  if (vscode.workspace.workspaceFolders && vscode.workspace.workspaceFolders.length > 0) {
    setTimeout(() => {
      Promise.resolve(vscode.commands.executeCommand("workbench.view.explorer")).catch(() => {});
    }, 600);
  }

  const diagnosticCollection = vscode.languages.createDiagnosticCollection("gaolda-diagnostics");
  const diagTimers = new Map();
  const diagVersions = new Map();

  async function validateDocumentNow(document) {
    if (!document || (document.uri.scheme !== "file" && document.uri.scheme !== "untitled")) {
      return;
    }
    const uriKey = document.uri.toString();
    const version = (diagVersions.get(uriKey) ?? 0) + 1;
    diagVersions.set(uriKey, version);

    const rawIssues = await analyzeDocumentText({
      text: document.getText(),
      filePath: document.uri.fsPath || document.fileName || "",
      languageId: document.languageId || "",
    });
    if (diagVersions.get(uriKey) !== version) {
      return;
    }

    const diagnostics = rawIssues.map((issue) => {
      const startLine = Math.max(0, (issue.line || 1) - 1);
      const startCol = Math.max(0, issue.col || 0);
      const endLine = Math.max(startLine, (issue.endLine || issue.line || 1) - 1);
      const endCol = Math.max(
        endLine === startLine ? startCol + 1 : 0,
        issue.endCol || startCol + 1,
      );
      const range = new vscode.Range(startLine, startCol, endLine, endCol);
      const severity =
        issue.severity === "warning"
          ? vscode.DiagnosticSeverity.Warning
          : vscode.DiagnosticSeverity.Error;
      const diag = new vscode.Diagnostic(range, issue.message, severity);
      diag.source = "Gaolda";
      if (issue.code) {
        diag.code = issue.code;
      }
      return diag;
    });

    diagnosticCollection.set(document.uri, diagnostics);
  }

  function scheduleValidation(document, delayMs = 220) {
    if (!document || (document.uri.scheme !== "file" && document.uri.scheme !== "untitled")) {
      return;
    }
    const uriKey = document.uri.toString();
    const existingTimer = diagTimers.get(uriKey);
    if (existingTimer) {
      clearTimeout(existingTimer);
    }
    const timer = setTimeout(() => {
      diagTimers.delete(uriKey);
      void validateDocumentNow(document);
    }, delayMs);
    timer.unref?.();
    diagTimers.set(uriKey, timer);
  }

  const MAX_SYNC_BYTES = 2 * 1024 * 1024;
  const diskSnapshots = new Map();
  const syncingUris = new Set();

  function readDiskStatAndText(fsPath) {
    try {
      const stat = fs.statSync(fsPath);
      if (!stat.isFile() || stat.size > MAX_SYNC_BYTES) {
        return null;
      }
      return {
        mtimeMs: stat.mtimeMs,
        size: stat.size,
        text: fs.readFileSync(fsPath, "utf8"),
      };
    } catch {
      return null;
    }
  }

  function seedDiskSnapshot(doc) {
    if (!doc || doc.uri.scheme !== "file" || !doc.uri.fsPath) return;
    const uriKey = doc.uri.toString();
    if (diskSnapshots.has(uriKey)) return;
    const disk = readDiskStatAndText(doc.uri.fsPath);
    if (disk) {
      diskSnapshots.set(uriKey, disk);
    } else {
      diskSnapshots.set(uriKey, { mtimeMs: -1, size: -1, text: doc.getText() });
    }
  }

  function recordSelfSave(doc) {
    if (!doc || doc.uri.scheme !== "file" || !doc.uri.fsPath) return;
    const uriKey = doc.uri.toString();
    const disk = readDiskStatAndText(doc.uri.fsPath);
    if (disk) {
      diskSnapshots.set(uriKey, { mtimeMs: disk.mtimeMs, size: disk.size, text: doc.getText() });
    } else {
      diskSnapshots.set(uriKey, {
        mtimeMs: Date.now(),
        size: Buffer.byteLength(doc.getText(), "utf8"),
        text: doc.getText(),
      });
    }
  }

  for (const doc of vscode.workspace.textDocuments) {
    scheduleValidation(doc, 20);
  }

  const onOpenDoc = vscode.workspace.onDidOpenTextDocument((doc) => {
    seedDiskSnapshot(doc);
    scheduleValidation(doc, 20);
  });
  const onChangeDoc = vscode.workspace.onDidChangeTextDocument((ev) =>
    scheduleValidation(ev.document, 220),
  );
  const onSaveDoc = vscode.workspace.onDidSaveTextDocument((doc) => {
    recordSelfSave(doc);
    scheduleValidation(doc, 0);
  });
  const onCloseDoc = vscode.workspace.onDidCloseTextDocument((doc) => {
    const uriKey = doc.uri.toString();
    diskSnapshots.delete(uriKey);
    const existingTimer = diagTimers.get(uriKey);
    if (existingTimer) {
      clearTimeout(existingTimer);
      diagTimers.delete(uriKey);
    }
    diagnosticCollection.delete(doc.uri);
  });

  async function syncDocumentFromDiskIfChanged(doc) {
    if (!doc || doc.uri.scheme !== "file" || !doc.uri.fsPath) return;
    const uriKey = doc.uri.toString();
    if (syncingUris.has(uriKey)) return;

    let snap = diskSnapshots.get(uriKey);
    if (!snap) {
      seedDiskSnapshot(doc);
      snap = diskSnapshots.get(uriKey);
    }
    if (!snap) return;

    let stat;
    try {
      stat = fs.statSync(doc.uri.fsPath);
    } catch {
      return;
    }
    if (!stat.isFile() || stat.size > MAX_SYNC_BYTES) return;
    if (stat.mtimeMs === snap.mtimeMs && stat.size === snap.size) return;

    let diskText;
    try {
      diskText = fs.readFileSync(doc.uri.fsPath, "utf8");
    } catch {
      return;
    }

    const decision = evaluateDiskReloadAction({
      diskText,
      lastDiskText: snap.text,
      bufferText: doc.getText(),
    });
    diskSnapshots.set(uriKey, {
      mtimeMs: stat.mtimeMs,
      size: stat.size,
      text: decision.nextLastDiskText,
    });
    if (decision.action !== "sync") {
      return;
    }
    // Preserve unsaved user edits (`●`) instead of silently overwriting the dirty buffer.
    if (doc.isDirty) {
      return;
    }

    syncingUris.add(uriKey);
    try {
      const isActive = vscode.window.activeTextEditor?.document.uri.toString() === uriKey;
      if (isActive) {
        await vscode.commands.executeCommand("workbench.action.files.revert");
      } else {
        const lastLine = Math.max(0, doc.lineCount - 1);
        const lastCol = doc.lineAt(lastLine).text.length;
        const fullRange = new vscode.Range(0, 0, lastLine, lastCol);
        const edit = new vscode.WorkspaceEdit();
        edit.replace(doc.uri, fullRange, diskText);
        const applied = await vscode.workspace.applyEdit(edit);
        if (applied && doc.isDirty) {
          await doc.save();
        }
      }
      recordSelfSave(doc);
      scheduleValidation(doc, 0);
    } catch {
      // Ignore transient edit/revert errors if tab closes mid-sync
    } finally {
      syncingUris.delete(uriKey);
    }
  }

  async function syncAllOpenDocuments() {
    for (const doc of vscode.workspace.textDocuments) {
      await syncDocumentFromDiskIfChanged(doc);
    }
  }

  for (const doc of vscode.workspace.textDocuments) {
    seedDiskSnapshot(doc);
  }

  const fsWatcher = vscode.workspace.createFileSystemWatcher("**/*");
  const onWatchChange = fsWatcher.onDidChange((uri) => {
    const doc = vscode.workspace.textDocuments.find((d) => d.uri.toString() === uri.toString());
    if (doc) {
      void syncDocumentFromDiskIfChanged(doc);
    }
  });
  const onWatchCreate = fsWatcher.onDidCreate((uri) => {
    const doc = vscode.workspace.textDocuments.find((d) => d.uri.toString() === uri.toString());
    if (doc) {
      void syncDocumentFromDiskIfChanged(doc);
    }
  });
  const onActiveEditorChange = vscode.window.onDidChangeActiveTextEditor((editor) => {
    if (editor?.document) {
      void syncDocumentFromDiskIfChanged(editor.document);
    }
  });
  const onWindowFocusChange = vscode.window.onDidChangeWindowState((state) => {
    if (state.focused) {
      void syncAllOpenDocuments();
    }
  });
  const diskPollTimer = setInterval(() => {
    void syncAllOpenDocuments();
  }, 2500);
  diskPollTimer.unref?.();
  const diskPollDisposable = new vscode.Disposable(() => clearInterval(diskPollTimer));

  const provider = {
    provideInlineCompletionItems(document, position, _ctx, token) {
      if (!enabled || token.isCancellationRequested) {
        return null;
      }
      if (document.uri.scheme !== "file" && document.uri.scheme !== "untitled") {
        return null;
      }

      if (pendingTimer) {
        clearTimeout(pendingTimer);
        pendingTimer = null;
      }
      if (activeAbort) {
        activeAbort.abort();
        activeAbort = null;
      }

      return new Promise((resolve) => {
        const abortController = new AbortController();
        activeAbort = abortController;

        const cancelSub = token.onCancellationRequested(() => {
          if (pendingTimer) {
            clearTimeout(pendingTimer);
            pendingTimer = null;
          }
          abortController.abort();
          resolve(null);
        });

        pendingTimer = setTimeout(async () => {
          pendingTimer = null;
          try {
            if (token.isCancellationRequested || abortController.signal.aborted) {
              resolve(null);
              return;
            }
            const conn = readDaemonConnection();
            if (!conn) {
              resolve(null);
              return;
            }

            const fullText = document.getText();
            const offset = document.offsetAt(position);
            const prefix = fullText.slice(Math.max(0, offset - MAX_PREFIX_CHARS), offset);
            const suffix = fullText.slice(offset, offset + MAX_SUFFIX_CHARS);
            if (prefix.trim().length === 0) {
              resolve(null);
              return;
            }

            const completion = await requestFimCompletion(
              conn,
              {
                documentId: document.uri.toString(),
                prefix,
                suffix,
                language: document.languageId || "plaintext",
                filePath: document.uri.fsPath || document.fileName,
                maxTokens: 96,
                debounceMs: 0,
              },
              abortController.signal,
            );

            if (!completion || token.isCancellationRequested) {
              resolve(null);
              return;
            }

            const item = new vscode.InlineCompletionItem(
              completion,
              new vscode.Range(position, position),
            );
            resolve(new vscode.InlineCompletionList([item]));
          } catch {
            resolve(null);
          } finally {
            cancelSub.dispose();
          }
        }, DEBOUNCE_MS);
      });
    },
  };

  const reg = vscode.languages.registerInlineCompletionItemProvider({ pattern: "**" }, provider);

  // Editor Context Bridge: sync active file path + selected line range to gaolda-daemon
  // so Cmd+Alt+K / Cmd+Alt+I pre-fills the exact file & selection without manual typing.
  let ctxTimer = null;
  const syncEditorContext = (editor) => {
    if (ctxTimer) clearTimeout(ctxTimer);
    ctxTimer = setTimeout(() => {
      ctxTimer = null;
      const conn = readDaemonConnection();
      if (!conn) return;
      if (!editor || !editor.document || editor.document.uri.scheme !== "file") {
        return;
      }
      const fsPath = editor.document.uri.fsPath || editor.document.fileName;
      const rootFolder = vscode.workspace.workspaceFolders?.[0]?.uri?.fsPath;
      const relPath =
        rootFolder && fsPath.startsWith(rootFolder)
          ? path.relative(rootFolder, fsPath).replaceAll("\\", "/")
          : fsPath;
      const sel = editor.selection;
      const startLine = sel ? sel.start.line + 1 : 1;
      const endLine = sel ? Math.max(startLine, sel.end.line + 1) : startLine;
      const selectedText =
        sel && !sel.isEmpty ? editor.document.getText(sel).slice(0, 16000) : null;
      sendDaemonRpcFireAndForget(conn, "cursor.setEditorContext", {
        filePath: relPath,
        startLine,
        endLine,
        selectedText,
      });
    }, 250);
  };

  const activeEditorSub = vscode.window.onDidChangeActiveTextEditor((editor) =>
    syncEditorContext(editor),
  );
  const selectionSub = vscode.window.onDidChangeTextEditorSelection((ev) =>
    syncEditorContext(ev.textEditor),
  );
  if (vscode.window.activeTextEditor) {
    syncEditorContext(vscode.window.activeTextEditor);
  }

  context.subscriptions.push(
    toggleCmd,
    runFileCmd,
    debugFileCmd,
    runTaskCmd,
    newTerminalCmd,
    openTerminalCmd,
    terminalCloseSub,
    reg,
    activeEditorSub,
    selectionSub,
    diagnosticCollection,
    onOpenDoc,
    onChangeDoc,
    onSaveDoc,
    onCloseDoc,
    fsWatcher,
    onWatchChange,
    onWatchCreate,
    onActiveEditorChange,
    onWindowFocusChange,
    diskPollDisposable,
  );
}

function deactivate() {}

module.exports = {
  activate,
  deactivate,
  buildRunCommandForFile,
  evaluateDiskReloadAction,
  readDaemonConnection,
  requestFimCompletion,
  resolveColoredTerminalOptions,
  resolveRunCommand,
};
