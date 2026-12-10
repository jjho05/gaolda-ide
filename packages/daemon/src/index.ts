#!/usr/bin/env node
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { buildEnrichedPath } from "@gaolda/orchestrator";
import {
  type DaemonServerOptions,
  DaemonStartupAbortedError,
  createDaemonServer,
} from "./server.js";

export * from "./auth.js";
export * from "./db.js";
export * from "./hardware-profiler.js";
export * from "./lifecycle.js";
export * from "./model-store.js";
export * from "./project-registry.js";
export * from "./server.js";

function parseDaemonCliArgs(argv: string[]): DaemonServerOptions {
  const opts: DaemonServerOptions = {};
  const allowedOrigins: string[] = [];

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    const next = argv[i + 1];
    if (arg === "--run-dir" && next) {
      opts.runDir = next;
      i++;
    } else if (arg === "--db-path" && next) {
      opts.dbPath = next;
      i++;
    } else if (arg === "--allowed-origin" && next) {
      allowedOrigins.push(next);
      i++;
    }
  }

  if (!opts.dbPath && process.env.GAOLDA_DB_PATH?.trim()) {
    opts.dbPath = process.env.GAOLDA_DB_PATH.trim();
  }
  if (allowedOrigins.length > 0) {
    opts.allowedOrigins = allowedOrigins;
  } else if (process.env.GAOLDA_ALLOWED_ORIGINS?.trim()) {
    opts.allowedOrigins = process.env.GAOLDA_ALLOWED_ORIGINS.split(",")
      .map((s) => s.trim())
      .filter(Boolean);
  }

  return opts;
}

export function isMatchingEntrypointPath(
  argPath: string,
  selfPath: string,
  platform: NodeJS.Platform = process.platform,
): boolean {
  const normalize = (value: string): string => {
    if (platform !== "win32") {
      return value;
    }
    let clean = value;
    if (clean.startsWith("\\\\?\\UNC\\")) {
      clean = `\\\\${clean.slice("\\\\?\\UNC\\".length)}`;
    } else if (clean.startsWith("\\\\?\\")) {
      clean = clean.slice("\\\\?\\".length);
    }
    return clean.toLowerCase();
  };
  return normalize(argPath) === normalize(selfPath);
}

function isMainEntrypoint(): boolean {
  const arg1 = process.argv[1];
  if (!arg1) {
    return false;
  }
  try {
    const resolvedArg = fs.realpathSync(path.resolve(arg1));
    const resolvedSelf = fs.realpathSync(fileURLToPath(import.meta.url));
    return isMatchingEntrypointPath(resolvedArg, resolvedSelf);
  } catch {
    return false;
  }
}

async function runCliDaemon(): Promise<void> {
  // Enrich PATH early so GUI desktop launches (macOS Finder/Spotlight, Linux desktop entries,
  // Windows shortcuts) propagate user CLI directories to DSH, Theia extensions, and PTY sessions.
  process.env.PATH = buildEnrichedPath(process.env.PATH);
  const opts = parseDaemonCliArgs(process.argv.slice(2));
  const server = createDaemonServer(opts);
  let stoppingBySignal = false;

  const handleSignal = () => {
    stoppingBySignal = true;
    void server.stop().catch(() => {
      process.exitCode = 1;
    });
  };

  const handleFatal = (kind: string, err: unknown) => {
    console.error(
      `[gaolda-daemon] ${kind}:`,
      err instanceof Error ? (err.stack ?? err.message) : err,
    );
    if (stoppingBySignal) {
      return;
    }
    stoppingBySignal = true;
    void server
      .stop()
      .catch(() => undefined)
      .finally(() => {
        process.exit(1);
      });
  };

  process.once("SIGINT", handleSignal);
  process.once("SIGTERM", handleSignal);
  process.once("SIGHUP", handleSignal);
  process.once("uncaughtException", (err) => handleFatal("uncaughtException", err));
  process.once("unhandledRejection", (reason) => handleFatal("unhandledRejection", reason));

  try {
    await server.start();
  } catch (err) {
    if (stoppingBySignal && err instanceof DaemonStartupAbortedError) {
      return;
    }
    throw err;
  }
}

if (isMainEntrypoint()) {
  runCliDaemon().catch((err) => {
    console.error(err instanceof Error ? err.message : String(err));
    process.exit(1);
  });
}
