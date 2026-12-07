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

const EDIT_RETRY_MARKER = "[GAOLDA_EDIT_RETRY]";
const MAX_PROXY_BODY_BYTES = 16 * 1024 * 1024;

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
  /(?:ha sido actualizado|fue actualizado|archivo actualizado|he corregido|he actualizado|se ha guardado|guardado correctamente|has been updated|file (?:is |was )?updated|i have (?:updated|fixed|edited|saved)|te gustar[ií]a que lo guarde|quieres que lo guarde|deseas que lo guarde|please confirm|confirm if|you can use the .*(?:edit|write).* (?:function|tool)|puedes usar la herramienta)/i;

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

function normalizeToolCallArgsJson(toolName: string, rawArguments: string): string {
  try {
    const parsed = JSON.parse(rawArguments) as unknown;
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
      return JSON.stringify(
        normalizeToolCallArgsObject(toolName, parsed as Record<string, unknown>),
      );
    }
  } catch {
    // Preserve raw arguments if incomplete/non-JSON
  }
  return rawArguments;
}

function normalizeNativeToolCallsList(toolCalls: unknown[]): ParsedInlineToolCall[] | null {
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
    let argsJson = "{}";
    if (typeof rawArgs === "string") {
      argsJson = normalizeToolCallArgsJson(fnName, rawArgs);
    } else if (rawArgs && typeof rawArgs === "object" && !Array.isArray(rawArgs)) {
      argsJson = JSON.stringify(
        normalizeToolCallArgsObject(fnName, rawArgs as Record<string, unknown>),
      );
    }
    normalized.push({
      id:
        typeof rec.id === "string" && rec.id.length > 0
          ? rec.id
          : `call_gaolda_native_${Date.now().toString(36)}_${i}`,
      name: fnName,
      argumentsJson: argsJson,
    });
  }
  return normalized.length > 0 ? normalized : null;
}

function normalizeParsedToolObject(
  parsed: unknown,
  allowedToolNames: ReadonlySet<string>,
  index: number,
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

  const normalizedArgs = normalizeToolCallArgsObject(rawName, argsObject);

  return {
    id: `call_gaolda_local_${Date.now().toString(36)}_${index}`,
    name: rawName,
    argumentsJson: JSON.stringify(normalizedArgs),
  };
}

/**
 * Extracts inline JSON tool calls (bare JSON, `<tool_call>` XML wrappers, or
 * fenced ```json blocks) emitted as plain text by local Ollama models.
 */
export function extractInlineToolCalls(
  rawContent: string,
  allowedToolNames: ReadonlySet<string>,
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
    const call = normalizeParsedToolObject(parsed, allowedToolNames, toolCalls.length);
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

/**
 * Determines whether a local coding model replied with plain prose/code or a
 * fake confirmation instead of calling `edit`/`write` to apply requested file changes.
 */
export function needsFileMutationToolRetry(opts: {
  messages: unknown;
  assistantText: string;
  allowedToolNames: ReadonlySet<string>;
}): boolean {
  const { messages, assistantText, allowedToolNames } = opts;
  const hasMutationTool = [...MUTATION_TOOL_NAMES].some((name) => allowedToolNames.has(name));
  if (!hasMutationTool || !Array.isArray(messages)) {
    return false;
  }

  for (const msg of messages) {
    if (!msg || typeof msg !== "object") continue;
    const rec = msg as { role?: unknown; content?: unknown };
    if (rec.role === "system" && extractMessageText(rec.content).includes(EDIT_RETRY_MARKER)) {
      return false;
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
    return false;
  }

  const mutationCallSucceededById = new Map<string, boolean>();
  let sawAnyMutationTool = false;
  let sawSuccessfulMutationTool = false;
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
        if (MUTATION_TOOL_NAMES.has(name)) {
          sawAnyMutationTool = true;
          if (typeof tc.id === "string" && tc.id.length > 0) {
            mutationCallSucceededById.set(tc.id, true);
          } else {
            sawSuccessfulMutationTool = true;
          }
        }
      }
    } else if (rec.role === "tool") {
      const id = typeof rec.tool_call_id === "string" ? rec.tool_call_id : "";
      const text = extractMessageText(rec.content);
      const isErr = isToolErrorResultText(text);
      if (id && mutationCallSucceededById.has(id)) {
        mutationCallSucceededById.set(id, !isErr);
      } else if (sawAnyMutationTool && !isErr) {
        sawSuccessfulMutationTool = true;
      }
    }
  }

  if (sawSuccessfulMutationTool) {
    return false;
  }
  for (const ok of mutationCallSucceededById.values()) {
    if (ok) {
      return false;
    }
  }

  if (FAKE_COMPLETION_OR_DEFER_REGEX.test(assistantText)) {
    return true;
  }

  if (QUESTION_PREFIX_REGEX.test(lastUserText)) {
    return false;
  }

  if (MUTATION_INTENT_REGEX.test(lastUserText)) {
    return true;
  }

  if (AFFIRMATIVE_FOLLOWUP_REGEX.test(lastUserText)) {
    for (let i = lastUserIdx - 1; i >= 0; i -= 1) {
      const msg = messages[i];
      if (!msg || typeof msg !== "object") continue;
      const rec = msg as { role?: unknown; content?: unknown };
      if (rec.role === "assistant") {
        const prevText = extractMessageText(rec.content);
        if (prevText.length > 0) {
          return (
            FAKE_COMPLETION_OR_DEFER_REGEX.test(prevText) ||
            /```/.test(prevText) ||
            /[A-Za-z0-9_.-]+\.[A-Za-z0-9]{1,8}/.test(prevText)
          );
        }
        break;
      }
      if (rec.role === "user") {
        break;
      }
    }
  }

  return false;
}

async function requestForcedToolCallRetry(opts: {
  targetUrl: string;
  forwardHeaders: Readonly<Record<string, string>>;
  parsedRequest: Record<string, unknown>;
  assistantDraft: string;
  allowedToolNames: ReadonlySet<string>;
}): Promise<ExtractedInlineToolCalls | null> {
  const { targetUrl, forwardHeaders, parsedRequest, assistantDraft, allowedToolNames } = opts;
  const baseMessages = Array.isArray(parsedRequest.messages) ? parsedRequest.messages : [];
  const retryMessages = [
    ...baseMessages,
    ...(assistantDraft.trim().length > 0 ? [{ role: "assistant", content: assistantDraft }] : []),
    {
      role: "system",
      content: `${EDIT_RETRY_MARKER} STOP. You did NOT call any edit or write tool yet, so the file on disk was NOT modified. Do NOT answer with prose, markdown code blocks, confirmation questions, or claims that the file was updated. You MUST emit a tool_call right now: call \`read\` (only if you have not read the target file yet in this turn) or call \`edit\` / \`write\` directly using exact \`file_path\` (without leading '@') to apply the change to disk.`,
    },
  ];

  const attempt = async (withRequiredToolChoice: boolean): Promise<Response> => {
    const bodyObj: Record<string, unknown> = {
      ...parsedRequest,
      stream: false,
      messages: retryMessages,
      ...(withRequiredToolChoice ? { tool_choice: "required" } : {}),
    };
    if (!withRequiredToolChoice) {
      Reflect.deleteProperty(bodyObj, "tool_choice");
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

  let retryRes = await attempt(true);
  if (retryRes.status === 400 || retryRes.status === 422) {
    retryRes = await attempt(false);
  }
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
      const normalized = normalizeNativeToolCallsList(msg.tool_calls);
      if (normalized) {
        return { prefixText: "", toolCalls: normalized };
      }
    }
    if (typeof msg.content === "string") {
      return extractInlineToolCalls(msg.content, allowedToolNames);
    }
  } catch {
    return null;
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
}): Promise<LocalToolProxyHandle> {
  const upstreamBase = opts.upstreamBaseUrl.replace(/\/+$/, "");
  const upstreamParsed = new URL(upstreamBase);
  const upstreamPathPrefix = upstreamParsed.pathname.replace(/\/+$/, "");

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

      if (isChatCompletions && bodyBuf.byteLength > 0) {
        try {
          const parsed = JSON.parse(bodyBuf.toString("utf8")) as Record<string, unknown>;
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
                "When the user asks to fix, edit, update, save, or create a file, you MUST apply the change directly on disk via `edit` or `write` tool_calls—NEVER ask for confirmation (such as '¿Te gustaría que lo guarde?'), NEVER tell the user to edit it, and NEVER claim a file was updated before calling `edit`/`write` and observing its tool result. Always call `read` first to inspect exact file contents before calling `edit` or `write`—never guess `old_string`. Call tools directly via tool_calls and omit any leading '@' from `file_path`.",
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

      const upstreamRes = await fetch(targetUrl, {
        method: req.method ?? "GET",
        headers: forwardHeaders,
        ...(req.method !== "GET" && req.method !== "HEAD" && forwardBody.byteLength > 0
          ? { body: new Uint8Array(forwardBody) }
          : {}),
      });

      const contentType = (upstreamRes.headers.get("content-type") ?? "").toLowerCase();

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
            const normalizedNative = normalizeNativeToolCallsList(msg.tool_calls);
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
            const extracted = extractInlineToolCalls(msg.content, allowedToolNames);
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
            if (
              parsedRequest &&
              needsFileMutationToolRetry({
                messages: parsedRequest.messages,
                assistantText: msg.content,
                allowedToolNames,
              })
            ) {
              const retried = await requestForcedToolCallRetry({
                targetUrl,
                forwardHeaders,
                parsedRequest,
                assistantDraft: msg.content,
                allowedToolNames,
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
              toolCalls.push({
                id: entry.id || `call_gaolda_native_${Date.now().toString(36)}_${idx}`,
                name: entry.name,
                argumentsJson: normalizeToolCallArgsJson(entry.name, entry.argumentsText),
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
            ? extractInlineToolCalls(bufferedContent, allowedToolNames)
            : null;
          if (extracted) {
            emitExtractedSseToolCalls(res, extracted, lastMeta, lastUsage);
            bufferedEvents = [];
            passthrough = true;
            return true;
          }
          if (
            !sawNativeToolCalls &&
            parsedRequest &&
            needsFileMutationToolRetry({
              messages: parsedRequest.messages,
              assistantText: bufferedContent,
              allowedToolNames,
            })
          ) {
            const retried = await requestForcedToolCallRetry({
              targetUrl,
              forwardHeaders,
              parsedRequest,
              assistantDraft: bufferedContent,
              allowedToolNames,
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
