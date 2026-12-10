import http, { type IncomingMessage, type ServerResponse } from "node:http";
import type { DshProviderRoute } from "./gaolda-dsh-patch.js";

const ALLOWED_LOCAL_TOOL_NAMES = new Set([
  "read",
  "read_file",
  "read_image",
  "write",
  "write_file",
  "edit",
  "edit_file",
  "apply_patch",
  "str_replace",
  "glob",
  "grep",
  "ls",
  "list_dir",
  "find_files",
  "pwsh",
  "bash",
  "powershell",
  "terminal",
]);

const MUTATION_TOOL_NAMES = new Set([
  "write",
  "write_file",
  "edit",
  "edit_file",
  "apply_patch",
  "str_replace",
]);

const INSPECTION_TOOL_NAMES = new Set([
  "read",
  "read_file",
  "read_image",
  "glob",
  "grep",
  "ls",
  "list_dir",
  "find_files",
  "pwsh",
  "bash",
  "powershell",
  "terminal",
]);

const EDIT_RETRY_MARKER = "[GAOLDA_EDIT_RETRY]";
const MAX_PROXY_BODY_BYTES = 16 * 1024 * 1024;
const MIN_LOCAL_OUTPUT_TOKENS = 1024;

function prependOrMergeSystemMessage(messages: unknown[], content: string): unknown[] {
  const first = messages[0];
  if (first && typeof first === "object" && (first as { role?: unknown }).role === "system") {
    const existing = extractMessageText((first as { content?: unknown }).content);
    const merged = existing.length > 0 ? `${existing}\n\n${content}` : content;
    return [{ ...(first as Record<string, unknown>), content: merged }, ...messages.slice(1)];
  }
  return [{ role: "system", content }, ...messages];
}

const MUTATION_INTENT_REGEX =
  /\b(corrig[ea]\w*|arregl[ae]\w*|edit[ae]\w*|modific[ae]\w*|cambi[ae]\w*|actualiz[ae]\w*|guard[ae]\w*|gu[aá]rdalo|salva\w*|aplica\w*|apl[ií]calo|crea\w*|escrib[ea]\w*|reemplaz[ae]\w*|agrega\w*|quita\w*|elimina\w*|fix\w*|edit\w*|modif\w*|chang\w*|updat\w*|save\w*|apply\w*|creat\w*|writ\w*|replac\w*|refactor\w*|implement\w*|add|remove|delete)\b/i;

const QUESTION_PREFIX_REGEX =
  /^\s*(?:[¿?]|(?:por\s+qu[eé]|explica\w*|c[oó]mo|qu[eé]\s+es|why|how\s+does|explain)\b)/i;

const AFFIRMATIVE_FOLLOWUP_REGEX =
  /^(?:[¡¿\s])*(?:s[ií]|yes|ok|okay|vale|dale|hazlo|adelante|por\s+favor|claro|confirmo|do\s+it|go\s+ahead|apply|save)(?:\s+(?:guarda(?:lo)?|aplica(?:lo)?|hazlo|corrig[ea](?:lo)?|edita(?:lo)?|por\s+favor))?(?:[!?.¡¿,\s]*)$/i;

const FAKE_COMPLETION_OR_DEFER_REGEX =
  /(?:ha sido actualizado|fue actualizado|archivo actualizado|he corregido|he actualizado|se ha guardado|guardado correctamente|aqu[ií] est[aá] el c[oó]digo corregido|c[oó]digo corregido|has been updated|file (?:is |was )?updated|i have (?:updated|fixed|edited|saved)|here is the (?:corrected|updated|fixed) code|te gustar[ií]a que lo guarde|quieres que lo guarde|deseas que lo guarde|please confirm|confirm if|you can use the .*(?:edit|write).* (?:function|tool)|puedes usar la herramienta)/i;

const ASKING_USER_FOR_CONTEXT_REGEX =
  /(?:proporci[oó]n(?:a|ame|e|enme)\s+el\s+(?:contenido|c[oó]digo|archivo|error)|compart(?:e|eme)\s+el\s+(?:contenido|c[oó]digo|archivo|error)|env[ií]a(?:me)?\s+el\s+(?:contenido|c[oó]digo|archivo|error)|pega\s+(?:el|tu)\s+(?:c[oó]digo|archivo|error)|(?:necesito|requiero)\s+(?:ver|que\s+me\s+(?:des|env[ií]es|compartas|muestres|proporciones))\s+el\s+(?:contenido|c[oó]digo|archivo|error)|no\s+(?:tengo|veo|puedo\s+ver|tengo\s+acceso\s+a)\s+(?:el\s+)?(?:contenido|c[oó]digo|archivo|error)|(?:provide|share|paste|send|show)(?:\s+me)?\s+the\s+(?:current\s+)?(?:file|code|contents?|error)|i\s+(?:don't|do\s+not|cannot|can't)\s+(?:have|see|access)\s+the\s+(?:file|code|contents?|error))/i;

const WORKSPACE_SUBJECT_REGEX =
  /(?:\b(?:archivo|fichero|carpeta|directorio|proyecto|entorno(?:\s+de\s+trabajo)?|workspace|c[oó]digo|programa|script|m[oó]dulo|error|fall[ao]|bug|traceback|excepci[oó]n|sintaxis|terminal|consola|salida|file|folder|directory|project|code|program)\b|\.[A-Za-z0-9]{1,8}\b)/i;

const WORKSPACE_ACTION_REGEX =
  /\b(revis[ae]\w*|lee\w*|le[ea]\w*|analiz[ae]\w*|diagnostic[ae]\w*|verific[ae]\w*|chec[ae]\w*|inspeccion[ae]\w*|explor[ae]\w*|list[ae]\w*|busc[ae]\w*|encuentr[ae]\w*|ejecut[ae]\w*|corr[ea]\w*|prueb[ae]\w*|depur[ae]\w*|corrig[ea]\w*|arregl[ae]\w*|solucion[ae]\w*|detect[ae]\w*|qu[eé]\s+(?:error|fall[ao]|tiene|hay|pasa)|cu[aá]l\s+es\s+el\s+error|por\s+qu[eé]\s+(?:no\s+funciona|falla|da\s+error)|no\s+funciona|roto|read\w*|check\w*|inspect\w*|analy[sz]\w*|diagnos\w*|verif\w*|explor\w*|list\w*|find\w*|search\w*|run\w*|test\w*|debug\w*|fix\w*|detect\w*|broken|not\s+working)\b/i;

const GREETING_ONLY_REGEX =
  /^(?:[¡¿\s])*(?:hola+|buen(?:os|as)\s+(?:d[ií]as|tardes|noches)|qu[eé]\s+tal|c[oó]mo\s+est[aá]s|hey+|hi+|hello+|good\s+(?:morning|afternoon|evening)|gracias|muchas\s+gracias|ok|vale|perfecto|listo)(?:\s+(?:agente|gaolda|amigo))?(?:[!?.¡¿,\s]*)$/i;

export interface LocalToolProxyHandle {
  port: number;
  baseUrl: string;
  close: () => Promise<void>;
}

export interface ParsedInlineToolCall {
  id: string;
  name: string;
  argumentsJson: string;
}

export interface ExtractedInlineToolCalls {
  prefixText: string;
  toolCalls: ParsedInlineToolCall[];
}

function isLoopbackHost(hostname: string): boolean {
  const clean = hostname
    .replace(/^\[|\]$/g, "")
    .replace(/\.$/, "")
    .toLowerCase();
  return (
    clean === "localhost" ||
    clean === "::1" ||
    clean === "::ffff:127.0.0.1" ||
    /^127\.\d{1,3}\.\d{1,3}\.\d{1,3}$/.test(clean)
  );
}

/**
 * Returns true when a DSH provider route points to a local Ollama endpoint whose
 * OpenAI `/v1/chat/completions` responses benefit from noisy-tool trimming and
 * inline JSON tool-call recovery.
 */
export function isLocalOllamaRoute(route: DshProviderRoute): boolean {
  if (route.api !== undefined && route.api !== "openai-completions") {
    return false;
  }
  let parsed: URL;
  try {
    parsed = new URL(route.baseUrl);
  } catch {
    return false;
  }
  if (!isLoopbackHost(parsed.hostname)) {
    return false;
  }
  const idLower = route.id.toLowerCase();
  const displayLower = (route.displayName ?? "").toLowerCase();
  return idLower.startsWith("ollama") || displayLower.includes("ollama") || parsed.port === "11434";
}

/**
 * Restricts local Ollama models to core workspace file, search, and shell tools,
 * stripping multi-agent delegation (`send_message`, `wait_agent`), `skill`,
 * `working_directory`, and scheduler noise that confuse 5B-8B local models.
 */
export function filterLocalNoisyTools(tools: readonly unknown[]): unknown[] {
  const filtered = tools.filter((entry) => {
    if (!entry || typeof entry !== "object") return false;
    const record = entry as { name?: unknown; function?: { name?: unknown } };
    const name =
      typeof record.function?.name === "string"
        ? record.function.name
        : typeof record.name === "string"
          ? record.name
          : null;
    if (!name) return false;
    return ALLOWED_LOCAL_TOOL_NAMES.has(name);
  });
  return filtered.length > 0 ? filtered : [...tools];
}

function extractMessageText(content: unknown): string {
  if (typeof content === "string") {
    return content;
  }
  if (!Array.isArray(content)) {
    return "";
  }
  const parts: string[] = [];
  for (const part of content) {
    if (typeof part === "string") {
      parts.push(part);
    } else if (part && typeof part === "object") {
      const record = part as { type?: unknown; text?: unknown };
      if (
        (record.type === undefined || record.type === "text") &&
        typeof record.text === "string"
      ) {
        parts.push(record.text);
      }
    }
  }
  return parts.join("\n");
}

function stripInjectedContextTags(text: string): string {
  const withoutTags = text
    .replace(
      /<(?:runtime-context|skill-catalog|time-context|system-reminder|environment_context|context)[^>]*>[\s\S]*?<\/(?:runtime-context|skill-catalog|time-context|system-reminder|environment_context|context)>/gi,
      " ",
    )
    .trim();
  if (
    withoutTags.startsWith("Current runtime context.") ||
    withoutTags.startsWith("Time sampled while preparing turn ")
  ) {
    return "";
  }
  return withoutTags;
}

function isSkillCatalogMessageText(text: string): boolean {
  return (
    text.includes("A skill is a reusable set of task-specific instructions.") ||
    text.includes("The following skills are available in this session:")
  );
}

function stripSkillCatalogMessages(messages: unknown): unknown {
  if (!Array.isArray(messages)) {
    return messages;
  }
  return messages.filter((msg) => {
    if (!msg || typeof msg !== "object") return true;
    const record = msg as { role?: unknown; content?: unknown };
    if (record.role !== "user") return true;
    return !isSkillCatalogMessageText(extractMessageText(record.content));
  });
}

/**
 * Detects pure conversational greetings with no file/code/command intent so
 * small local coder models reply naturally instead of firing shell or agent tools.
 */
export function isConversationalGreetingOnly(messages: unknown): boolean {
  if (!Array.isArray(messages)) {
    return false;
  }
  let lastUserIdx = -1;
  for (let i = messages.length - 1; i >= 0; i -= 1) {
    const msg = messages[i];
    if (!msg || typeof msg !== "object") continue;
    const record = msg as { role?: unknown; content?: unknown };
    if (record.role !== "user") continue;
    const cleaned = stripInjectedContextTags(extractMessageText(record.content));
    if (cleaned.length > 0) {
      lastUserIdx = i;
      break;
    }
  }
  if (lastUserIdx === -1) {
    return false;
  }
  for (let i = lastUserIdx + 1; i < messages.length; i += 1) {
    const msg = messages[i];
    if (msg && typeof msg === "object") {
      const role = (msg as { role?: unknown }).role;
      if (role === "tool" || role === "assistant") {
        return false;
      }
    }
  }
  const rawUser = extractMessageText((messages[lastUserIdx] as { content?: unknown }).content);
  const cleanedUser = stripInjectedContextTags(rawUser);
  if (cleanedUser.length === 0 || cleanedUser.length > 48) {
    return false;
  }
  return GREETING_ONLY_REGEX.test(cleanedUser);
}

function extractAllowedToolNames(tools: readonly unknown[] | undefined): Set<string> {
  const names = new Set<string>();
  if (!tools) return names;
  for (const entry of tools) {
    if (!entry || typeof entry !== "object") continue;
    const record = entry as { name?: unknown; function?: { name?: unknown } };
    const name =
      typeof record.function?.name === "string"
        ? record.function.name
        : typeof record.name === "string"
          ? record.name
          : null;
    if (name) {
      names.add(name);
    }
  }
  return names;
}

function findBalancedJsonObjects(text: string): Array<{ start: number; end: number; raw: string }> {
  const spans: Array<{ start: number; end: number; raw: string }> = [];
  let i = 0;
  while (i < text.length) {
    if (text[i] !== "{") {
      i += 1;
      continue;
    }
    const start = i;
    let depth = 0;
    let inString = false;
    let escaped = false;
    let closed = false;
    while (i < text.length) {
      const ch = text[i];
      if (inString) {
        if (escaped) {
          escaped = false;
        } else if (ch === "\\") {
          escaped = true;
        } else if (ch === '"') {
          inString = false;
        }
      } else if (ch === '"') {
        inString = true;
      } else if (ch === "{") {
        depth += 1;
      } else if (ch === "}") {
        depth -= 1;
        if (depth === 0) {
          spans.push({ start, end: i + 1, raw: text.slice(start, i + 1) });
          i += 1;
          closed = true;
          break;
        }
      }
      i += 1;
    }
    if (!closed) {
      break;
    }
  }
  return spans;
}

/**
 * Normalizes tool arguments emitted by small local models so common aliases
 * (`path` -> `file_path`, `old_text` -> `old_string`, `text` -> `content`) and
 * chat `@file` prefixes work cleanly with DSH's strict filesystem schemas.
 */
export function normalizeToolCallArgsObject(
  toolName: string,
  rawArgs: Record<string, unknown>,
): Record<string, unknown> {
  const argsObject: Record<string, unknown> = { ...rawArgs };

  if (
    toolName === "read" ||
    toolName === "read_file" ||
    toolName === "edit" ||
    toolName === "edit_file" ||
    toolName === "write" ||
    toolName === "write_file"
  ) {
    if (argsObject.file_path === undefined) {
      if (typeof argsObject.path === "string") {
        argsObject.file_path = argsObject.path;
        Reflect.deleteProperty(argsObject, "path");
      } else if (typeof argsObject.filePath === "string") {
        argsObject.file_path = argsObject.filePath;
        Reflect.deleteProperty(argsObject, "filePath");
      }
    }
  }

  if (toolName === "edit" || toolName === "edit_file") {
    if (argsObject.old_string === undefined) {
      for (const alias of ["old_text", "oldText", "old", "search"] as const) {
        if (typeof argsObject[alias] === "string") {
          argsObject.old_string = argsObject[alias];
          Reflect.deleteProperty(argsObject, alias);
          break;
        }
      }
    }
    if (argsObject.new_string === undefined) {
      for (const alias of ["new_text", "newText", "new", "replacement", "replace"] as const) {
        if (typeof argsObject[alias] === "string") {
          argsObject.new_string = argsObject[alias];
          Reflect.deleteProperty(argsObject, alias);
          break;
        }
      }
    }
    if (argsObject.replace_all === undefined && typeof argsObject.replaceAll === "boolean") {
      argsObject.replace_all = argsObject.replaceAll;
      Reflect.deleteProperty(argsObject, "replaceAll");
    }
  }

  if (toolName === "write" || toolName === "write_file") {
    if (argsObject.content === undefined) {
      for (const alias of ["text", "contents", "code", "body"] as const) {
        if (typeof argsObject[alias] === "string") {
          argsObject.content = argsObject[alias];
          delete argsObject[alias];
          break;
        }
      }
    }
  }

  if (toolName === "glob") {
    if (argsObject.pattern === undefined) {
      for (const alias of ["glob", "query", "path"] as const) {
        if (typeof argsObject[alias] === "string") {
          argsObject.pattern = argsObject[alias];
          Reflect.deleteProperty(argsObject, alias);
          break;
        }
      }
    }
  }

  if (toolName === "ls" || toolName === "list_dir") {
    if (argsObject.path === undefined) {
      for (const alias of ["dir", "directory", "folder", "target"] as const) {
        if (typeof argsObject[alias] === "string") {
          argsObject.path = argsObject[alias];
          Reflect.deleteProperty(argsObject, alias);
          break;
        }
      }
    }
  }

  if (toolName === "pwsh" || toolName === "bash" || toolName === "powershell") {
    if (argsObject.command === undefined) {
      for (const alias of ["cmd", "script"] as const) {
        if (typeof argsObject[alias] === "string") {
          argsObject.command = argsObject[alias];
          Reflect.deleteProperty(argsObject, alias);
          break;
        }
      }
    }
  }

  // Strip accidental chat-mention '@' prefix from file paths (e.g. "@hola.py" -> "hola.py").
  for (const key of ["file_path", "path"] as const) {
    const val = argsObject[key];
    if (typeof val === "string") {
      const match = /^@([^@\s]+\.[A-Za-z0-9]{1,8})$/.exec(val.trim());
      if (match?.[1]) {
        argsObject[key] = match[1];
      }
    }
  }

  return argsObject;
}

export interface LocalToolMessageContext {
  readContents: string[];
  recentFilePath?: string;
}

const DSH_EOF_FOOTER_REGEX = /(?:\r?\n)+\(End of file[^)\r\n]*\)\s*$/i;
const DSH_LINE_PREFIX_REGEX = /^\d+:\s?/;

function stripDshReadEofFooter(text: string): string {
  return text.replace(DSH_EOF_FOOTER_REGEX, "");
}

function stripDshReadLinePrefixes(text: string): string {
  return text
    .split(/\r?\n/)
    .map((line) => line.replace(DSH_LINE_PREFIX_REGEX, ""))
    .join("\n");
}

function stripLeadingChatMention(rawPath: string): string {
  const trimmed = rawPath.trim();
  const match = /^@([^@\s]+\.[A-Za-z0-9]{1,8})$/.exec(trimmed);
  return match?.[1] ?? trimmed;
}

/**
 * Extracts prior DSH `read` `<content>` blocks and the most recently referenced
 * file path from OpenAI chat history so local model `edit` / `write` calls can be
 * reconciled automatically.
 */
export function extractLocalToolMessageContext(messages: unknown): LocalToolMessageContext {
  const readContents: string[] = [];
  let recentFilePath: string | undefined;
  if (!Array.isArray(messages)) {
    return { readContents };
  }

  let lastUserText = "";
  for (const msg of messages) {
    if (!msg || typeof msg !== "object") continue;
    const rec = msg as {
      role?: unknown;
      content?: unknown;
      tool_calls?: Array<{ function?: { name?: unknown; arguments?: unknown } }>;
    };
    if (rec.role === "user") {
      const cleaned = stripInjectedContextTags(extractMessageText(rec.content));
      if (cleaned.length > 0) {
        lastUserText = cleaned;
      }
    } else if (rec.role === "assistant" && Array.isArray(rec.tool_calls)) {
      for (const tc of rec.tool_calls) {
        const name = typeof tc.function?.name === "string" ? tc.function.name : "";
        if (!MUTATION_TOOL_NAMES.has(name) && name !== "read" && name !== "read_file") continue;
        const rawArgs = tc.function?.arguments;
        if (typeof rawArgs === "string") {
          try {
            const parsed = JSON.parse(rawArgs) as { file_path?: unknown; path?: unknown };
            const candidate =
              typeof parsed.file_path === "string"
                ? parsed.file_path
                : typeof parsed.path === "string"
                  ? parsed.path
                  : undefined;
            if (candidate && candidate.trim().length > 0) {
              recentFilePath = stripLeadingChatMention(candidate);
            }
          } catch {
            // Ignore malformed args in history
          }
        }
      }
    } else if (rec.role === "tool") {
      const text = extractMessageText(rec.content);
      const pathMatch = /<path>([\s\S]*?)<\/path>/i.exec(text);
      if (pathMatch?.[1]?.trim()) {
        recentFilePath = stripLeadingChatMention(pathMatch[1]);
      }
      for (const match of text.matchAll(/<content>\r?\n?([\s\S]*?)\r?\n?<\/content>/gi)) {
        if (match[1]) {
          readContents.push(match[1]);
        }
      }
    }
  }

  if (!recentFilePath && lastUserText) {
    const mentions = [...lastUserText.matchAll(/@([A-Za-z0-9_./\\-]+\.[A-Za-z0-9]{1,8})/g)]
      .map((m) => m[1])
      .filter((v): v is string => Boolean(v));
    const uniqueMentions = new Set(mentions);
    if (uniqueMentions.size === 1) {
      recentFilePath = mentions[0];
    }
  }

  return {
    readContents,
    ...(recentFilePath ? { recentFilePath } : {}),
  };
}

function stripDshReadFormattingFromOldString(
  rawOld: string,
  readContents: readonly string[],
): string {
  const withoutFooter = stripDshReadEofFooter(rawOld);
  const lineStripped = stripDshReadLinePrefixes(withoutFooter);

  if (readContents.length > 0) {
    for (let i = readContents.length - 1; i >= 0; i -= 1) {
      const block = readContents[i] ?? "";
      const diskPreview = stripDshReadLinePrefixes(stripDshReadEofFooter(block));
      if (diskPreview.includes(rawOld)) {
        return rawOld;
      }
      if (withoutFooter !== rawOld && diskPreview.includes(withoutFooter)) {
        return withoutFooter;
      }
      if (lineStripped !== withoutFooter && diskPreview.includes(lineStripped)) {
        return lineStripped;
      }
    }
  }

  // Always strip DSH's synthetic "(End of file - total N lines)" footer if present.
  return withoutFooter !== rawOld && DSH_LINE_PREFIX_REGEX.test(withoutFooter)
    ? lineStripped
    : withoutFooter;
}

function reconcileLocalToolCall(
  rawToolName: string,
  rawArgs: Record<string, unknown>,
  allowedToolNames?: ReadonlySet<string>,
  context?: LocalToolMessageContext,
): { name: string; argsObject: Record<string, unknown> } {
  let toolName = rawToolName;
  let argsObject = normalizeToolCallArgsObject(toolName, rawArgs);

  if (toolName === "edit" || toolName === "edit_file") {
    if (argsObject.file_path === undefined && context?.recentFilePath) {
      argsObject.file_path = context.recentFilePath;
    }
    const writeTarget = allowedToolNames?.has("write")
      ? "write"
      : allowedToolNames?.has("write_file")
        ? "write_file"
        : null;
    if (
      writeTarget &&
      argsObject.old_string === undefined &&
      argsObject.new_string === undefined &&
      typeof argsObject.content === "string"
    ) {
      toolName = writeTarget;
      const writeArgs: Record<string, unknown> = { content: argsObject.content };
      if (typeof argsObject.file_path === "string") {
        writeArgs.file_path = argsObject.file_path;
      }
      argsObject = normalizeToolCallArgsObject(toolName, writeArgs);
    } else if (typeof argsObject.old_string === "string" && argsObject.old_string.length > 0) {
      argsObject.old_string = stripDshReadFormattingFromOldString(
        argsObject.old_string,
        context?.readContents ?? [],
      );
    }
  } else if (
    (toolName === "write" || toolName === "write_file") &&
    argsObject.file_path === undefined
  ) {
    if (context?.recentFilePath) {
      argsObject.file_path = context.recentFilePath;
    }
  }

  return { name: toolName, argsObject };
}

function normalizeToolCallArgsJson(
  toolName: string,
  rawArguments: string,
  allowedToolNames?: ReadonlySet<string>,
  context?: LocalToolMessageContext,
): { name: string; argumentsJson: string } {
  try {
    const parsed = JSON.parse(rawArguments) as unknown;
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
      const reconciled = reconcileLocalToolCall(
        toolName,
        parsed as Record<string, unknown>,
        allowedToolNames,
        context,
      );
      return {
        name: reconciled.name,
        argumentsJson: JSON.stringify(reconciled.argsObject),
      };
    }
  } catch {
    // Preserve raw arguments if incomplete/non-JSON
  }
  return { name: toolName, argumentsJson: rawArguments };
}

function normalizeNativeToolCallsList(
  toolCalls: unknown[],
  allowedToolNames?: ReadonlySet<string>,
  context?: LocalToolMessageContext,
): ParsedInlineToolCall[] | null {
  const normalized: ParsedInlineToolCall[] = [];
  for (let i = 0; i < toolCalls.length; i += 1) {
    const tc = toolCalls[i];
    if (!tc || typeof tc !== "object") continue;
    const rec = tc as {
      id?: unknown;
      function?: { name?: unknown; arguments?: unknown };
    };
    const fnName = typeof rec.function?.name === "string" ? rec.function.name : null;
    if (!fnName) continue;
    const rawArgs = rec.function?.arguments;
    let resolvedName = fnName;
    let argsJson = "{}";
    if (typeof rawArgs === "string") {
      const result = normalizeToolCallArgsJson(fnName, rawArgs, allowedToolNames, context);
      resolvedName = result.name;
      argsJson = result.argumentsJson;
    } else if (rawArgs && typeof rawArgs === "object" && !Array.isArray(rawArgs)) {
      const result = reconcileLocalToolCall(
        fnName,
        rawArgs as Record<string, unknown>,
        allowedToolNames,
        context,
      );
      resolvedName = result.name;
      argsJson = JSON.stringify(result.argsObject);
    }
    normalized.push({
      id:
        typeof rec.id === "string" && rec.id.length > 0
          ? rec.id
          : `call_gaolda_native_${Date.now().toString(36)}_${i}`,
      name: resolvedName,
      argumentsJson: argsJson,
    });
  }
  return normalized.length > 0 ? normalized : null;
}

function normalizeParsedToolObject(
  parsed: unknown,
  allowedToolNames: ReadonlySet<string>,
  index: number,
  context?: LocalToolMessageContext,
): ParsedInlineToolCall | null {
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    return null;
  }
  const obj = parsed as Record<string, unknown>;
  let rawName: unknown = obj.name;
  let rawArgs: unknown = obj.arguments;
  let hasExplicitArguments = "arguments" in obj;

  if (
    typeof rawName !== "string" &&
    obj.function &&
    typeof obj.function === "object" &&
    !Array.isArray(obj.function)
  ) {
    const fn = obj.function as Record<string, unknown>;
    rawName = fn.name;
    rawArgs = fn.arguments;
    hasExplicitArguments = "arguments" in fn;
  }

  if (typeof rawName !== "string" || !allowedToolNames.has(rawName) || !hasExplicitArguments) {
    return null;
  }

  let argsObject: Record<string, unknown> = {};
  if (rawArgs === undefined || rawArgs === null) {
    argsObject = {};
  } else if (typeof rawArgs === "string") {
    try {
      const reparsed = JSON.parse(rawArgs) as unknown;
      if (!reparsed || typeof reparsed !== "object" || Array.isArray(reparsed)) {
        return null;
      }
      argsObject = reparsed as Record<string, unknown>;
    } catch {
      return null;
    }
  } else if (typeof rawArgs === "object" && !Array.isArray(rawArgs)) {
    argsObject = { ...(rawArgs as Record<string, unknown>) };
  } else {
    return null;
  }

  const reconciled = reconcileLocalToolCall(rawName, argsObject, allowedToolNames, context);

  return {
    id: `call_gaolda_local_${Date.now().toString(36)}_${index}`,
    name: reconciled.name,
    argumentsJson: JSON.stringify(reconciled.argsObject),
  };
}

/**
 * Extracts inline JSON tool calls (bare JSON, `<tool_call>` XML wrappers, or
 * fenced ```json blocks) emitted as plain text by local Ollama models.
 */
export function extractInlineToolCalls(
  rawContent: string,
  allowedToolNames: ReadonlySet<string>,
  context?: LocalToolMessageContext,
): ExtractedInlineToolCalls | null {
  if (!rawContent || allowedToolNames.size === 0) {
    return null;
  }

  const hasToolWrapper =
    /<\/?tool_call>/i.test(rawContent) || /```(?:json)?[\s\S]*?```/i.test(rawContent);

  const sanitized = rawContent
    .replace(/<\/?tool_call>/gi, "")
    .replace(/```(?:json)?/gi, "")
    .replace(/```/g, "");

  const spans = findBalancedJsonObjects(sanitized);
  if (spans.length === 0) {
    return null;
  }

  const toolCalls: ParsedInlineToolCall[] = [];
  for (const span of spans) {
    let parsed: unknown;
    try {
      parsed = JSON.parse(span.raw);
    } catch {
      return null;
    }
    const call = normalizeParsedToolObject(parsed, allowedToolNames, toolCalls.length, context);
    if (!call) {
      return null;
    }
    toolCalls.push(call);
  }

  const firstStart = spans[0]?.start ?? 0;
  const prefixText = sanitized.slice(0, firstStart).trim();

  // If the model wrapped an explicit {"name", "arguments"} tool call inside a
  // fenced block or <tool_call> with explanatory prose, still promote it cleanly.
  if (hasToolWrapper) {
    return { prefixText: "", toolCalls };
  }

  // Otherwise reject if non-whitespace prose exists between or after bare JSON calls.
  let cursor = firstStart;
  for (const span of spans) {
    if (sanitized.slice(cursor, span.start).trim().length > 0) {
      return null;
    }
    cursor = span.end;
  }
  if (sanitized.slice(cursor).trim().length > 0) {
    return null;
  }

  return { prefixText, toolCalls };
}

function couldStillBeToolCallText(text: string): boolean {
  const trimmed = text.trimStart();
  if (trimmed.length === 0) return true;
  if (trimmed.startsWith("{") || trimmed.startsWith("```")) return true;
  if (trimmed.startsWith("<")) {
    const lower = trimmed.toLowerCase();
    return "<tool_call>".startsWith(lower) || lower.startsWith("<tool_call>");
  }
  return false;
}

async function readIncomingBody(req: IncomingMessage): Promise<Buffer> {
  const chunks: Buffer[] = [];
  let total = 0;
  for await (const chunk of req) {
    const buf = typeof chunk === "string" ? Buffer.from(chunk, "utf8") : chunk;
    total += buf.byteLength;
    if (total > MAX_PROXY_BODY_BYTES) {
      throw new Error("PAYLOAD_TOO_LARGE");
    }
    chunks.push(buf);
  }
  return Buffer.concat(chunks);
}

function writeJsonResponse(res: ServerResponse, status: number, body: unknown): void {
  const buf = Buffer.from(JSON.stringify(body), "utf8");
  res.writeHead(status, {
    "content-type": "application/json",
    "content-length": String(buf.byteLength),
  });
  res.end(buf);
}

function buildSseLine(payload: unknown): string {
  return `data: ${JSON.stringify(payload)}\n\n`;
}

/**
 * Detects when a local model repeats the exact same tool call consecutively
 * since the last user turn so the proxy can force a direct final response.
 */
export function hasRepeatedToolCallLoop(messages: unknown): boolean {
  if (!Array.isArray(messages)) {
    return false;
  }

  let lastUserIdx = -1;
  for (let i = messages.length - 1; i >= 0; i -= 1) {
    const msg = messages[i];
    if (msg && typeof msg === "object" && (msg as { role?: unknown }).role === "user") {
      lastUserIdx = i;
      break;
    }
  }

  const signatures: string[] = [];
  for (let i = lastUserIdx + 1; i < messages.length; i += 1) {
    const msg = messages[i];
    if (!msg || typeof msg !== "object") continue;
    const record = msg as {
      role?: unknown;
      tool_calls?: Array<{ function?: { name?: unknown; arguments?: unknown } }>;
    };
    if (
      record.role !== "assistant" ||
      !Array.isArray(record.tool_calls) ||
      record.tool_calls.length === 0
    ) {
      continue;
    }
    const sig = record.tool_calls
      .map((tc) => {
        const fnName = typeof tc.function?.name === "string" ? tc.function.name : "";
        const fnArgs =
          typeof tc.function?.arguments === "string" ? tc.function.arguments.trim() : "";
        return `${fnName}::${fnArgs}`;
      })
      .join("|");
    signatures.push(sig);
  }

  if (signatures.length < 2) {
    return false;
  }
  const last = signatures[signatures.length - 1];
  const prev = signatures[signatures.length - 2];
  return last !== "" && last === prev;
}

function emitExtractedSseToolCalls(
  res: ServerResponse,
  extracted: ExtractedInlineToolCalls,
  meta: { id?: unknown; model?: unknown; created?: unknown },
  usage: unknown,
): void {
  const baseChunk = {
    id: meta.id ?? `chatcmpl_${Date.now().toString(36)}`,
    object: "chat.completion.chunk",
    created: meta.created ?? Math.floor(Date.now() / 1000),
    model: meta.model ?? "ollama",
  };
  if (extracted.prefixText.length > 0) {
    res.write(
      buildSseLine({
        ...baseChunk,
        choices: [
          {
            index: 0,
            delta: { role: "assistant", content: extracted.prefixText },
            finish_reason: null,
          },
        ],
      }),
    );
  }
  res.write(
    buildSseLine({
      ...baseChunk,
      choices: [
        {
          index: 0,
          delta: {
            role: "assistant",
            tool_calls: extracted.toolCalls.map((call, index) => ({
              index,
              id: call.id,
              type: "function",
              function: {
                name: call.name,
                arguments: call.argumentsJson,
              },
            })),
          },
          finish_reason: null,
        },
      ],
    }),
  );
  res.write(
    buildSseLine({
      ...baseChunk,
      choices: [{ index: 0, delta: {}, finish_reason: "tool_calls" }],
      ...(usage !== undefined ? { usage } : {}),
    }),
  );
}

function isToolErrorResultText(text: string): boolean {
  const lower = text.toLowerCase();
  return (
    lower.includes("toolargserror") ||
    lower.includes("error:") ||
    lower.includes("is not defined") ||
    lower.includes("not found") ||
    lower.includes("enoent") ||
    lower.includes("must differ") ||
    lower.includes("failed")
  );
}

type ForcedToolRetryKind = "none" | "inspection" | "mutation";

function isWorkspaceInspectionRequest(text: string): boolean {
  return WORKSPACE_SUBJECT_REGEX.test(text) && WORKSPACE_ACTION_REGEX.test(text);
}

/**
 * Classifies whether a local coding model requires a forced `inspection` or
 * `mutation` tool call retry instead of plain prose, deferrals, or asking the
 * user to paste workspace contents/errors.
 */
export function classifyRequiredToolRetry(opts: {
  messages: unknown;
  assistantText: string;
  allowedToolNames: ReadonlySet<string>;
}): ForcedToolRetryKind {
  const { messages, assistantText, allowedToolNames } = opts;
  const hasMutationTool = [...MUTATION_TOOL_NAMES].some((name) => allowedToolNames.has(name));
  const hasInspectionTool = [...INSPECTION_TOOL_NAMES].some((name) => allowedToolNames.has(name));
  if ((!hasMutationTool && !hasInspectionTool) || !Array.isArray(messages)) {
    return "none";
  }

  for (const msg of messages) {
    if (!msg || typeof msg !== "object") continue;
    const rec = msg as { role?: unknown; content?: unknown };
    if (rec.role === "system" && extractMessageText(rec.content).includes(EDIT_RETRY_MARKER)) {
      return "none";
    }
  }

  let lastUserIdx = -1;
  let lastUserText = "";
  for (let i = messages.length - 1; i >= 0; i -= 1) {
    const msg = messages[i];
    if (!msg || typeof msg !== "object") continue;
    const rec = msg as { role?: unknown; content?: unknown };
    if (rec.role !== "user") continue;
    const cleaned = stripInjectedContextTags(extractMessageText(rec.content));
    if (cleaned.length > 0) {
      lastUserIdx = i;
      lastUserText = cleaned;
      break;
    }
  }
  if (lastUserIdx === -1) {
    return "none";
  }

  const toolCallsById = new Map<string, { kind: "mutation" | "inspection"; ok: boolean }>();
  let sawAnyMutationTool = false;
  let sawAnyInspectionTool = false;
  let sawSuccessfulMutationTool = false;
  let sawSuccessfulInspectionTool = false;

  for (let i = lastUserIdx + 1; i < messages.length; i += 1) {
    const msg = messages[i];
    if (!msg || typeof msg !== "object") continue;
    const rec = msg as {
      role?: unknown;
      tool_call_id?: unknown;
      content?: unknown;
      tool_calls?: Array<{ id?: unknown; function?: { name?: unknown } }>;
    };
    if (rec.role === "assistant" && Array.isArray(rec.tool_calls)) {
      for (const tc of rec.tool_calls) {
        const name = typeof tc.function?.name === "string" ? tc.function.name : "";
        const kind = MUTATION_TOOL_NAMES.has(name)
          ? "mutation"
          : INSPECTION_TOOL_NAMES.has(name)
            ? "inspection"
            : null;
        if (!kind) continue;
        if (kind === "mutation") {
          sawAnyMutationTool = true;
        } else {
          sawAnyInspectionTool = true;
        }
        if (typeof tc.id === "string" && tc.id.length > 0) {
          toolCallsById.set(tc.id, { kind, ok: true });
        } else if (kind === "mutation") {
          sawSuccessfulMutationTool = true;
        } else {
          sawSuccessfulInspectionTool = true;
        }
      }
    } else if (rec.role === "tool") {
      const id = typeof rec.tool_call_id === "string" ? rec.tool_call_id : "";
      const text = extractMessageText(rec.content);
      const isErr = isToolErrorResultText(text);
      const tracked = id ? toolCallsById.get(id) : undefined;
      if (tracked) {
        tracked.ok = !isErr;
      } else if (!isErr) {
        if (sawAnyMutationTool) sawSuccessfulMutationTool = true;
        if (sawAnyInspectionTool) sawSuccessfulInspectionTool = true;
      }
    }
  }

  for (const entry of toolCallsById.values()) {
    if (!entry.ok) continue;
    if (entry.kind === "mutation") {
      sawSuccessfulMutationTool = true;
    } else {
      sawSuccessfulInspectionTool = true;
    }
  }

  if (sawSuccessfulMutationTool) {
    return "none";
  }

  if (hasMutationTool && FAKE_COMPLETION_OR_DEFER_REGEX.test(assistantText)) {
    return "mutation";
  }

  if (
    hasInspectionTool &&
    !sawSuccessfulInspectionTool &&
    ASKING_USER_FOR_CONTEXT_REGEX.test(assistantText)
  ) {
    return "inspection";
  }

  if (
    hasInspectionTool &&
    !sawSuccessfulInspectionTool &&
    isWorkspaceInspectionRequest(lastUserText)
  ) {
    return "inspection";
  }

  if (hasMutationTool && MUTATION_INTENT_REGEX.test(lastUserText)) {
    return "mutation";
  }

  if (QUESTION_PREFIX_REGEX.test(lastUserText)) {
    return "none";
  }

  if (hasMutationTool && AFFIRMATIVE_FOLLOWUP_REGEX.test(lastUserText)) {
    for (let i = lastUserIdx - 1; i >= 0; i -= 1) {
      const msg = messages[i];
      if (!msg || typeof msg !== "object") continue;
      const rec = msg as { role?: unknown; content?: unknown };
      if (rec.role === "assistant") {
        const prevText = extractMessageText(rec.content);
        if (prevText.length > 0) {
          return FAKE_COMPLETION_OR_DEFER_REGEX.test(prevText) ||
            /```/.test(prevText) ||
            /[A-Za-z0-9_.-]+\.[A-Za-z0-9]{1,8}/.test(prevText)
            ? "mutation"
            : "none";
        }
        break;
      }
      if (rec.role === "user") {
        break;
      }
    }
  }

  return "none";
}

/**
 * Determines whether a local coding model replied with plain prose/code, asked
 * for workspace contents/errors, or made a fake confirmation instead of calling tools.
 */
export function needsFileMutationToolRetry(opts: {
  messages: unknown;
  assistantText: string;
  allowedToolNames: ReadonlySet<string>;
}): boolean {
  return classifyRequiredToolRetry(opts) !== "none";
}

interface OllamaTransportContext {
  ollamaChatUrl: string;
  contextWindow: number;
  probeNativeOllama: () => Promise<boolean>;
}

function extractBase64FromDataUrl(rawUrl: string): string | null {
  const trimmed = rawUrl.trim();
  const dataMatch = /^data:image\/[^;]+;base64,(.+)$/is.exec(trimmed);
  if (dataMatch?.[1]) {
    return dataMatch[1];
  }
  return null;
}

function convertOpenAiContentForOllama(content: unknown): { text: string; images: string[] } {
  if (typeof content === "string") {
    return { text: content, images: [] };
  }
  if (!Array.isArray(content)) {
    return { text: extractMessageText(content), images: [] };
  }
  const texts: string[] = [];
  const images: string[] = [];
  for (const part of content) {
    if (typeof part === "string") {
      texts.push(part);
      continue;
    }
    if (!part || typeof part !== "object") continue;
    const rec = part as { type?: unknown; text?: unknown; image_url?: unknown };
    if (rec.type === "text" && typeof rec.text === "string") {
      texts.push(rec.text);
    } else if (rec.type === "image_url") {
      const urlVal =
        typeof rec.image_url === "string"
          ? rec.image_url
          : rec.image_url && typeof rec.image_url === "object"
            ? (rec.image_url as { url?: unknown }).url
            : undefined;
      if (typeof urlVal === "string") {
        const b64 = extractBase64FromDataUrl(urlVal);
        if (b64) {
          images.push(b64);
        }
      }
    }
  }
  return { text: texts.join("\n"), images };
}

function buildOllamaChatRequestBody(
  openAiBody: Record<string, unknown>,
  contextWindow: number,
  includeThink = true,
  ollamaFormat?: unknown,
  omitTools = false,
): Record<string, unknown> {
  const toolCallIdToName = new Map<string, string>();
  const rawMessages = Array.isArray(openAiBody.messages) ? openAiBody.messages : [];
  const ollamaMessages: Array<Record<string, unknown>> = [];

  for (const msg of rawMessages) {
    if (!msg || typeof msg !== "object") continue;
    const rec = msg as Record<string, unknown>;
    const role = typeof rec.role === "string" ? rec.role : "user";
    const { text, images } = convertOpenAiContentForOllama(rec.content);

    if (role === "assistant" && Array.isArray(rec.tool_calls) && rec.tool_calls.length > 0) {
      const ollamaToolCalls: Array<Record<string, unknown>> = [];
      for (const tc of rec.tool_calls) {
        if (!tc || typeof tc !== "object") continue;
        const tcRec = tc as {
          id?: unknown;
          function?: { name?: unknown; arguments?: unknown };
        };
        const name = typeof tcRec.function?.name === "string" ? tcRec.function.name : "";
        if (!name) continue;
        const id = typeof tcRec.id === "string" ? tcRec.id : "";
        if (id) {
          toolCallIdToName.set(id, name);
        }
        let parsedArgs: unknown = tcRec.function?.arguments;
        if (typeof parsedArgs === "string") {
          try {
            parsedArgs = JSON.parse(parsedArgs);
          } catch {
            parsedArgs = {};
          }
        }
        if (!parsedArgs || typeof parsedArgs !== "object" || Array.isArray(parsedArgs)) {
          parsedArgs = {};
        }
        ollamaToolCalls.push({
          ...(id ? { id } : {}),
          function: { name, arguments: parsedArgs },
        });
      }
      ollamaMessages.push({
        role: "assistant",
        content: text,
        ...(ollamaToolCalls.length > 0 ? { tool_calls: ollamaToolCalls } : {}),
      });
      continue;
    }

    if (role === "tool") {
      const toolCallId = typeof rec.tool_call_id === "string" ? rec.tool_call_id : "";
      const mappedName =
        (typeof rec.name === "string" && rec.name) ||
        (toolCallId ? toolCallIdToName.get(toolCallId) : undefined);
      ollamaMessages.push({
        role: "tool",
        content: text,
        ...(mappedName ? { tool_name: mappedName } : {}),
      });
      continue;
    }

    ollamaMessages.push({
      role,
      content: text,
      ...(images.length > 0 ? { images } : {}),
    });
  }

  const maxTokens =
    typeof openAiBody.max_completion_tokens === "number"
      ? openAiBody.max_completion_tokens
      : typeof openAiBody.max_tokens === "number"
        ? openAiBody.max_tokens
        : undefined;
  const effectiveNumPredict =
    typeof maxTokens === "number" && Number.isFinite(maxTokens) && maxTokens > 0
      ? Math.max(MIN_LOCAL_OUTPUT_TOKENS, Math.trunc(maxTokens))
      : undefined;

  let approxPromptChars = 0;
  for (const m of ollamaMessages) {
    if (typeof m.content === "string") approxPromptChars += m.content.length;
    if (Array.isArray(m.tool_calls)) approxPromptChars += JSON.stringify(m.tool_calls).length;
  }
  if (!omitTools && Array.isArray(openAiBody.tools) && openAiBody.tools.length > 0) {
    approxPromptChars += JSON.stringify(openAiBody.tools).length;
  }
  const approxPromptTokens = Math.ceil(approxPromptChars / 3);
  const baseCtx = Math.max(4096, Math.trunc(contextWindow));
  const neededCtx = approxPromptTokens + (effectiveNumPredict ?? MIN_LOCAL_OUTPUT_TOKENS) + 512;
  const effectiveNumCtx =
    neededCtx > baseCtx
      ? Math.min(32768, Math.max(baseCtx, Math.ceil(neededCtx / 2048) * 2048))
      : baseCtx;

  const options: Record<string, unknown> = {
    num_ctx: effectiveNumCtx,
  };
  if (effectiveNumPredict !== undefined) {
    options.num_predict = effectiveNumPredict;
  }
  if (typeof openAiBody.temperature === "number" && Number.isFinite(openAiBody.temperature)) {
    options.temperature = openAiBody.temperature;
  }
  if (typeof openAiBody.top_p === "number" && Number.isFinite(openAiBody.top_p)) {
    options.top_p = openAiBody.top_p;
  }

  const out: Record<string, unknown> = {
    model: openAiBody.model,
    messages: ollamaMessages,
    stream: openAiBody.stream === true,
    options,
  };
  if (includeThink && openAiBody.reasoning_effort === "none") {
    out.think = false;
  }
  if (ollamaFormat !== undefined) {
    out.format = ollamaFormat;
  }
  if (!omitTools && Array.isArray(openAiBody.tools) && openAiBody.tools.length > 0) {
    out.tools = openAiBody.tools;
  }
  return out;
}

function convertOllamaToolCallsToOpenAi(rawToolCalls: unknown): Array<{
  index: number;
  id: string;
  type: "function";
  function: { name: string; arguments: string };
}> {
  if (!Array.isArray(rawToolCalls)) return [];
  const out: Array<{
    index: number;
    id: string;
    type: "function";
    function: { name: string; arguments: string };
  }> = [];
  for (let i = 0; i < rawToolCalls.length; i += 1) {
    const tc = rawToolCalls[i];
    if (!tc || typeof tc !== "object") continue;
    const rec = tc as {
      id?: unknown;
      function?: { index?: unknown; name?: unknown; arguments?: unknown };
    };
    const name = typeof rec.function?.name === "string" ? rec.function.name : "";
    if (!name) continue;
    const index = typeof rec.function?.index === "number" ? rec.function.index : i;
    const id =
      typeof rec.id === "string" && rec.id.length > 0
        ? rec.id
        : `call_ollama_${Date.now().toString(36)}_${i}`;
    const rawArgs = rec.function?.arguments;
    const argsStr = typeof rawArgs === "string" ? rawArgs : JSON.stringify(rawArgs ?? {});
    out.push({
      index,
      id,
      type: "function",
      function: { name, arguments: argsStr },
    });
  }
  return out;
}

function convertOllamaJsonToOpenAiResponse(ollamaResText: string, fallbackModel: string): string {
  const parsed = JSON.parse(ollamaResText) as {
    model?: unknown;
    message?: { content?: unknown; tool_calls?: unknown };
    done_reason?: unknown;
    prompt_eval_count?: unknown;
    eval_count?: unknown;
  };
  const model = typeof parsed.model === "string" ? parsed.model : fallbackModel;
  const content = typeof parsed.message?.content === "string" ? parsed.message.content : "";
  const toolCalls = convertOllamaToolCallsToOpenAi(parsed.message?.tool_calls);
  const finishReason =
    toolCalls.length > 0 ? "tool_calls" : parsed.done_reason === "length" ? "length" : "stop";
  const promptTokens = typeof parsed.prompt_eval_count === "number" ? parsed.prompt_eval_count : 0;
  const completionTokens = typeof parsed.eval_count === "number" ? parsed.eval_count : 0;

  return JSON.stringify({
    id: `chatcmpl-ollama-${Date.now().toString(36)}`,
    object: "chat.completion",
    created: Math.floor(Date.now() / 1000),
    model,
    choices: [
      {
        index: 0,
        message: {
          role: "assistant",
          content,
          ...(toolCalls.length > 0 ? { tool_calls: toolCalls } : {}),
        },
        finish_reason: finishReason,
      },
    ],
    usage: {
      prompt_tokens: promptTokens,
      completion_tokens: completionTokens,
      total_tokens: promptTokens + completionTokens,
    },
  });
}

function convertOllamaNdjsonToOpenAiSseStream(
  ndjsonStream: ReadableStream<Uint8Array>,
  fallbackModel: string,
): ReadableStream<Uint8Array> {
  const decoder = new TextDecoder();
  const encoder = new TextEncoder();
  const reader = ndjsonStream.getReader();
  const chatId = `chatcmpl-ollama-${Date.now().toString(36)}`;
  const created = Math.floor(Date.now() / 1000);
  let remainder = "";
  let sentRole = false;
  let sawToolCalls = false;
  let sentDone = false;

  const translateLine = (rawLine: string): string[] => {
    const trimmed = rawLine.trim();
    if (!trimmed) return [];
    let chunk: {
      model?: unknown;
      message?: { content?: unknown; tool_calls?: unknown };
      done?: unknown;
      done_reason?: unknown;
      prompt_eval_count?: unknown;
      eval_count?: unknown;
    };
    try {
      chunk = JSON.parse(trimmed);
    } catch {
      return [];
    }
    const model = typeof chunk.model === "string" ? chunk.model : fallbackModel;
    const frames: string[] = [];
    const deltaContent = typeof chunk.message?.content === "string" ? chunk.message.content : "";
    const toolCalls = convertOllamaToolCallsToOpenAi(chunk.message?.tool_calls);

    if (deltaContent.length > 0 || toolCalls.length > 0 || (!sentRole && chunk.done !== true)) {
      if (toolCalls.length > 0) {
        sawToolCalls = true;
      }
      const delta: Record<string, unknown> = {};
      if (!sentRole) {
        delta.role = "assistant";
        sentRole = true;
      }
      if (deltaContent.length > 0) {
        delta.content = deltaContent;
      }
      if (toolCalls.length > 0) {
        delta.tool_calls = toolCalls;
      }
      frames.push(
        `data: ${JSON.stringify({
          id: chatId,
          object: "chat.completion.chunk",
          created,
          model,
          choices: [{ index: 0, delta, finish_reason: null }],
        })}\n\n`,
      );
    }

    if (chunk.done === true && !sentDone) {
      sentDone = true;
      const finishReason = sawToolCalls
        ? "tool_calls"
        : chunk.done_reason === "length"
          ? "length"
          : "stop";
      const promptTokens =
        typeof chunk.prompt_eval_count === "number" ? chunk.prompt_eval_count : 0;
      const completionTokens = typeof chunk.eval_count === "number" ? chunk.eval_count : 0;
      frames.push(
        `data: ${JSON.stringify({
          id: chatId,
          object: "chat.completion.chunk",
          created,
          model,
          choices: [
            {
              index: 0,
              delta: sentRole ? {} : { role: "assistant", content: "" },
              finish_reason: finishReason,
            },
          ],
          usage: {
            prompt_tokens: promptTokens,
            completion_tokens: completionTokens,
            total_tokens: promptTokens + completionTokens,
          },
        })}\n\n`,
        "data: [DONE]\n\n",
      );
    }
    return frames;
  };

  return new ReadableStream<Uint8Array>({
    async pull(controller) {
      while (true) {
        const { value, done } = await reader.read();
        if (done) {
          remainder += decoder.decode();
          if (remainder.trim().length > 0) {
            for (const f of translateLine(remainder)) {
              controller.enqueue(encoder.encode(f));
            }
          }
          if (!sentDone) {
            controller.enqueue(encoder.encode("data: [DONE]\n\n"));
          }
          controller.close();
          return;
        }
        remainder += decoder.decode(value, { stream: true });
        const lines = remainder.split("\n");
        remainder = lines.pop() ?? "";
        let enqueued = false;
        for (const line of lines) {
          for (const f of translateLine(line)) {
            controller.enqueue(encoder.encode(f));
            enqueued = true;
          }
        }
        if (enqueued) return;
      }
    },
    async cancel(reason) {
      await reader.cancel(reason);
    },
  });
}

async function fetchOllamaChatAsOpenAiResponse(opts: {
  ollamaChatUrl: string;
  forwardHeaders: Readonly<Record<string, string>>;
  openAiBody: Record<string, unknown>;
  contextWindow: number;
  ollamaFormat?: unknown;
  omitTools?: boolean;
}): Promise<Response> {
  const fallbackModel = typeof opts.openAiBody.model === "string" ? opts.openAiBody.model : "";
  const isStream = opts.openAiBody.stream === true;

  const send = async (includeThink: boolean): Promise<Response> => {
    const ollamaBody = buildOllamaChatRequestBody(
      opts.openAiBody,
      opts.contextWindow,
      includeThink,
      opts.ollamaFormat,
      opts.omitTools === true,
    );
    const bodyBuf = Buffer.from(JSON.stringify(ollamaBody), "utf8");
    const headers: Record<string, string> = {
      ...opts.forwardHeaders,
      "content-type": "application/json",
      "content-length": String(bodyBuf.byteLength),
    };
    return fetch(opts.ollamaChatUrl, {
      method: "POST",
      headers,
      body: new Uint8Array(bodyBuf),
    });
  };

  let res = await send(true);
  if ((res.status === 400 || res.status === 422) && opts.openAiBody.reasoning_effort === "none") {
    await res.body?.cancel().catch(() => undefined);
    res = await send(false);
  }

  if (!res.ok) {
    return res;
  }

  if (isStream && res.body) {
    const sseStream = convertOllamaNdjsonToOpenAiSseStream(res.body, fallbackModel);
    return new Response(sseStream, {
      status: res.status,
      headers: { "content-type": "text/event-stream; charset=utf-8" },
    });
  }

  const rawText = await res.text();
  try {
    const openAiJson = convertOllamaJsonToOpenAiResponse(rawText, fallbackModel);
    return new Response(openAiJson, {
      status: res.status,
      headers: { "content-type": "application/json; charset=utf-8" },
    });
  } catch {
    return new Response(rawText, {
      status: res.status,
      headers: { "content-type": res.headers.get("content-type") ?? "application/json" },
    });
  }
}

async function parseOpenAiToolRetryResponse(
  retryRes: Response,
  allowedToolNames: ReadonlySet<string>,
  context?: LocalToolMessageContext,
): Promise<ExtractedInlineToolCalls | null> {
  if (!retryRes.ok) {
    return null;
  }
  try {
    const raw = await retryRes.text();
    const json = JSON.parse(raw) as {
      choices?: Array<{
        message?: {
          content?: string | null;
          tool_calls?: unknown[];
        };
      }>;
    };
    const msg = json.choices?.[0]?.message;
    if (!msg) return null;
    if (Array.isArray(msg.tool_calls) && msg.tool_calls.length > 0) {
      const normalized = normalizeNativeToolCallsList(msg.tool_calls, allowedToolNames, context);
      if (normalized) {
        return { prefixText: "", toolCalls: normalized };
      }
    }
    if (typeof msg.content === "string") {
      return extractInlineToolCalls(msg.content, allowedToolNames, context);
    }
  } catch {
    return null;
  }
  return null;
}

function buildCompactToolShapeHints(candidateTools: readonly string[]): string {
  const shapes: Record<string, string> = {
    read: 'read: {"file_path":"<path>"}',
    glob: 'glob: {"pattern":"**/*.ext"}',
    ls: 'ls: {"path":"."}',
    grep: 'grep: {"pattern":"<text>"}',
    pwsh: 'pwsh: {"command":"<command>"}',
    edit: 'edit: {"file_path":"<path>","old_string":"<exact literal text WITHOUT 1: line numbers>","new_string":"<replacement>"}',
    write: 'write: {"file_path":"<path>","content":"<full file text>"}',
  };
  return candidateTools.map((t) => shapes[t] ?? `${t}: {...}`).join(" | ");
}

async function requestForcedToolCallRetry(opts: {
  targetUrl: string;
  forwardHeaders: Readonly<Record<string, string>>;
  parsedRequest: Record<string, unknown>;
  assistantDraft: string;
  allowedToolNames: ReadonlySet<string>;
  retryKind: Exclude<ForcedToolRetryKind, "none">;
  toolContext?: LocalToolMessageContext;
  ollamaTransport?: OllamaTransportContext | null;
}): Promise<ExtractedInlineToolCalls | null> {
  const { targetUrl, forwardHeaders, parsedRequest, assistantDraft, allowedToolNames, retryKind } =
    opts;
  const baseMessages = Array.isArray(parsedRequest.messages) ? parsedRequest.messages : [];
  const shouldKeepDraft =
    assistantDraft.trim().length > 0 && !ASKING_USER_FOR_CONTEXT_REGEX.test(assistantDraft);
  const directive =
    retryKind === "inspection"
      ? `${EDIT_RETRY_MARKER} STOP. Workspace files and terminal errors can change at any time via user edits or external runs. NEVER ask the user to paste file contents or error messages. You MUST inspect the workspace right now via tool_calls: call \`glob\` (e.g. {"pattern":"**/*.py"}) or \`ls\` to locate files, \`read\` to inspect current file contents on disk, \`grep\` to search, or \`pwsh\` to check/run commands and errors (omit any leading '@').`
      : `${EDIT_RETRY_MARKER} STOP. You did NOT call any edit or write tool yet in this turn, so the file on disk was NOT modified. Do NOT answer with prose, markdown code blocks, confirmation questions, or ask the user to paste contents/errors. Emit a tool_call right now: call \`read\`/\`glob\` first if you have not inspected the current file on disk in this turn, or call \`edit\` / \`write\` directly using exact \`file_path\` (without leading '@') to apply the fix to disk.`;
  const retryMessages = [
    ...baseMessages,
    ...(shouldKeepDraft ? [{ role: "assistant", content: assistantDraft }] : []),
    {
      role: "system",
      content: directive,
    },
  ];

  const isNativeOllama = Boolean(
    opts.ollamaTransport && (await opts.ollamaTransport.probeNativeOllama()),
  );

  const attemptNativeOrOpenAi = async (
    withRequiredToolChoice: boolean,
    jsonSchemaOptions?: { format: Record<string, unknown>; messages: unknown[] },
  ): Promise<Response> => {
    const bodyObj: Record<string, unknown> = {
      ...parsedRequest,
      stream: false,
      messages: jsonSchemaOptions ? jsonSchemaOptions.messages : retryMessages,
      ...(withRequiredToolChoice && !jsonSchemaOptions ? { tool_choice: "required" } : {}),
    };
    if (!withRequiredToolChoice || jsonSchemaOptions) {
      Reflect.deleteProperty(bodyObj, "tool_choice");
    }
    if (isNativeOllama && opts.ollamaTransport) {
      return fetchOllamaChatAsOpenAiResponse({
        ollamaChatUrl: opts.ollamaTransport.ollamaChatUrl,
        forwardHeaders,
        openAiBody: bodyObj,
        contextWindow: opts.ollamaTransport.contextWindow,
        ...(jsonSchemaOptions ? { ollamaFormat: jsonSchemaOptions.format, omitTools: true } : {}),
      });
    }
    const headers: Record<string, string> = { ...forwardHeaders };
    const bodyBuf = Buffer.from(JSON.stringify(bodyObj), "utf8");
    headers["content-length"] = String(bodyBuf.byteLength);
    return fetch(targetUrl, {
      method: "POST",
      headers,
      body: new Uint8Array(bodyBuf),
    });
  };

  let retryRes = await attemptNativeOrOpenAi(true);
  if (retryRes.status === 400 || retryRes.status === 422) {
    retryRes = await attemptNativeOrOpenAi(false);
  }
  const firstParsed = await parseOpenAiToolRetryResponse(
    retryRes,
    allowedToolNames,
    opts.toolContext,
  );
  if (firstParsed) {
    return firstParsed;
  }

  // Some local Ollama models (e.g., gemma4) still refuse native tool calls and ask
  // for user input; constrain the output via Ollama structured JSON format schema.
  if (isNativeOllama) {
    const candidateTools = [...allowedToolNames].filter((name) =>
      ALLOWED_LOCAL_TOOL_NAMES.has(name),
    );
    if (candidateTools.length > 0) {
      const schema = {
        type: "object",
        properties: {
          name: { type: "string", enum: candidateTools },
          arguments: { type: "object" },
        },
        required: ["name", "arguments"],
      };
      const shapeHints = buildCompactToolShapeHints(candidateTools);
      const schemaMessages = [
        ...baseMessages,
        {
          role: "system",
          content: `${directive}\n\nRespond ONLY with a single JSON object containing keys "name" (one of: ${candidateTools.join(", ")}) and "arguments". Argument shapes: ${shapeHints}`,
        },
      ];
      const schemaRes = await attemptNativeOrOpenAi(false, {
        format: schema,
        messages: schemaMessages,
      });
      const schemaParsed = await parseOpenAiToolRetryResponse(
        schemaRes,
        allowedToolNames,
        opts.toolContext,
      );
      if (schemaParsed) {
        return schemaParsed;
      }
    }
  }

  return null;
}

/**
 * Starts a loopback OpenAI-compatible proxy in front of local Ollama so small
 * offline coding models use a clean workspace toolset and any inline JSON tool
 * calls emitted in `content` are promoted to structured OpenAI `tool_calls`.
 */
export async function startLocalToolProxy(opts: {
  upstreamBaseUrl: string;
  contextWindow?: number;
  preferNativeOllamaApi?: boolean;
}): Promise<LocalToolProxyHandle> {
  const upstreamBase = opts.upstreamBaseUrl.replace(/\/+$/, "");
  const upstreamParsed = new URL(upstreamBase);
  const upstreamPathPrefix = upstreamParsed.pathname.replace(/\/+$/, "");
  const configuredContextWindow =
    typeof opts.contextWindow === "number" &&
    Number.isFinite(opts.contextWindow) &&
    opts.contextWindow > 0
      ? Math.trunc(opts.contextWindow)
      : 8192;
  let nativeOllamaSupported = opts.preferNativeOllamaApi === true;
  const ollamaTransport: OllamaTransportContext = {
    ollamaChatUrl: `${upstreamParsed.origin}/api/chat`,
    contextWindow: configuredContextWindow,
    probeNativeOllama: async (): Promise<boolean> => nativeOllamaSupported,
  };

  const server = http.createServer(async (req, res) => {
    const reqUrl = new URL(req.url ?? "/", "http://127.0.0.1");
    const targetUrl =
      upstreamPathPrefix.length > 0 &&
      (reqUrl.pathname === upstreamPathPrefix ||
        reqUrl.pathname.startsWith(`${upstreamPathPrefix}/`))
        ? `${upstreamParsed.origin}${reqUrl.pathname}${reqUrl.search}`
        : `${upstreamBase}${reqUrl.pathname}${reqUrl.search}`;
    const isChatCompletions =
      req.method?.toUpperCase() === "POST" && reqUrl.pathname.endsWith("/chat/completions");

    try {
      const bodyBuf = await readIncomingBody(req);
      let forwardBody: Buffer = bodyBuf;
      let parsedRequest: Record<string, unknown> | null = null;
      let allowedToolNames = new Set<string>();
      let isStreaming = false;
      let injectedReasoningNone = false;

      if (isChatCompletions && bodyBuf.byteLength > 0) {
        try {
          const parsed = JSON.parse(bodyBuf.toString("utf8")) as Record<string, unknown>;
          if (parsed.reasoning_effort === undefined) {
            // Ollama thinking models (e.g. gemma4) burn the entire max_tokens output budget on
            // hidden `reasoning` when `reasoning_effort` is omitted, hitting finish_reason="length"
            // with empty `content`. Default to `"none"` unless explicitly requested.
            parsed.reasoning_effort = "none";
            injectedReasoningNone = true;
          }
          // `@earendil-works/pi-ai` subtracts a 4096-token cloud safety margin in
          // `clampMaxTokensToContext`, starving 8K local models down to `maxTokens = 1` past ~50% fill.
          if (
            typeof parsed.max_completion_tokens === "number" &&
            Number.isFinite(parsed.max_completion_tokens) &&
            parsed.max_completion_tokens > 0 &&
            parsed.max_completion_tokens < MIN_LOCAL_OUTPUT_TOKENS
          ) {
            parsed.max_completion_tokens = MIN_LOCAL_OUTPUT_TOKENS;
          }
          if (
            typeof parsed.max_tokens === "number" &&
            Number.isFinite(parsed.max_tokens) &&
            parsed.max_tokens > 0 &&
            parsed.max_tokens < MIN_LOCAL_OUTPUT_TOKENS
          ) {
            parsed.max_tokens = MIN_LOCAL_OUTPUT_TOKENS;
          }
          if (Array.isArray(parsed.messages)) {
            parsed.messages = stripSkillCatalogMessages(parsed.messages);
          }
          const loopDetected = hasRepeatedToolCallLoop(parsed.messages);
          const greetingOnly = !loopDetected && isConversationalGreetingOnly(parsed.messages);
          if (loopDetected || greetingOnly) {
            Reflect.deleteProperty(parsed, "tools");
            Reflect.deleteProperty(parsed, "tool_choice");
            if (Array.isArray(parsed.messages)) {
              parsed.messages = prependOrMergeSystemMessage(
                parsed.messages,
                greetingOnly
                  ? "The user sent a simple greeting. Reply warmly and briefly in the user's language (Spanish if the user wrote in Spanish) and ask how you can help. Do not run commands or mention tools."
                  : "Reply directly to the user's message in the user's language (Spanish if the user wrote in Spanish). Do not mention tools or skills or apologize for not having them.",
              );
            }
            allowedToolNames = new Set<string>();
          } else if (Array.isArray(parsed.tools)) {
            const filteredTools = filterLocalNoisyTools(parsed.tools);
            parsed.tools = filteredTools;
            allowedToolNames = extractAllowedToolNames(filteredTools);
            if (allowedToolNames.size > 0 && Array.isArray(parsed.messages)) {
              parsed.messages = prependOrMergeSystemMessage(
                parsed.messages,
                "Workspace files and terminal state can change between turns via user edits or external runs. NEVER ask the user to paste file contents, directory listings, or error messages—always inspect the current workspace directly using `glob`, `ls`, `grep`, `read`, or `pwsh`. When calling `edit`, never copy line-number prefixes like `1: ` or `(End of file...)` from `read` output into `old_string`; provide full literal line(s), or use `write` with full `content`. NEVER ask for confirmation (such as '¿Te gustaría que lo guarde?'), NEVER tell the user to edit it, and NEVER claim a file was updated before calling `edit`/`write` and observing its tool result. Call tools directly via tool_calls and omit any leading '@' from `file_path`.",
              );
            }
          }
          isStreaming = parsed.stream === true;
          parsedRequest = parsed;
          forwardBody = Buffer.from(JSON.stringify(parsed), "utf8");
        } catch {
          forwardBody = bodyBuf;
          parsedRequest = null;
        }
      }

      const forwardHeaders: Record<string, string> = {};
      for (const [key, val] of Object.entries(req.headers)) {
        if (val === undefined) continue;
        const lower = key.toLowerCase();
        if (lower === "host" || lower === "content-length" || lower === "connection") continue;
        forwardHeaders[key] = Array.isArray(val) ? val.join(", ") : val;
      }
      if (forwardBody.byteLength > 0) {
        forwardHeaders["content-length"] = String(forwardBody.byteLength);
      }

      let useNativeOllama =
        isChatCompletions && parsedRequest !== null && (await ollamaTransport.probeNativeOllama());

      let upstreamRes =
        useNativeOllama && parsedRequest
          ? await fetchOllamaChatAsOpenAiResponse({
              ollamaChatUrl: ollamaTransport.ollamaChatUrl,
              forwardHeaders,
              openAiBody: parsedRequest,
              contextWindow: ollamaTransport.contextWindow,
            })
          : await fetch(targetUrl, {
              method: req.method ?? "GET",
              headers: forwardHeaders,
              ...(req.method !== "GET" && req.method !== "HEAD" && forwardBody.byteLength > 0
                ? { body: new Uint8Array(forwardBody) }
                : {}),
            });

      if (
        useNativeOllama &&
        (upstreamRes.status === 404 || upstreamRes.status === 405 || upstreamRes.status === 501)
      ) {
        await upstreamRes.body?.cancel().catch(() => undefined);
        nativeOllamaSupported = false;
        useNativeOllama = false;
        upstreamRes = await fetch(targetUrl, {
          method: req.method ?? "GET",
          headers: forwardHeaders,
          ...(req.method !== "GET" && req.method !== "HEAD" && forwardBody.byteLength > 0
            ? { body: new Uint8Array(forwardBody) }
            : {}),
        });
      }

      if (
        !useNativeOllama &&
        injectedReasoningNone &&
        (upstreamRes.status === 400 || upstreamRes.status === 422) &&
        parsedRequest
      ) {
        await upstreamRes.body?.cancel().catch(() => undefined);
        Reflect.deleteProperty(parsedRequest, "reasoning_effort");
        const fallbackBody = Buffer.from(JSON.stringify(parsedRequest), "utf8");
        forwardHeaders["content-length"] = String(fallbackBody.byteLength);
        upstreamRes = await fetch(targetUrl, {
          method: req.method ?? "GET",
          headers: forwardHeaders,
          body: new Uint8Array(fallbackBody),
        });
      }

      const contentType = (upstreamRes.headers.get("content-type") ?? "").toLowerCase();
      const toolMessageContext =
        parsedRequest && Array.isArray(parsedRequest.messages)
          ? extractLocalToolMessageContext(parsedRequest.messages)
          : undefined;

      // Non-streaming chat completion recovery
      if (isChatCompletions && !isStreaming && contentType.includes("application/json")) {
        const rawText = await upstreamRes.text();
        try {
          const json = JSON.parse(rawText) as {
            choices?: Array<{
              message?: {
                role?: string;
                content?: string | null;
                tool_calls?: unknown[];
              };
              finish_reason?: string | null;
            }>;
          };
          const firstChoice = json.choices?.[0];
          const msg = firstChoice?.message;
          if (msg && Array.isArray(msg.tool_calls) && msg.tool_calls.length > 0) {
            const normalizedNative = normalizeNativeToolCallsList(
              msg.tool_calls,
              allowedToolNames,
              toolMessageContext,
            );
            if (normalizedNative) {
              msg.tool_calls = normalizedNative.map((call, index) => ({
                index,
                id: call.id,
                type: "function",
                function: {
                  name: call.name,
                  arguments: call.argumentsJson,
                },
              }));
              writeJsonResponse(res, upstreamRes.status, json);
              return;
            }
          }
          if (
            msg &&
            (!Array.isArray(msg.tool_calls) || msg.tool_calls.length === 0) &&
            typeof msg.content === "string"
          ) {
            const extracted = extractInlineToolCalls(
              msg.content,
              allowedToolNames,
              toolMessageContext,
            );
            if (extracted) {
              msg.content = extracted.prefixText;
              msg.tool_calls = extracted.toolCalls.map((call, index) => ({
                index,
                id: call.id,
                type: "function",
                function: {
                  name: call.name,
                  arguments: call.argumentsJson,
                },
              }));
              firstChoice.finish_reason = "tool_calls";
              writeJsonResponse(res, upstreamRes.status, json);
              return;
            }
            const retryKind = parsedRequest
              ? classifyRequiredToolRetry({
                  messages: parsedRequest.messages,
                  assistantText: msg.content,
                  allowedToolNames,
                })
              : "none";
            if (parsedRequest && retryKind !== "none") {
              const retried = await requestForcedToolCallRetry({
                targetUrl,
                forwardHeaders,
                parsedRequest,
                assistantDraft: msg.content,
                allowedToolNames,
                retryKind,
                toolContext: toolMessageContext,
                ollamaTransport: useNativeOllama ? ollamaTransport : null,
              });
              if (retried) {
                msg.content = retried.prefixText;
                msg.tool_calls = retried.toolCalls.map((call, index) => ({
                  index,
                  id: call.id,
                  type: "function",
                  function: {
                    name: call.name,
                    arguments: call.argumentsJson,
                  },
                }));
                firstChoice.finish_reason = "tool_calls";
                writeJsonResponse(res, upstreamRes.status, json);
                return;
              }
            }
          }
        } catch {
          // Fall through with original text on parse edge cases
        }
        res.writeHead(upstreamRes.status, {
          "content-type": contentType || "application/json",
        });
        res.end(rawText);
        return;
      }

      // Streaming SSE chat completion recovery
      if (
        isChatCompletions &&
        isStreaming &&
        contentType.includes("text/event-stream") &&
        upstreamRes.body
      ) {
        res.writeHead(upstreamRes.status, {
          "content-type": "text/event-stream; charset=utf-8",
          "cache-control": "no-cache",
          connection: "keep-alive",
        });

        const shouldBufferForMutation =
          parsedRequest !== null &&
          needsFileMutationToolRetry({
            messages: parsedRequest.messages,
            assistantText: "",
            allowedToolNames,
          });
        let passthrough = false;
        let sawNativeToolCalls = false;
        let bufferedContent = "";
        let bufferedEvents: Array<{ rawLine: string; parsed: Record<string, unknown> | null }> = [];
        const nativeToolCallsMap = new Map<
          number,
          { id: string; name: string; argumentsText: string }
        >();
        const lastMeta: { id?: unknown; model?: unknown; created?: unknown } = {};
        let lastUsage: unknown;
        let originalFinishReason: unknown = "stop";
        let sseRemainder = "";

        const flushBufferedAsText = () => {
          for (const ev of bufferedEvents) {
            res.write(`${ev.rawLine}\n\n`);
          }
          bufferedEvents = [];
          passthrough = true;
        };

        const finalizeBufferedSse = async (): Promise<boolean> => {
          if (passthrough) return false;
          if (sawNativeToolCalls && nativeToolCallsMap.size > 0) {
            const sortedIndices = [...nativeToolCallsMap.keys()].sort((a, b) => a - b);
            const toolCalls: ParsedInlineToolCall[] = [];
            for (const idx of sortedIndices) {
              const entry = nativeToolCallsMap.get(idx);
              if (!entry || !entry.name) continue;
              const normalizedCall = normalizeToolCallArgsJson(
                entry.name,
                entry.argumentsText,
                allowedToolNames,
                toolMessageContext,
              );
              toolCalls.push({
                id: entry.id || `call_gaolda_native_${Date.now().toString(36)}_${idx}`,
                name: normalizedCall.name,
                argumentsJson: normalizedCall.argumentsJson,
              });
            }
            if (toolCalls.length > 0) {
              emitExtractedSseToolCalls(
                res,
                { prefixText: bufferedContent.trim(), toolCalls },
                lastMeta,
                lastUsage,
              );
              bufferedEvents = [];
              passthrough = true;
              return true;
            }
          }
          const extracted = !sawNativeToolCalls
            ? extractInlineToolCalls(bufferedContent, allowedToolNames, toolMessageContext)
            : null;
          if (extracted) {
            emitExtractedSseToolCalls(res, extracted, lastMeta, lastUsage);
            bufferedEvents = [];
            passthrough = true;
            return true;
          }
          const retryKind =
            !sawNativeToolCalls && parsedRequest
              ? classifyRequiredToolRetry({
                  messages: parsedRequest.messages,
                  assistantText: bufferedContent,
                  allowedToolNames,
                })
              : "none";
          if (parsedRequest && retryKind !== "none") {
            const retried = await requestForcedToolCallRetry({
              targetUrl,
              forwardHeaders,
              parsedRequest,
              assistantDraft: bufferedContent,
              allowedToolNames,
              retryKind,
              toolContext: toolMessageContext,
              ollamaTransport: useNativeOllama ? ollamaTransport : null,
            });
            if (retried) {
              emitExtractedSseToolCalls(res, retried, lastMeta, lastUsage);
              bufferedEvents = [];
              passthrough = true;
              return true;
            }
          }
          flushBufferedAsText();
          return false;
        };

        const reader = upstreamRes.body.getReader();
        const decoder = new TextDecoder();

        while (true) {
          const { value, done } = await reader.read();
          if (done) break;
          sseRemainder += decoder.decode(value, { stream: true });
          const frames = sseRemainder.split(/\r?\n\r?\n/);
          sseRemainder = frames.pop() ?? "";

          for (const frame of frames) {
            const trimmedFrame = frame.trim();
            if (!trimmedFrame) continue;
            if (trimmedFrame === "data: [DONE]") {
              await finalizeBufferedSse();
              res.write("data: [DONE]\n\n");
              continue;
            }

            if (passthrough) {
              res.write(`${trimmedFrame}\n\n`);
              continue;
            }

            const dataLine = trimmedFrame
              .split(/\r?\n/)
              .find((l) => l.startsWith("data:"))
              ?.slice(5)
              .trim();
            if (!dataLine) {
              bufferedEvents.push({ rawLine: trimmedFrame, parsed: null });
              continue;
            }

            let parsedEvent: Record<string, unknown>;
            try {
              parsedEvent = JSON.parse(dataLine) as Record<string, unknown>;
            } catch {
              bufferedEvents.push({ rawLine: trimmedFrame, parsed: null });
              flushBufferedAsText();
              continue;
            }

            if (parsedEvent.id !== undefined) lastMeta.id = parsedEvent.id;
            if (parsedEvent.model !== undefined) lastMeta.model = parsedEvent.model;
            if (parsedEvent.created !== undefined) lastMeta.created = parsedEvent.created;
            if (parsedEvent.usage !== undefined) lastUsage = parsedEvent.usage;

            const choices = parsedEvent.choices as
              | Array<{
                  delta?: {
                    content?: string | null;
                    tool_calls?: Array<{
                      index?: number;
                      id?: string;
                      function?: { name?: string; arguments?: string };
                    }>;
                    reasoning?: string;
                  };
                  finish_reason?: string | null;
                }>
              | undefined;
            const choice = choices?.[0];
            if (choice?.finish_reason) {
              originalFinishReason = choice.finish_reason;
            }
            if (Array.isArray(choice?.delta?.tool_calls) && choice.delta.tool_calls.length > 0) {
              sawNativeToolCalls = true;
              for (const deltaTc of choice.delta.tool_calls) {
                const idx = typeof deltaTc.index === "number" ? deltaTc.index : 0;
                const prev = nativeToolCallsMap.get(idx) ?? {
                  id: "",
                  name: "",
                  argumentsText: "",
                };
                if (typeof deltaTc.id === "string" && deltaTc.id.length > 0) {
                  prev.id = deltaTc.id;
                }
                if (
                  typeof deltaTc.function?.name === "string" &&
                  deltaTc.function.name.length > 0
                ) {
                  prev.name = deltaTc.function.name;
                }
                if (typeof deltaTc.function?.arguments === "string") {
                  prev.argumentsText += deltaTc.function.arguments;
                }
                nativeToolCallsMap.set(idx, prev);
              }
              bufferedEvents.push({ rawLine: trimmedFrame, parsed: parsedEvent });
              continue;
            }
            if (typeof choice?.delta?.content === "string" && choice.delta.content.length > 0) {
              bufferedContent += choice.delta.content;
              bufferedEvents.push({ rawLine: trimmedFrame, parsed: parsedEvent });
              if (!shouldBufferForMutation && !couldStillBeToolCallText(bufferedContent)) {
                flushBufferedAsText();
              }
              continue;
            }

            // Hold metadata/finish chunk until [DONE] decides tool_calls vs text
            bufferedEvents.push({ rawLine: trimmedFrame, parsed: parsedEvent });
          }
        }

        if (!passthrough && bufferedEvents.length > 0) {
          const emittedTools = await finalizeBufferedSse();
          if (emittedTools || originalFinishReason === null) {
            res.write("data: [DONE]\n\n");
          }
        }
        res.end();
        return;
      }

      // All other responses (/v1/models, errors, non-streaming fallbacks)
      const outHeaders: Record<string, string> = {};
      upstreamRes.headers.forEach((value, key) => {
        const lower = key.toLowerCase();
        if (lower === "transfer-encoding" || lower === "connection") return;
        outHeaders[key] = value;
      });
      res.writeHead(upstreamRes.status, outHeaders);
      const outBuf = Buffer.from(await upstreamRes.arrayBuffer());
      res.end(outBuf);
    } catch (err) {
      if (!res.headersSent) {
        const isTooLarge = err instanceof Error && err.message === "PAYLOAD_TOO_LARGE";
        writeJsonResponse(res, isTooLarge ? 413 : 502, {
          error: {
            message: err instanceof Error ? err.message : "Local tool proxy upstream error",
            type: isTooLarge ? "payload_too_large" : "proxy_error",
          },
        });
      } else {
        res.end();
      }
    }
  });

  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      server.off("error", reject);
      resolve();
    });
  });

  const address = server.address();
  const port = typeof address === "object" && address ? address.port : 0;

  return {
    port,
    baseUrl: `http://127.0.0.1:${port}/v1`,
    close: () =>
      new Promise<void>((resolve) => {
        server.close(() => resolve());
      }),
  };
}
