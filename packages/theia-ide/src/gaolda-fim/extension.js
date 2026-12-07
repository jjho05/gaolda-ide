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
      existing ||
      vscode.window.createTerminal({
        name: "Gaolda Run",
        cwd,
      });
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
    const term = vscode.window.createTerminal({
      name: "Terminal",
      ...(cwd ? { cwd } : {}),
    });
    term.show(false);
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
    terminalCloseSub,
    reg,
    activeEditorSub,
    selectionSub,
  );
}

function deactivate() {}

module.exports = {
  activate,
  deactivate,
  readDaemonConnection,
  requestFimCompletion,
  buildRunCommandForFile,
};
