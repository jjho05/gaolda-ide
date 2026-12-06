import { z } from "zod";

/**
 * Frozen Ring 2 JSON-RPC 2.0 method names exposed by `@gaolda/daemon`.
 */
export const RPC_METHODS = [
  "daemon.status",
  "daemon.shutdown",
  "hardware.snapshot",
  "hardware.setProfile",
  "projects.list",
  "projects.register",
  "projects.remove",
  "projects.listFiles",
  "ide.status",
  "ide.ensure",
  "ide.hibernate",
  "agent.status",
  "agent.ensure",
  "agent.hibernate",
  "agent.clearSessions",
  "settings.get",
  "settings.set",
  "editorSettings.get",
  "editorSettings.set",
  "models.catalog",
  "models.searchHf",
  "models.list",
  "models.estimateRam",
  "models.download",
  "models.cancelDownload",
  "models.importLocal",
  "models.remove",
  "models.runtimeStatus",
  "models.runtimeCatalog",
  "models.installRuntime",
  "models.importRuntime",
  "models.load",
  "models.unload",
  "models.activeStatus",
  "providers.discover",
  "providers.list",
  "providers.save",
  "providers.deleteKey",
  "providers.test",
  "router.getConfig",
  "router.setConfig",
  "router.estimateTurnTokens",
  "trust.status",
  "trust.grant",
  "trust.revoke",
  "worktrees.list",
  "worktrees.create",
  "worktrees.diff",
  "worktrees.runTests",
  "worktrees.merge",
  "worktrees.discard",
  "worktrees.promoteToIde",
  "mcp.list",
  "mcp.save",
  "mcp.remove",
  "mcp.importConfigs",
  "mcp.listTools",
  "mcp.callTool",
  "skills.list",
  "clis.discover",
  "clis.sessions",
  "clis.start",
  "clis.sendInput",
  "clis.resize",
  "clis.stop",
  "clis.logs",
  "bus.publish",
  "bus.list",
  "cursor.fim",
  "cursor.resolveContext",
  "cursor.inlineEdit",
  "cursor.applyInlineEdit",
  "cursor.composer",
  "cursor.applyComposerChange",
  "cursor.setEditorContext",
  "cursor.getEditorContext",
  "extensions.listVsix",
  "extensions.installVsix",
  "extensions.removeVsix",
  "onboarding.discover",
  "onboarding.import",
  "specs.load",
  "specs.create",
  "specs.readNode",
  "specs.updateNode",
  "specs.setMode",
  "specs.dispatchReady",
  "browser.discover",
  "browser.status",
  "browser.launch",
  "browser.navigate",
  "browser.screenshot",
  "browser.console",
  "browser.network",
  "browser.domSnapshot",
  "browser.detectPorts",
  "browser.stop",
] as const;

export const RpcMethodSchema = z.enum(RPC_METHODS);
export type RpcMethod = z.infer<typeof RpcMethodSchema>;

/**
 * Standard JSON-RPC 2.0 request identifier schema.
 */
export const JsonRpcIdSchema = z.union([z.string(), z.number()]);
export type JsonRpcId = z.infer<typeof JsonRpcIdSchema>;

/**
 * JSON-RPC 2.0 request envelope constrained to the frozen Ring 2 `RpcMethod` union.
 */
export const JsonRpcRequestSchema = z.object({
  jsonrpc: z.literal("2.0"),
  id: JsonRpcIdSchema,
  method: RpcMethodSchema,
  params: z.record(z.string(), z.unknown()).default({}),
});
export type JsonRpcRequest = z.infer<typeof JsonRpcRequestSchema>;

/**
 * JSON-RPC 2.0 success response envelope.
 */
export const JsonRpcSuccessSchema = z.object({
  jsonrpc: z.literal("2.0"),
  id: JsonRpcIdSchema,
  result: z.unknown(),
});
export type JsonRpcSuccess = z.infer<typeof JsonRpcSuccessSchema>;

/**
 * JSON-RPC 2.0 error detail object.
 */
export const JsonRpcErrorObjectSchema = z.object({
  code: z.number().int(),
  message: z.string(),
  data: z.unknown().optional(),
});
export type JsonRpcErrorObject = z.infer<typeof JsonRpcErrorObjectSchema>;

/**
 * JSON-RPC 2.0 error response envelope.
 */
export const JsonRpcErrorSchema = z.object({
  jsonrpc: z.literal("2.0"),
  id: JsonRpcIdSchema.nullable(),
  error: JsonRpcErrorObjectSchema,
});
export type JsonRpcError = z.infer<typeof JsonRpcErrorSchema>;

/**
 * Discriminated union of valid JSON-RPC 2.0 responses.
 */
export const JsonRpcResponseSchema = z.union([JsonRpcSuccessSchema, JsonRpcErrorSchema]);
export type JsonRpcResponse = z.infer<typeof JsonRpcResponseSchema>;

/**
 * Standard JSON-RPC 2.0 error codes.
 */
export const JSON_RPC_ERROR_CODES = {
  PARSE_ERROR: -32700,
  INVALID_REQUEST: -32600,
  METHOD_NOT_FOUND: -32601,
  INVALID_PARAMS: -32602,
  INTERNAL_ERROR: -32603,
} as const;
