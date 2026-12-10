#!/usr/bin/env node
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { runCli } from "./commands.js";

export {
  GaoldaRpcClient,
  type GaoldaRpcClientOptions,
  GaoldaRpcError,
  type GaoldaRpcErrorOptions,
  type RpcMethodResultMap,
} from "./client.js";
export { CLI_USAGE, type CliDeps, type CliResult, runCli } from "./commands.js";

function normalizeEntrypointPath(value: string): string {
  if (process.platform !== "win32") {
    return value;
  }
  let clean = value;
  if (clean.startsWith("\\\\?\\UNC\\")) {
    clean = `\\\\${clean.slice("\\\\?\\UNC\\".length)}`;
  } else if (clean.startsWith("\\\\?\\")) {
    clean = clean.slice("\\\\?\\".length);
  }
  return clean.toLowerCase();
}

function isMainEntrypoint(): boolean {
  const arg1 = process.argv[1];
  if (!arg1) {
    return false;
  }
  try {
    const resolvedArg = fs.realpathSync(path.resolve(arg1));
    const resolvedSelf = fs.realpathSync(fileURLToPath(import.meta.url));
    return normalizeEntrypointPath(resolvedArg) === normalizeEntrypointPath(resolvedSelf);
  } catch {
    return false;
  }
}

if (isMainEntrypoint()) {
  runCli(process.argv.slice(2))
    .then((result) => {
      if (result.stdout) {
        process.stdout.write(result.stdout);
      }
      if (result.stderr) {
        process.stderr.write(result.stderr);
      }
      process.exitCode = result.exitCode;
    })
    .catch((err) => {
      process.stderr.write(`${err instanceof Error ? err.message : String(err)}\n`);
      process.exitCode = 1;
    });
}
