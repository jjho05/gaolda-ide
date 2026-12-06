import { type ChildProcess, spawn } from "node:child_process";
import fs from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import {
  type BrowserCandidate,
  BrowserCandidateSchema,
  type BrowserConsoleEntry,
  BrowserConsoleEntrySchema,
  type BrowserDomSnapshot,
  BrowserDomSnapshotSchema,
  type BrowserId,
  type BrowserLaunchParams,
  BrowserLaunchParamsSchema,
  type BrowserNetworkEntry,
  BrowserNetworkEntrySchema,
  type BrowserPreviewStatus,
  BrowserPreviewStatusSchema,
  type BrowserScreenshot,
  BrowserScreenshotSchema,
} from "@gaolda/contracts";

const DEFAULT_DEV_PORTS = [3000, 3001, 4173, 4200, 5173, 5174, 8000, 8080, 8888] as const;
const MAX_RING_BUFFER = 200;

export class BrowserNotInstalledError extends Error {
  constructor() {
    super(
      "No system Chromium-based browser (Chrome, Edge, Brave, or Chromium) was found. Install one to use Browser Preview On-Demand.",
    );
    this.name = "BrowserNotInstalledError";
  }
}

export class BrowserOfflineBlockedError extends Error {
  constructor(url: string) {
    super(
      `Offline Mode is active: Browser Preview only allows localhost/127.0.0.1 URLs (blocked "${url}").`,
    );
    this.name = "BrowserOfflineBlockedError";
  }
}

export function isLoopbackPreviewUrl(rawUrl: string): boolean {
  const trimmed = rawUrl.trim();
  if (trimmed === "about:blank") return true;
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return false;
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    return false;
  }
  const host = parsed.hostname.toLowerCase();
  return host === "127.0.0.1" || host === "localhost" || host === "::1" || host === "[::1]";
}

export function extractLocalPortsFromText(text: string): number[] {
  const found = new Set<number>();
  const re = /https?:\/\/(?:localhost|127\.0\.0\.1|\[::1\]):(\d{2,5})/gi;
  for (const match of text.matchAll(re)) {
    const port = Number(match[1]);
    if (Number.isInteger(port) && port >= 1 && port <= 65535) {
      found.add(port);
    }
  }
  return [...found].sort((a, b) => a - b);
}

function probeTcpPort(port: number, timeoutMs = 120): Promise<boolean> {
  return new Promise((resolve) => {
    const sock = net.connect({ host: "127.0.0.1", port });
    let done = false;
    const finish = (open: boolean) => {
      if (done) return;
      done = true;
      sock.destroy();
      resolve(open);
    };
    sock.setTimeout(timeoutMs, () => finish(false));
    sock.once("connect", () => finish(true));
    sock.once("error", () => finish(false));
  });
}

export async function detectListeningLocalPorts(
  candidatePorts: readonly number[] = DEFAULT_DEV_PORTS,
): Promise<number[]> {
  const unique = [...new Set(candidatePorts)].filter(
    (p) => Number.isInteger(p) && p > 0 && p <= 65535,
  );
  const checks = await Promise.all(unique.map(async (p) => ((await probeTcpPort(p)) ? p : null)));
  return checks.filter((p): p is number => p !== null).sort((a, b) => a - b);
}

function findExecutableInPath(names: readonly string[], pathEnv: string): string | null {
  const dirs = pathEnv.split(path.delimiter).filter(Boolean);
  for (const dir of dirs) {
    for (const name of names) {
      const candidate = path.join(dir, name);
      try {
        const st = fs.statSync(candidate);
        if (st.isFile()) return candidate;
      } catch {
        // continue
      }
    }
  }
  return null;
}

export interface DiscoverBrowsersOptions {
  platform?: NodeJS.Platform;
  pathEnv?: string;
  extraPaths?: Partial<Record<BrowserId, string[]>>;
}

/**
 * Discovers system-installed Chromium-based browsers (Chrome, Edge, Brave, Chromium)
 * without bundling a 250 MB Chromium binary.
 */
export function discoverSystemBrowsers(opts: DiscoverBrowsersOptions = {}): BrowserCandidate[] {
  const platform = opts.platform ?? process.platform;
  const pathEnv = opts.pathEnv ?? process.env.PATH ?? "";

  const definitions: Array<{
    id: BrowserId;
    name: string;
    fixedPaths: string[];
    pathBinaries: string[];
  }> = [
    {
      id: "chrome",
      name: "Google Chrome",
      fixedPaths:
        platform === "darwin"
          ? ["/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"]
          : platform === "win32"
            ? [
                "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe",
                "C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe",
              ]
            : ["/usr/bin/google-chrome", "/usr/bin/google-chrome-stable"],
      pathBinaries:
        platform === "win32" ? ["chrome.exe"] : ["google-chrome", "google-chrome-stable"],
    },
    {
      id: "edge",
      name: "Microsoft Edge",
      fixedPaths:
        platform === "darwin"
          ? ["/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge"]
          : platform === "win32"
            ? [
                "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe",
                "C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe",
              ]
            : ["/usr/bin/microsoft-edge", "/usr/bin/microsoft-edge-stable"],
      pathBinaries:
        platform === "win32" ? ["msedge.exe"] : ["microsoft-edge", "microsoft-edge-stable"],
    },
    {
      id: "brave",
      name: "Brave Browser",
      fixedPaths:
        platform === "darwin"
          ? ["/Applications/Brave Browser.app/Contents/MacOS/Brave Browser"]
          : platform === "win32"
            ? ["C:\\Program Files\\BraveSoftware\\Brave-Browser\\Application\\brave.exe"]
            : ["/usr/bin/brave-browser", "/usr/bin/brave"],
      pathBinaries: platform === "win32" ? ["brave.exe"] : ["brave-browser", "brave"],
    },
    {
      id: "chromium",
      name: "Chromium",
      fixedPaths:
        platform === "darwin"
          ? ["/Applications/Chromium.app/Contents/MacOS/Chromium"]
          : platform === "win32"
            ? ["C:\\Program Files\\Chromium\\Application\\chrome.exe"]
            : ["/usr/bin/chromium", "/usr/bin/chromium-browser"],
      pathBinaries: platform === "win32" ? ["chromium.exe"] : ["chromium", "chromium-browser"],
    },
  ];

  return definitions.map((def) => {
    const candidates = [...(opts.extraPaths?.[def.id] ?? []), ...def.fixedPaths];
    let found: string | null = null;
    for (const p of candidates) {
      try {
        if (fs.existsSync(p) && fs.statSync(p).isFile()) {
          found = p;
          break;
        }
      } catch {
        // ignore
      }
    }
    if (!found) {
      found = findExecutableInPath(def.pathBinaries, pathEnv);
    }
    return BrowserCandidateSchema.parse({
      id: def.id,
      name: def.name,
      executablePath: found,
      available: found !== null,
    });
  });
}

function allocatePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.unref();
    srv.on("error", reject);
    srv.listen(0, "127.0.0.1", () => {
      const addr = srv.address();
      if (!addr || typeof addr === "string" || addr.port <= 0) {
        srv.close(() => reject(new Error("Failed to allocate CDP port")));
        return;
      }
      const { port } = addr;
      srv.close((err) => (err ? reject(err) : resolve(port)));
    });
  });
}

export interface CdpClientTransport {
  send(method: string, params?: Record<string, unknown>): Promise<Record<string, unknown>>;
  onEvent(listener: (method: string, params: Record<string, unknown>) => void): () => void;
  close(): Promise<void>;
}

async function connectNativeCdpWebSocket(wsUrl: string): Promise<CdpClientTransport> {
  const ws = new WebSocket(wsUrl);
  let nextId = 1;
  const pending = new Map<
    number,
    { resolve: (v: Record<string, unknown>) => void; reject: (err: Error) => void }
  >();
  const eventListeners = new Set<(method: string, params: Record<string, unknown>) => void>();

  await new Promise<void>((resolve, reject) => {
    const onOpen = () => {
      ws.removeEventListener("error", onError);
      resolve();
    };
    const onError = () => {
      ws.removeEventListener("open", onOpen);
      reject(new Error(`Failed to connect to CDP WebSocket at ${wsUrl}`));
    };
    ws.addEventListener("open", onOpen, { once: true });
    ws.addEventListener("error", onError, { once: true });
  });

  ws.addEventListener("message", (evt) => {
    try {
      const parsed = JSON.parse(String(evt.data)) as {
        id?: number;
        result?: Record<string, unknown>;
        error?: { message?: string };
        method?: string;
        params?: Record<string, unknown>;
      };
      if (typeof parsed.id === "number") {
        const entry = pending.get(parsed.id);
        if (entry) {
          pending.delete(parsed.id);
          if (parsed.error) {
            entry.reject(new Error(parsed.error.message ?? "CDP command failed"));
          } else {
            entry.resolve(parsed.result ?? {});
          }
        }
      } else if (typeof parsed.method === "string") {
        for (const listener of eventListeners) {
          listener(parsed.method, parsed.params ?? {});
        }
      }
    } catch {
      // ignore malformed frame
    }
  });

  ws.addEventListener("close", () => {
    for (const entry of pending.values()) {
      entry.reject(new Error("CDP connection closed"));
    }
    pending.clear();
  });

  return {
    send(method: string, params: Record<string, unknown> = {}): Promise<Record<string, unknown>> {
      return new Promise((resolve, reject) => {
        if (ws.readyState !== WebSocket.OPEN) {
          reject(new Error("CDP WebSocket is not open"));
          return;
        }
        const id = nextId++;
        pending.set(id, { resolve, reject });
        ws.send(JSON.stringify({ id, method, params }));
      });
    },
    onEvent(listener) {
      eventListeners.add(listener);
      return () => {
        eventListeners.delete(listener);
      };
    },
    async close(): Promise<void> {
      try {
        ws.close();
      } catch {
        // ignore
      }
    },
  };
}

export interface BrowserPreviewControllerOptions {
  discoverBrowsers?: () => BrowserCandidate[];
  isOfflineMode?: () => boolean;
  onStatusChange?: (status: BrowserPreviewStatus) => void;
  onConsoleEntry?: (entry: BrowserConsoleEntry) => void;
  onNetworkEntry?: (entry: BrowserNetworkEntry) => void;
  /** Optional test double for spawning + connecting CDP without requiring Chrome installed on CI. */
  launchAdapter?: (opts: {
    candidate: BrowserCandidate;
    cdpPort: number;
    headless: boolean;
    initialUrl: string;
  }) => Promise<{ pid: number; cdp: CdpClientTransport; kill: () => Promise<void> }>;
}

/**
 * On-demand Browser Preview controller using native Chrome DevTools Protocol (CDP)
 * over the user's system Chrome / Edge / Brave / Chromium (0 MB RAM at rest).
 */
export class BrowserPreviewController {
  private readonly discoverBrowsersFn: () => BrowserCandidate[];
  private readonly isOfflineMode: () => boolean;
  private readonly onStatusChange?: (status: BrowserPreviewStatus) => void;
  private readonly onConsoleEntry?: (entry: BrowserConsoleEntry) => void;
  private readonly onNetworkEntry?: (entry: BrowserNetworkEntry) => void;
  private readonly launchAdapter?: BrowserPreviewControllerOptions["launchAdapter"];

  private currentStatus: BrowserPreviewStatus = BrowserPreviewStatusSchema.parse({
    state: "stopped",
  });
  private cdp: CdpClientTransport | null = null;
  private killBrowser: (() => Promise<void>) | null = null;
  private unsubscribeCdp: (() => void) | null = null;
  private consoleLogs: BrowserConsoleEntry[] = [];
  private networkLogs: BrowserNetworkEntry[] = [];

  constructor(opts: BrowserPreviewControllerOptions = {}) {
    this.discoverBrowsersFn = opts.discoverBrowsers ?? (() => discoverSystemBrowsers());
    this.isOfflineMode = opts.isOfflineMode ?? (() => false);
    if (opts.onStatusChange) this.onStatusChange = opts.onStatusChange;
    if (opts.onConsoleEntry) this.onConsoleEntry = opts.onConsoleEntry;
    if (opts.onNetworkEntry) this.onNetworkEntry = opts.onNetworkEntry;
    if (opts.launchAdapter) this.launchAdapter = opts.launchAdapter;
  }

  discover(): BrowserCandidate[] {
    return this.discoverBrowsersFn();
  }

  status(): BrowserPreviewStatus {
    return BrowserPreviewStatusSchema.parse(this.currentStatus);
  }

  consoleEntries(): BrowserConsoleEntry[] {
    return [...this.consoleLogs];
  }

  networkEntries(): BrowserNetworkEntry[] {
    return [...this.networkLogs];
  }

  async detectLocalPorts(extraTerminalText?: string): Promise<number[]> {
    const probed = await detectListeningLocalPorts();
    const fromText = extraTerminalText ? extractLocalPortsFromText(extraTerminalText) : [];
    const merged = [...new Set([...probed, ...fromText])].sort((a, b) => a - b);
    this.updateStatus({ ...this.currentStatus, detectedLocalPorts: merged });
    return merged;
  }

  async launch(rawParams: Partial<BrowserLaunchParams> = {}): Promise<BrowserPreviewStatus> {
    const params = BrowserLaunchParamsSchema.parse(rawParams);
    const initialUrl = params.url ?? "about:blank";
    if (this.isOfflineMode() && !isLoopbackPreviewUrl(initialUrl)) {
      throw new BrowserOfflineBlockedError(initialUrl);
    }

    if (this.currentStatus.state === "running" && this.cdp) {
      if (params.url && params.url !== this.currentStatus.activeUrl) {
        return this.navigate(params.url);
      }
      return this.status();
    }

    await this.stop();

    const candidates = this.discoverBrowsersFn();
    const chosen = params.browserId
      ? candidates.find((c) => c.id === params.browserId && c.available)
      : candidates.find((c) => c.available);

    if (!chosen || !chosen.executablePath) {
      throw new BrowserNotInstalledError();
    }

    const maxAttempts = this.launchAdapter ? 1 : 3;
    let lastErr: unknown;

    for (let attempt = 1; attempt <= maxAttempts; attempt++) {
      const cdpPort = await allocatePort();
      this.updateStatus({
        state: "starting",
        browserId: chosen.id,
        browserName: chosen.name,
        executablePath: chosen.executablePath,
        pid: null,
        cdpPort,
        activeUrl: initialUrl,
        pageTitle: null,
        detectedLocalPorts: this.currentStatus.detectedLocalPorts,
      });

      try {
        const launched = this.launchAdapter
          ? await this.launchAdapter({
              candidate: chosen,
              cdpPort,
              headless: params.headless,
              initialUrl,
            })
          : await this.spawnSystemBrowser(
              chosen.executablePath,
              cdpPort,
              params.headless,
              initialUrl,
            );

        this.cdp = launched.cdp;
        this.killBrowser = launched.kill;
        this.consoleLogs = [];
        this.networkLogs = [];

        this.unsubscribeCdp = this.cdp.onEvent((method, eventParams) => {
          this.handleCdpEvent(method, eventParams);
        });

        await Promise.allSettled([
          this.cdp.send("Page.enable"),
          this.cdp.send("Runtime.enable"),
          this.cdp.send("Network.enable"),
          this.cdp.send("Log.enable"),
        ]);

        if (initialUrl !== "about:blank") {
          await this.cdp.send("Page.navigate", { url: initialUrl });
        }

        const detectedLocalPorts = await detectListeningLocalPorts().catch(() => []);
        this.updateStatus({
          state: "running",
          browserId: chosen.id,
          browserName: chosen.name,
          executablePath: chosen.executablePath,
          pid: launched.pid,
          cdpPort,
          activeUrl: initialUrl,
          pageTitle: null,
          detectedLocalPorts,
        });

        return this.status();
      } catch (err) {
        lastErr = err;
        await this.stop();
        const msg = err instanceof Error ? err.message : String(err);
        const isPortRace =
          /EADDRINUSE|address already in use|Timed out waiting for CDP|exited early/i.test(msg);
        if (!isPortRace || attempt >= maxAttempts) {
          throw err;
        }
      }
    }

    throw lastErr instanceof Error ? lastErr : new Error(String(lastErr));
  }

  async navigate(url: string): Promise<BrowserPreviewStatus> {
    if (this.isOfflineMode() && !isLoopbackPreviewUrl(url)) {
      throw new BrowserOfflineBlockedError(url);
    }
    if (!this.cdp || this.currentStatus.state !== "running") {
      return this.launch({ url });
    }
    await this.cdp.send("Page.navigate", { url });
    this.updateStatus({ ...this.currentStatus, activeUrl: url });
    return this.status();
  }

  private async sendWithPageRetry(
    method: string,
    params: Record<string, unknown> = {},
  ): Promise<Record<string, unknown>> {
    if (!this.cdp || this.currentStatus.state !== "running") {
      throw new Error("Browser Preview is not running. Launch it first.");
    }
    let lastErr: unknown;
    for (let attempt = 0; attempt < 3; attempt++) {
      try {
        return await this.cdp.send(method, params);
      } catch (err) {
        lastErr = err;
        const msg = err instanceof Error ? err.message : String(err);
        if (!/not attached to an active page/i.test(msg) || attempt === 2) {
          throw err;
        }
        await new Promise((r) => setTimeout(r, 150));
        await this.cdp.send("Page.enable").catch(() => undefined);
      }
    }
    throw lastErr;
  }

  async screenshot(): Promise<BrowserScreenshot> {
    const result = await this.sendWithPageRetry("Page.captureScreenshot", { format: "png" });
    const data = typeof result.data === "string" ? result.data : "";
    if (!data) {
      throw new Error("Browser returned empty PNG screenshot.");
    }
    return BrowserScreenshotSchema.parse({
      mimeType: "image/png",
      base64Data: data,
      url: this.currentStatus.activeUrl ?? "about:blank",
      capturedAt: new Date().toISOString(),
    });
  }

  async domSnapshot(): Promise<BrowserDomSnapshot> {
    const expression = `JSON.stringify({
      url: location.href,
      title: document.title || "",
      elementCount: document.querySelectorAll("*").length,
      headings: Array.from(document.querySelectorAll("h1,h2,h3")).slice(0, 20).map((el) => (el.textContent || "").trim()).filter(Boolean),
      textExcerpt: (document.body?.innerText || "").trim().slice(0, 1000)
    })`;
    const res = await this.sendWithPageRetry("Runtime.evaluate", {
      expression,
      returnByValue: true,
    });
    const rawVal = (res.result as { value?: unknown } | undefined)?.value;
    const parsed =
      typeof rawVal === "string"
        ? (JSON.parse(rawVal) as Partial<BrowserDomSnapshot>)
        : ((rawVal ?? {}) as Partial<BrowserDomSnapshot>);
    const snapshot = BrowserDomSnapshotSchema.parse({
      url: parsed.url ?? this.currentStatus.activeUrl ?? "about:blank",
      title: parsed.title ?? "",
      elementCount: typeof parsed.elementCount === "number" ? parsed.elementCount : 0,
      headings: Array.isArray(parsed.headings) ? parsed.headings : [],
      textExcerpt: typeof parsed.textExcerpt === "string" ? parsed.textExcerpt : "",
      capturedAt: new Date().toISOString(),
    });
    if (snapshot.title) {
      this.updateStatus({ ...this.currentStatus, pageTitle: snapshot.title });
    }
    return snapshot;
  }

  /**
   * Revokes an active non-loopback preview session when Offline Mode is turned on live.
   */
  async revokeRemoteIfOffline(): Promise<boolean> {
    if (!this.isOfflineMode()) {
      return false;
    }
    if (
      this.currentStatus.state !== "stopped" &&
      this.currentStatus.activeUrl &&
      !isLoopbackPreviewUrl(this.currentStatus.activeUrl)
    ) {
      await this.stop();
      return true;
    }
    return false;
  }

  async stop(): Promise<BrowserPreviewStatus> {
    this.unsubscribeCdp?.();
    this.unsubscribeCdp = null;

    const activeCdp = this.cdp;
    this.cdp = null;
    if (activeCdp) {
      await activeCdp.close().catch(() => undefined);
    }

    const activeKill = this.killBrowser;
    this.killBrowser = null;
    if (activeKill) {
      await activeKill().catch(() => undefined);
    }

    this.updateStatus({
      state: "stopped",
      browserId: null,
      browserName: null,
      executablePath: null,
      pid: null,
      cdpPort: null,
      activeUrl: null,
      pageTitle: null,
      detectedLocalPorts: this.currentStatus.detectedLocalPorts,
    });

    return this.status();
  }

  private handleCdpEvent(method: string, params: Record<string, unknown>): void {
    const now = new Date().toISOString();
    if (method === "Runtime.consoleAPICalled") {
      const rawType = String(params.type ?? "log").toLowerCase();
      const level =
        rawType === "warning" || rawType === "warn"
          ? "warn"
          : rawType === "error"
            ? "error"
            : rawType === "info"
              ? "info"
              : rawType === "debug"
                ? "debug"
                : "log";
      const args = Array.isArray(params.args)
        ? (params.args as Array<{ value?: unknown; description?: string }>)
        : [];
      const text = args
        .map((a) => (a.value !== undefined ? String(a.value) : (a.description ?? "")))
        .filter(Boolean)
        .join(" ");
      const entry = BrowserConsoleEntrySchema.parse({ timestamp: now, level, text });
      this.pushConsole(entry);
    } else if (method === "Log.entryAdded") {
      const rawEntry = (params.entry ?? {}) as { level?: string; text?: string };
      const level =
        rawEntry.level === "error"
          ? "error"
          : rawEntry.level === "warning"
            ? "warn"
            : rawEntry.level === "info"
              ? "info"
              : "log";
      const entry = BrowserConsoleEntrySchema.parse({
        timestamp: now,
        level,
        text: String(rawEntry.text ?? ""),
      });
      this.pushConsole(entry);
    } else if (method === "Network.requestWillBeSent") {
      const requestId = String(params.requestId ?? `req-${Date.now()}`);
      const req = (params.request ?? {}) as { method?: string; url?: string };
      const entry = BrowserNetworkEntrySchema.parse({
        timestamp: now,
        requestId,
        method: String(req.method ?? "GET"),
        url: String(req.url ?? ""),
        status: null,
        resourceType: String(params.type ?? "other"),
        failed: false,
      });
      this.pushNetwork(entry);
    } else if (method === "Network.responseReceived") {
      const requestId = String(params.requestId ?? "");
      const res = (params.response ?? {}) as { status?: number };
      const existing = this.networkLogs.find((n) => n.requestId === requestId);
      if (existing && typeof res.status === "number") {
        existing.status = res.status;
        existing.failed = res.status >= 400;
        this.onNetworkEntry?.(existing);
      }
    } else if (method === "Network.loadingFailed") {
      const requestId = String(params.requestId ?? "");
      const existing = this.networkLogs.find((n) => n.requestId === requestId);
      if (existing) {
        existing.failed = true;
        this.onNetworkEntry?.(existing);
      }
    }
  }

  private pushConsole(entry: BrowserConsoleEntry): void {
    this.consoleLogs.push(entry);
    if (this.consoleLogs.length > MAX_RING_BUFFER) {
      this.consoleLogs.shift();
    }
    this.onConsoleEntry?.(entry);
  }

  private pushNetwork(entry: BrowserNetworkEntry): void {
    this.networkLogs.push(entry);
    if (this.networkLogs.length > MAX_RING_BUFFER) {
      this.networkLogs.shift();
    }
    this.onNetworkEntry?.(entry);
  }

  private updateStatus(next: BrowserPreviewStatus): void {
    this.currentStatus = BrowserPreviewStatusSchema.parse(next);
    this.onStatusChange?.(this.currentStatus);
  }

  private async spawnSystemBrowser(
    executablePath: string,
    cdpPort: number,
    headless: boolean,
    _initialUrl: string,
  ): Promise<{ pid: number; cdp: CdpClientTransport; kill: () => Promise<void> }> {
    const profileDir = fs.mkdtempSync(path.join(os.tmpdir(), "gaolda-browser-"));
    const isWindows = process.platform === "win32";
    // Start on about:blank so Page.enable attaches cleanly before launch() executes a single Page.navigate,
    // avoiding a race where initial CLI navigation swaps the active renderer mid-attach.
    const args = [
      ...(headless ? ["--headless=new"] : []),
      `--remote-debugging-port=${cdpPort}`,
      "--remote-debugging-address=127.0.0.1",
      `--user-data-dir=${profileDir}`,
      "--no-first-run",
      "--no-default-browser-check",
      "--disable-background-networking",
      "--disable-sync",
      "--metrics-recording-only",
      "about:blank",
    ];

    const child: ChildProcess = spawn(executablePath, args, {
      detached: !isWindows,
      stdio: "ignore",
      windowsHide: true,
    });

    const pid = child.pid ?? 0;
    const cleanupProfile = () => {
      try {
        fs.rmSync(profileDir, { recursive: true, force: true, maxRetries: 6, retryDelay: 40 });
      } catch {
        // best effort
      }
    };

    const kill = async (): Promise<void> => {
      if (pid > 0) {
        if (isWindows) {
          await new Promise<void>((resolve) => {
            const killer = spawn("taskkill", ["/pid", String(pid), "/T", "/F"], {
              stdio: "ignore",
              windowsHide: true,
            });
            killer.once("exit", () => resolve());
            killer.once("error", () => resolve());
          });
        } else {
          try {
            process.kill(-pid, "SIGTERM");
          } catch {
            try {
              child.kill("SIGTERM");
            } catch {
              // already dead
            }
          }
          await new Promise((r) => setTimeout(r, 150));
          try {
            process.kill(-pid, "SIGKILL");
          } catch {
            // already dead
          }
        }
      }
      cleanupProfile();
    };

    // Wait up to 8s for CDP /json/list endpoint on 127.0.0.1:<cdpPort>
    const deadline = Date.now() + 8_000;
    let wsDebuggerUrl: string | null = null;
    while (Date.now() < deadline) {
      if (child.exitCode !== null) {
        await kill();
        throw new Error(`System browser exited early (code=${child.exitCode})`);
      }
      try {
        const res = await fetch(`http://127.0.0.1:${cdpPort}/json/list`, {
          signal: AbortSignal.timeout(400),
        });
        if (res.ok) {
          const targets = (await res.json()) as Array<{
            type?: string;
            webSocketDebuggerUrl?: string;
          }>;
          const page = targets.find((t) => t.type === "page" && t.webSocketDebuggerUrl);
          if (page?.webSocketDebuggerUrl) {
            wsDebuggerUrl = page.webSocketDebuggerUrl;
            break;
          }
        }
      } catch {
        // retry
      }
      await new Promise((r) => setTimeout(r, 80));
    }

    if (!wsDebuggerUrl) {
      await kill();
      throw new Error(`Timed out waiting for CDP on 127.0.0.1:${cdpPort}`);
    }

    const cdp = await connectNativeCdpWebSocket(wsDebuggerUrl);
    for (let attempt = 0; attempt < 10; attempt++) {
      try {
        await cdp.send("Page.enable");
        break;
      } catch {
        if (attempt === 9) break;
        await new Promise((r) => setTimeout(r, 60));
      }
    }
    return { pid, cdp, kill };
  }
}
