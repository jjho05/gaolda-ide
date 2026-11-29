import { execFile as nodeExecFile } from "node:child_process";
import { createHash } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { KeychainUnavailableError } from "./errors.js";

const DEFAULT_SERVICE_NAME = "gaolda-ide";
const DEFAULT_KEYCHAIN_TIMEOUT_MS = 10_000;
const MAX_ACCOUNT_LENGTH = 256;

// biome-ignore lint/suspicious/noControlCharactersInRegex: Reject control chars in account names.
const CONTROL_CHAR_REGEX = /[\u0000-\u001f\u007f]/;

/**
 * Options forwarded to the injectable `execFile` runner for OS Keychain operations.
 */
export interface KeychainExecFileOptions {
  stdin?: string;
  timeoutMs?: number;
}

/**
 * Normalized outcome from executing an OS Keychain binary without shell interpolation.
 */
export interface KeychainExecFileResult {
  stdout: string;
  stderr: string;
  exitCode?: number;
  errorCode?: string;
}

/**
 * Injectable process execution signature (no shell interpolation, `execFile` semantics).
 */
export type KeychainExecFile = (
  file: string,
  args: readonly string[],
  options?: KeychainExecFileOptions,
) => Promise<KeychainExecFileResult>;

/**
 * Explicit opt-in fallback store configuration for isolated tests or headless CI.
 * Never enabled by default so secrets never silently degrade to plaintext files.
 */
export type KeychainFallbackOption =
  | { mode: "memory"; initialSecrets?: Record<string, string> }
  | { mode: "file"; filePath: string; onlyOnUnavailable?: boolean };

/**
 * Configuration options for `KeychainSecretStore`.
 */
export interface KeychainSecretStoreOptions {
  serviceName?: string;
  platform?: NodeJS.Platform;
  windowsVaultDir?: string;
  timeoutMs?: number;
  execFile?: KeychainExecFile;
  fallback?: KeychainFallbackOption;
}

/**
 * Returns a non-reversible masked suffix hint for safe display in UI and SQLite metadata.
 * Short secrets (<= 4 chars) never expose any characters.
 */
export function maskApiKey(secret: string): string {
  if (secret.length === 0) {
    return "";
  }
  if (secret.length <= 4) {
    return "****";
  }
  if (secret.length <= 8) {
    return `...${secret.slice(-2)}`;
  }
  return `...${secret.slice(-4)}`;
}

function validateServiceName(serviceName: string): string {
  if (
    typeof serviceName !== "string" ||
    serviceName.trim().length === 0 ||
    CONTROL_CHAR_REGEX.test(serviceName)
  ) {
    throw new RangeError("Keychain serviceName must be a non-empty string without control chars");
  }
  return serviceName.trim();
}

function validateAccountName(account: string): string {
  if (
    typeof account !== "string" ||
    account.length === 0 ||
    account.length > MAX_ACCOUNT_LENGTH ||
    CONTROL_CHAR_REGEX.test(account)
  ) {
    throw new RangeError(
      "Keychain account name must be 1..256 chars and free of control characters",
    );
  }
  return account;
}

function validateSecretValue(secret: string): string {
  if (typeof secret !== "string" || secret.length === 0) {
    throw new RangeError("Secret value must be a non-empty string");
  }
  if (secret.includes("\0")) {
    throw new RangeError("Secret value must not contain NUL bytes");
  }
  return secret;
}

function sanitizeErrorOutput(text: string, secretToRedact?: string): string {
  const redacted = secretToRedact ? text.replaceAll(secretToRedact, "[REDACTED]") : text;
  return redacted.trim();
}

function resolveDefaultWindowsVaultDir(): string {
  const localAppData =
    process.env.LOCALAPPDATA && process.env.LOCALAPPDATA.trim().length > 0
      ? process.env.LOCALAPPDATA
      : path.join(os.homedir(), "AppData", "Local");
  return path.join(localAppData, "Gaolda", "keychain");
}

function resolveWindowsSecretFilePath(
  windowsVaultDir: string,
  serviceName: string,
  account: string,
): string {
  const digest = createHash("sha256").update(`${serviceName}\0${account}`, "utf8").digest("hex");
  return path.join(windowsVaultDir, `${digest}.dpapi`);
}

const WINDOWS_DPAPI_SET_SCRIPT =
  "& { param([string]$PathB64) $ErrorActionPreference = 'Stop'; Add-Type -AssemblyName System.Security; [Console]::InputEncoding = [System.Text.Encoding]::UTF8; $Path = [System.Text.Encoding]::UTF8.GetString([Convert]::FromBase64String($PathB64)); $raw = [Console]::In.ReadToEnd(); $bytes = [System.Text.Encoding]::UTF8.GetBytes($raw); $enc = [System.Security.Cryptography.ProtectedData]::Protect($bytes, $null, [System.Security.Cryptography.DataProtectionScope]::CurrentUser); $dir = [System.IO.Path]::GetDirectoryName($Path); if ($dir) { [System.IO.Directory]::CreateDirectory($dir) | Out-Null }; [System.IO.File]::WriteAllBytes($Path, $enc) }";

const WINDOWS_DPAPI_GET_SCRIPT =
  "& { param([string]$PathB64) $ErrorActionPreference = 'Stop'; $Path = [System.Text.Encoding]::UTF8.GetString([Convert]::FromBase64String($PathB64)); if (-not (Test-Path -LiteralPath $Path)) { exit 3 }; Add-Type -AssemblyName System.Security; [Console]::OutputEncoding = [System.Text.Encoding]::UTF8; $enc = [System.IO.File]::ReadAllBytes($Path); $bytes = [System.Security.Cryptography.ProtectedData]::Unprotect($enc, $null, [System.Security.Cryptography.DataProtectionScope]::CurrentUser); [Console]::Out.Write([System.Text.Encoding]::UTF8.GetString($bytes)) }";

const WINDOWS_DPAPI_DELETE_SCRIPT =
  "& { param([string]$PathB64) $ErrorActionPreference = 'Stop'; $Path = [System.Text.Encoding]::UTF8.GetString([Convert]::FromBase64String($PathB64)); if (-not (Test-Path -LiteralPath $Path)) { exit 3 }; Remove-Item -LiteralPath $Path -Force }";

function createDefaultExecFile(timeoutMs: number): KeychainExecFile {
  return (file, args, options) => {
    return new Promise((resolve) => {
      const child = nodeExecFile(
        file,
        [...args],
        {
          encoding: "utf8",
          windowsHide: true,
          timeout: options?.timeoutMs ?? timeoutMs,
          maxBuffer: 1024 * 1024,
        },
        (err, stdout, stderr) => {
          if (err) {
            const errWithCode = err as NodeJS.ErrnoException & { status?: unknown };
            const exitCode =
              typeof errWithCode.code === "number"
                ? errWithCode.code
                : typeof errWithCode.status === "number"
                  ? errWithCode.status
                  : 1;
            const errorCode = typeof errWithCode.code === "string" ? errWithCode.code : undefined;
            resolve({
              stdout: stdout ?? "",
              stderr: stderr ?? err.message,
              exitCode,
              errorCode,
            });
            return;
          }
          resolve({
            stdout: stdout ?? "",
            stderr: stderr ?? "",
            exitCode: 0,
          });
        },
      );

      if (child.stdin) {
        if (options?.stdin !== undefined) {
          child.stdin.end(options.stdin, "utf8");
        } else {
          child.stdin.end();
        }
      }
    });
  };
}

function readOwnerOnlyFileVault(filePath: string): Record<string, string> {
  if (!fs.existsSync(filePath)) {
    return {};
  }
  if (process.platform !== "win32") {
    const mode = fs.statSync(filePath).mode & 0o777;
    if ((mode & 0o077) !== 0) {
      throw new KeychainUnavailableError(
        `Fallback vault "${filePath}" has unsafe permissions (${mode.toString(8)}); expected 0600`,
      );
    }
  }
  const raw = fs.readFileSync(filePath, "utf8");
  const decoded: unknown = JSON.parse(raw);
  if (!decoded || typeof decoded !== "object" || Array.isArray(decoded)) {
    throw new Error(`Invalid fallback vault format in "${filePath}"`);
  }
  const out: Record<string, string> = {};
  for (const [key, value] of Object.entries(decoded)) {
    if (typeof value === "string") {
      out[key] = value;
    }
  }
  return out;
}

function writeOwnerOnlyFileVault(filePath: string, data: Record<string, string>): void {
  const dir = path.dirname(filePath);
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  const tempPath = `${filePath}.tmp-${process.pid}-${Date.now()}`;
  try {
    fs.writeFileSync(tempPath, `${JSON.stringify(data, null, 2)}\n`, {
      encoding: "utf8",
      mode: 0o600,
    });
    if (process.platform !== "win32") {
      fs.chmodSync(tempPath, 0o600);
    }
    fs.renameSync(tempPath, filePath);
    if (process.platform !== "win32") {
      fs.chmodSync(filePath, 0o600);
    }
  } catch (err) {
    fs.rmSync(tempPath, { force: true });
    throw err;
  }
}

/**
 * Cross-OS secret store backed by macOS `security`, Linux `secret-tool`, and Windows PowerShell DPAPI
 * invoked strictly via `execFile` (zero shell interpolation).
 */
function quoteSecurityArg(value: string): string {
  return `"${value.replace(/\\/g, "\\\\").replace(/"/g, '\\"')}"`;
}

export class KeychainSecretStore {
  private readonly serviceName: string;
  private readonly platform: NodeJS.Platform;
  private readonly windowsVaultDir: string;
  private readonly timeoutMs: number;
  private readonly execFile: KeychainExecFile;
  private readonly fallback: KeychainFallbackOption | undefined;
  private readonly memoryVault: Map<string, string> | null;

  constructor(opts: KeychainSecretStoreOptions = {}) {
    this.serviceName = validateServiceName(opts.serviceName ?? DEFAULT_SERVICE_NAME);
    this.platform = opts.platform ?? process.platform;
    this.windowsVaultDir = opts.windowsVaultDir ?? resolveDefaultWindowsVaultDir();
    this.timeoutMs = opts.timeoutMs ?? DEFAULT_KEYCHAIN_TIMEOUT_MS;
    if (!Number.isFinite(this.timeoutMs) || this.timeoutMs <= 0) {
      throw new RangeError(
        `timeoutMs must be a positive finite number, received ${String(this.timeoutMs)}`,
      );
    }
    this.execFile = opts.execFile ?? createDefaultExecFile(this.timeoutMs);
    this.fallback = opts.fallback;
    this.memoryVault =
      opts.fallback?.mode === "memory"
        ? new Map<string, string>(Object.entries(opts.fallback.initialSecrets ?? {}))
        : null;
  }

  /**
   * Stores or updates a secret in the OS Keychain (or explicitly configured fallback).
   */
  async setSecret(account: string, secret: string): Promise<void> {
    const validAccount = validateAccountName(account);
    const validSecret = validateSecretValue(secret);

    if (this.fallback?.mode === "memory" && this.memoryVault) {
      this.memoryVault.set(validAccount, validSecret);
      return;
    }
    if (this.fallback?.mode === "file" && !this.fallback.onlyOnUnavailable) {
      const vault = readOwnerOnlyFileVault(this.fallback.filePath);
      vault[validAccount] = validSecret;
      writeOwnerOnlyFileVault(this.fallback.filePath, vault);
      return;
    }

    try {
      await this.setOsSecret(validAccount, validSecret);
    } catch (err) {
      if (err instanceof KeychainUnavailableError && this.fallback?.mode === "file") {
        const vault = readOwnerOnlyFileVault(this.fallback.filePath);
        vault[validAccount] = validSecret;
        writeOwnerOnlyFileVault(this.fallback.filePath, vault);
        return;
      }
      throw err;
    }
  }

  /**
   * Retrieves a secret from the OS Keychain, returning `null` when no entry exists.
   */
  async getSecret(account: string): Promise<string | null> {
    const validAccount = validateAccountName(account);

    if (this.fallback?.mode === "memory" && this.memoryVault) {
      return this.memoryVault.get(validAccount) ?? null;
    }
    if (this.fallback?.mode === "file" && !this.fallback.onlyOnUnavailable) {
      const vault = readOwnerOnlyFileVault(this.fallback.filePath);
      return vault[validAccount] ?? null;
    }

    try {
      return await this.getOsSecret(validAccount);
    } catch (err) {
      if (err instanceof KeychainUnavailableError && this.fallback?.mode === "file") {
        const vault = readOwnerOnlyFileVault(this.fallback.filePath);
        return vault[validAccount] ?? null;
      }
      throw err;
    }
  }

  /**
   * Deletes an existing secret entry from the OS Keychain.
   */
  async deleteSecret(account: string): Promise<boolean> {
    const validAccount = validateAccountName(account);

    if (this.fallback?.mode === "memory" && this.memoryVault) {
      return this.memoryVault.delete(validAccount);
    }
    if (this.fallback?.mode === "file" && !this.fallback.onlyOnUnavailable) {
      const vault = readOwnerOnlyFileVault(this.fallback.filePath);
      if (!(validAccount in vault)) return false;
      delete vault[validAccount];
      writeOwnerOnlyFileVault(this.fallback.filePath, vault);
      return true;
    }

    try {
      return await this.deleteOsSecret(validAccount);
    } catch (err) {
      if (err instanceof KeychainUnavailableError && this.fallback?.mode === "file") {
        const vault = readOwnerOnlyFileVault(this.fallback.filePath);
        if (!(validAccount in vault)) return false;
        delete vault[validAccount];
        writeOwnerOnlyFileVault(this.fallback.filePath, vault);
        return true;
      }
      throw err;
    }
  }

  /**
   * Returns `true` if a non-empty secret exists for `account`.
   */
  async hasSecret(account: string): Promise<boolean> {
    const value = await this.getSecret(account);
    return value !== null && value.length > 0;
  }

  private async runExec(
    file: string,
    args: readonly string[],
    stdin?: string,
  ): Promise<KeychainExecFileResult> {
    try {
      const result = await this.execFile(file, args, {
        ...(stdin !== undefined ? { stdin } : {}),
        timeoutMs: this.timeoutMs,
      });
      return {
        stdout: result.stdout ?? "",
        stderr: result.stderr ?? "",
        exitCode: result.exitCode ?? 0,
        errorCode: result.errorCode,
      };
    } catch (err) {
      const nodeErr = err as NodeJS.ErrnoException & { stderr?: string; status?: number };
      if (nodeErr.code === "ENOENT") {
        throw new KeychainUnavailableError(`Keychain tool "${file}" is not installed`, {
          cause: err,
        });
      }
      throw new KeychainUnavailableError(
        `Keychain tool "${file}" execution failed: ${sanitizeErrorOutput(nodeErr.stderr ?? nodeErr.message, stdin)}`,
        { cause: err },
      );
    }
  }

  private assertBackendResult(
    file: string,
    res: KeychainExecFileResult,
    action: string,
    secretToRedact?: string,
  ): void {
    if (res.errorCode === "ENOENT") {
      throw new KeychainUnavailableError(
        `OS Keychain command "${file}" is unavailable on this host`,
      );
    }
    if ((res.exitCode ?? 0) !== 0) {
      const detail = sanitizeErrorOutput(res.stderr, secretToRedact);
      throw new KeychainUnavailableError(
        `OS Keychain "${file}" failed during ${action} (exit=${res.exitCode ?? 1})${detail ? `: ${detail}` : ""}`,
      );
    }
  }

  private async setOsSecret(account: string, secret: string): Promise<void> {
    if (this.platform === "darwin") {
      const secretHex = Buffer.from(secret, "utf8").toString("hex");
      const command = `add-generic-password -U -a ${quoteSecurityArg(account)} -s ${quoteSecurityArg(this.serviceName)} -X ${secretHex}\n`;
      const res = await this.runExec("security", ["-i"], command);
      this.assertBackendResult("security", res, "setSecret", secret);
      return;
    }

    if (this.platform === "linux") {
      const res = await this.runExec(
        "secret-tool",
        [
          "store",
          `--label=Gaolda IDE (${account})`,
          "service",
          this.serviceName,
          "account",
          account,
        ],
        secret,
      );
      this.assertBackendResult("secret-tool", res, "setSecret", secret);
      return;
    }

    if (this.platform === "win32") {
      const targetPath = resolveWindowsSecretFilePath(
        this.windowsVaultDir,
        this.serviceName,
        account,
      );
      const pathB64 = Buffer.from(targetPath, "utf8").toString("base64");
      const res = await this.runExec(
        "powershell.exe",
        ["-NoProfile", "-NonInteractive", "-Command", WINDOWS_DPAPI_SET_SCRIPT, pathB64],
        secret,
      );
      this.assertBackendResult("powershell.exe", res, "setSecret", secret);
      return;
    }

    throw new KeychainUnavailableError(
      `Unsupported platform "${this.platform}" for OS Keychain secret storage`,
    );
  }

  private async getOsSecret(account: string): Promise<string | null> {
    if (this.platform === "darwin") {
      const res = await this.runExec("security", [
        "find-generic-password",
        "-a",
        account,
        "-s",
        this.serviceName,
        "-w",
      ]);
      if (
        res.errorCode !== "ENOENT" &&
        (res.exitCode === 44 || /could not be found/i.test(res.stderr))
      ) {
        return null;
      }
      this.assertBackendResult("security", res, "getSecret");
      const value = res.stdout.replace(/\r?\n$/, "");
      return value.length > 0 ? value : null;
    }

    if (this.platform === "linux") {
      const res = await this.runExec("secret-tool", [
        "lookup",
        "service",
        this.serviceName,
        "account",
        account,
      ]);
      // `secret-tool lookup` exits 1 with empty stderr when no matching secret exists.
      if (res.errorCode !== "ENOENT" && res.exitCode === 1 && res.stderr.trim().length === 0) {
        return null;
      }
      this.assertBackendResult("secret-tool", res, "getSecret");
      const value = res.stdout.replace(/\r?\n$/, "");
      return value.length > 0 ? value : null;
    }

    if (this.platform === "win32") {
      const targetPath = resolveWindowsSecretFilePath(
        this.windowsVaultDir,
        this.serviceName,
        account,
      );
      const pathB64 = Buffer.from(targetPath, "utf8").toString("base64");
      const res = await this.runExec("powershell.exe", [
        "-NoProfile",
        "-NonInteractive",
        "-Command",
        WINDOWS_DPAPI_GET_SCRIPT,
        pathB64,
      ]);
      if (res.errorCode !== "ENOENT" && res.exitCode === 3) {
        return null;
      }
      this.assertBackendResult("powershell.exe", res, "getSecret");
      return res.stdout.length > 0 ? res.stdout : null;
    }

    throw new KeychainUnavailableError(
      `Unsupported platform "${this.platform}" for OS Keychain secret storage`,
    );
  }

  private async deleteOsSecret(account: string): Promise<boolean> {
    if (this.platform === "darwin") {
      const res = await this.runExec("security", [
        "delete-generic-password",
        "-a",
        account,
        "-s",
        this.serviceName,
      ]);
      if (
        res.errorCode !== "ENOENT" &&
        (res.exitCode === 44 || /could not be found/i.test(res.stderr))
      ) {
        return false;
      }
      this.assertBackendResult("security", res, "deleteSecret");
      return true;
    }

    if (this.platform === "linux") {
      const res = await this.runExec("secret-tool", [
        "clear",
        "service",
        this.serviceName,
        "account",
        account,
      ]);
      this.assertBackendResult("secret-tool", res, "deleteSecret");
      return true;
    }

    if (this.platform === "win32") {
      const targetPath = resolveWindowsSecretFilePath(
        this.windowsVaultDir,
        this.serviceName,
        account,
      );
      const pathB64 = Buffer.from(targetPath, "utf8").toString("base64");
      const res = await this.runExec("powershell.exe", [
        "-NoProfile",
        "-NonInteractive",
        "-Command",
        WINDOWS_DPAPI_DELETE_SCRIPT,
        pathB64,
      ]);
      if (res.errorCode !== "ENOENT" && res.exitCode === 3) {
        return false;
      }
      this.assertBackendResult("powershell.exe", res, "deleteSecret");
      return true;
    }

    throw new KeychainUnavailableError(
      `Unsupported platform "${this.platform}" for OS Keychain secret storage`,
    );
  }
}
