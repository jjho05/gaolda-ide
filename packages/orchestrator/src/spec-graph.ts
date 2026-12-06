import fs from "node:fs";
import path from "node:path";
import {
  type ResourceProfile,
  SafeTaskIdSchema,
  type SpecCreateParams,
  SpecCreateParamsSchema,
  type SpecGraphEdge,
  type SpecGraphMode,
  type SpecGraphSnapshot,
  SpecGraphSnapshotSchema,
  type SpecNode,
  SpecNodeSchema,
  type SpecNodeStatus,
  SpecNodeStatusSchema,
  type SpecUpdateNodeParams,
  SpecUpdateNodeParamsSchema,
} from "@gaolda/contracts";

export class SpecGraphCycleError extends Error {
  readonly cyclePaths: string[][];
  constructor(cyclePaths: string[][]) {
    super(
      `Cannot execute Spec Graph DAG because dependency cycles were detected: ${cyclePaths.map((c) => c.join(" -> ")).join("; ")}`,
    );
    this.name = "SpecGraphCycleError";
    this.cyclePaths = cyclePaths;
  }
}

export class SpecGraphNotExecutableError extends Error {
  constructor() {
    super("Spec Graph is in Navigator mode. Switch mode to 'dag' to dispatch ready nodes.");
    this.name = "SpecGraphNotExecutableError";
  }
}

interface ParsedSpecFrontmatter {
  id: string;
  title: string;
  dependsOn: string[];
  status: SpecNodeStatus;
  mode: SpecGraphMode;
  agentProfile: string;
  worktree: string | null;
}

export function maxParallelWorkersForProfile(profile: ResourceProfile): number {
  if (profile === "performance") return 8;
  if (profile === "balanced") return 3;
  return 1;
}

function unquoteYaml(raw: string): string {
  const trimmed = raw.trim();
  if (
    (trimmed.startsWith('"') && trimmed.endsWith('"')) ||
    (trimmed.startsWith("'") && trimmed.endsWith("'"))
  ) {
    return trimmed.slice(1, -1);
  }
  return trimmed;
}

function quoteYamlIfNeeded(value: string): string {
  if (/[:#[\]{},&*?|>!%@`"'\\\n]/.test(value) || value.trim() !== value || value.length === 0) {
    return JSON.stringify(value);
  }
  return value;
}

/**
 * Parses a `.gaolda/specs/*.md` file with YAML frontmatter while keeping the Markdown body intact.
 */
export function parseSpecMarkdown(
  raw: string,
  fallbackId: string,
): { frontmatter: ParsedSpecFrontmatter; body: string } {
  const normalized = raw.replace(/\r\n/g, "\n");
  const match = normalized.match(/^---\n([\s\S]*?)\n---\n?([\s\S]*)$/);

  let id = fallbackId;
  let title = fallbackId;
  const dependsOn: string[] = [];
  let status: SpecNodeStatus = "pending";
  let mode: SpecGraphMode = "navigator";
  let agentProfile = "default";
  let worktree: string | null = null;
  let body = normalized;

  if (match) {
    const fmBlock = match[1] ?? "";
    body = match[2] ?? "";
    let inDependsList = false;

    for (const line of fmBlock.split("\n")) {
      const trimmed = line.trim();
      if (!trimmed || trimmed.startsWith("#")) continue;

      if (inDependsList && trimmed.startsWith("- ")) {
        const dep = unquoteYaml(trimmed.slice(2));
        if (SafeTaskIdSchema.safeParse(dep).success && !dependsOn.includes(dep)) {
          dependsOn.push(dep);
        }
        continue;
      }

      const kv = trimmed.match(/^([a-zA-Z0-9_-]+)\s*:\s*(.*)$/);
      if (!kv) {
        inDependsList = false;
        continue;
      }
      const key = (kv[1] ?? "").toLowerCase();
      const rawVal = (kv[2] ?? "").trim();
      inDependsList = false;

      if (key === "id") {
        const parsed = SafeTaskIdSchema.safeParse(unquoteYaml(rawVal));
        if (parsed.success) id = parsed.data;
      } else if (key === "title") {
        const v = unquoteYaml(rawVal);
        if (v.length > 0) title = v;
      } else if (key === "depends_on" || key === "dependson") {
        if (rawVal === "") {
          inDependsList = true;
        } else if (rawVal.startsWith("[") && rawVal.endsWith("]")) {
          const inner = rawVal.slice(1, -1).trim();
          if (inner.length > 0) {
            for (const part of inner.split(",")) {
              const dep = unquoteYaml(part);
              if (SafeTaskIdSchema.safeParse(dep).success && !dependsOn.includes(dep)) {
                dependsOn.push(dep);
              }
            }
          }
        }
      } else if (key === "status") {
        const parsed = SpecNodeStatusSchema.safeParse(unquoteYaml(rawVal));
        if (parsed.success) status = parsed.data;
      } else if (key === "mode") {
        const v = unquoteYaml(rawVal);
        if (v === "navigator" || v === "dag") mode = v;
      } else if (key === "agent_profile" || key === "agentprofile") {
        const v = unquoteYaml(rawVal);
        if (v.length > 0) agentProfile = v;
      } else if (key === "worktree") {
        const v = unquoteYaml(rawVal);
        worktree = v === "null" || v === "" ? null : v;
      }
    }
  } else {
    const heading = normalized.match(/^#\s+(.+)$/m);
    if (heading?.[1]) {
      title = heading[1].trim();
    }
  }

  return {
    frontmatter: {
      id,
      title,
      dependsOn,
      status,
      mode,
      agentProfile,
      worktree,
    },
    body,
  };
}

/**
 * Serializes a spec node back to canonical `.gaolda/specs/<id>.md` Markdown, preserving body verbatim.
 */
export function serializeSpecMarkdown(frontmatter: ParsedSpecFrontmatter, body: string): string {
  const depsInline =
    frontmatter.dependsOn.length === 0
      ? "[]"
      : `[${frontmatter.dependsOn.map((d) => quoteYamlIfNeeded(d)).join(", ")}]`;

  const lines = [
    "---",
    `id: ${quoteYamlIfNeeded(frontmatter.id)}`,
    `title: ${quoteYamlIfNeeded(frontmatter.title)}`,
    `depends_on: ${depsInline}`,
    `status: ${frontmatter.status}`,
    `mode: ${frontmatter.mode}`,
    `agent_profile: ${quoteYamlIfNeeded(frontmatter.agentProfile)}`,
    `worktree: ${frontmatter.worktree === null ? "null" : quoteYamlIfNeeded(frontmatter.worktree)}`,
    "---",
  ];

  const cleanBody = body.startsWith("\n") ? body.slice(1) : body;
  return cleanBody.length > 0
    ? `${lines.join("\n")}\n\n${cleanBody.trimEnd()}\n`
    : `${lines.join("\n")}\n`;
}

/**
 * Computes deterministic Kahn topological ordering and extracts cycle paths if cyclic.
 */
export function analyzeSpecDag(nodes: readonly { id: string; dependsOn: readonly string[] }[]): {
  topologicalOrder: string[];
  cyclePaths: string[][];
  cycleNodeIds: Set<string>;
} {
  const nodeIds = new Set(nodes.map((n) => n.id));
  const inDegree = new Map<string, number>();
  const dependents = new Map<string, string[]>();

  for (const n of nodes) {
    inDegree.set(n.id, 0);
    dependents.set(n.id, []);
  }

  for (const n of nodes) {
    for (const dep of n.dependsOn) {
      if (!nodeIds.has(dep)) continue;
      inDegree.set(n.id, (inDegree.get(n.id) ?? 0) + 1);
      dependents.get(dep)?.push(n.id);
    }
  }

  const queue: string[] = [];
  for (const [id, deg] of inDegree.entries()) {
    if (deg === 0) queue.push(id);
  }
  queue.sort((a, b) => a.localeCompare(b));

  const topologicalOrder: string[] = [];
  while (queue.length > 0) {
    const curr = queue.shift();
    if (!curr) break;
    topologicalOrder.push(curr);
    const nextList = [...(dependents.get(curr) ?? [])].sort((a, b) => a.localeCompare(b));
    for (const nextId of nextList) {
      const nextDeg = (inDegree.get(nextId) ?? 1) - 1;
      inDegree.set(nextId, nextDeg);
      if (nextDeg === 0) {
        queue.push(nextId);
        queue.sort((a, b) => a.localeCompare(b));
      }
    }
  }

  const cycleNodeIds = new Set<string>();
  const cyclePaths: string[][] = [];

  if (topologicalOrder.length < nodes.length) {
    const remaining = new Set(
      nodes.map((n) => n.id).filter((id) => !topologicalOrder.includes(id)),
    );
    const depsMap = new Map(nodes.map((n) => [n.id, n.dependsOn.filter((d) => remaining.has(d))]));

    const visited = new Set<string>();
    const onStack = new Set<string>();
    const stack: string[] = [];

    const dfs = (u: string) => {
      visited.add(u);
      onStack.add(u);
      stack.push(u);
      for (const v of depsMap.get(u) ?? []) {
        if (!visited.has(v)) {
          dfs(v);
        } else if (onStack.has(v)) {
          const idx = stack.indexOf(v);
          if (idx >= 0) {
            const cycle = [...stack.slice(idx), v];
            for (const item of cycle) cycleNodeIds.add(item);
            const sig = cycle.join("->");
            if (!cyclePaths.some((p) => p.join("->") === sig)) {
              cyclePaths.push(cycle);
            }
          }
        }
      }
      stack.pop();
      onStack.delete(u);
    };

    for (const id of [...remaining].sort((a, b) => a.localeCompare(b))) {
      if (!visited.has(id)) {
        dfs(id);
      }
    }
  }

  return { topologicalOrder, cyclePaths, cycleNodeIds };
}

function resolveSpecsDir(repoPath: string): string {
  return path.join(path.resolve(repoPath), ".gaolda", "specs");
}

function resolveSafeSpecFilePath(repoPath: string, specId: string): string {
  const safeId = SafeTaskIdSchema.parse(specId);
  const specsDir = resolveSpecsDir(repoPath);
  const target = path.resolve(specsDir, `${safeId}.md`);
  if (!target.startsWith(`${specsDir}${path.sep}`)) {
    throw new Error(`Spec path escapes .gaolda/specs: ${specId}`);
  }
  return target;
}

export interface LoadSpecGraphOptions {
  projectId: string;
  repoPath: string;
  mode: SpecGraphMode;
  profile: ResourceProfile;
}

/**
 * Loads all `.gaolda/specs/*.md` nodes for `repoPath`, builds the dependency graph,
 * detects cycles, and computes topological order + unblocked status for every node.
 */
export function loadSpecGraph(opts: LoadSpecGraphOptions): SpecGraphSnapshot {
  const specsDir = resolveSpecsDir(opts.repoPath);
  const parsedEntries: Array<{
    frontmatter: ParsedSpecFrontmatter;
    body: string;
    filePath: string;
    updatedAt: string;
  }> = [];

  if (fs.existsSync(specsDir)) {
    const entries = fs.readdirSync(specsDir, { withFileTypes: true });
    entries.sort((a, b) => a.name.localeCompare(b.name));
    for (const entry of entries) {
      if (!entry.isFile() || entry.isSymbolicLink() || !entry.name.endsWith(".md")) {
        continue;
      }
      const stem = entry.name.slice(0, -3);
      if (!SafeTaskIdSchema.safeParse(stem).success) {
        continue;
      }
      const fullPath = path.join(specsDir, entry.name);
      try {
        const st = fs.lstatSync(fullPath);
        if (!st.isFile() || st.isSymbolicLink()) continue;
        const raw = fs.readFileSync(fullPath, "utf8");
        const { frontmatter, body } = parseSpecMarkdown(raw, stem);
        parsedEntries.push({
          frontmatter,
          body,
          filePath: path.relative(path.resolve(opts.repoPath), fullPath).replaceAll("\\", "/"),
          updatedAt: st.mtime.toISOString(),
        });
      } catch {
        // Skip unreadable spec file
      }
    }
  }

  const byId = new Map(parsedEntries.map((e) => [e.frontmatter.id, e]));
  const { topologicalOrder, cyclePaths, cycleNodeIds } = analyzeSpecDag(
    parsedEntries.map((e) => ({ id: e.frontmatter.id, dependsOn: e.frontmatter.dependsOn })),
  );

  const edges: SpecGraphEdge[] = [];
  const nodes: SpecNode[] = parsedEntries.map((entry) => {
    const { frontmatter } = entry;
    const inCycle = cycleNodeIds.has(frontmatter.id);
    let allDepsDone = true;
    for (const dep of frontmatter.dependsOn) {
      const depEntry = byId.get(dep);
      const satisfied = depEntry?.frontmatter.status === "done";
      if (!satisfied) allDepsDone = false;
      edges.push({ from: dep, to: frontmatter.id, satisfied });
    }
    const unblocked = !inCycle && allDepsDone;

    return SpecNodeSchema.parse({
      id: frontmatter.id,
      title: frontmatter.title,
      filePath: entry.filePath,
      dependsOn: frontmatter.dependsOn,
      status: frontmatter.status,
      mode: frontmatter.mode,
      agentProfile: frontmatter.agentProfile,
      worktree: frontmatter.worktree,
      bodyPreview: entry.body.trim().slice(0, 400),
      unblocked,
      inCycle,
      updatedAt: entry.updatedAt,
    });
  });

  const activeWorkers = nodes.filter((n) => n.status === "running").length;

  return SpecGraphSnapshotSchema.parse({
    projectId: opts.projectId,
    repoPath: path.resolve(opts.repoPath),
    mode: opts.mode,
    nodes,
    edges,
    topologicalOrder,
    cyclePaths,
    maxParallelWorkers: maxParallelWorkersForProfile(opts.profile),
    activeWorkers,
  });
}

/**
 * Creates a new `.gaolda/specs/<id>.md` file atomically.
 */
export function createSpecNode(
  repoPath: string,
  rawParams: Omit<SpecCreateParams, "projectId"> & { projectId?: string },
): SpecNode {
  const params = SpecCreateParamsSchema.parse({
    ...rawParams,
    projectId: rawParams.projectId ?? "local",
  });
  const targetPath = resolveSafeSpecFilePath(repoPath, params.id);
  if (fs.existsSync(targetPath)) {
    throw new Error(`Spec node "${params.id}" already exists at ${targetPath}`);
  }
  fs.mkdirSync(path.dirname(targetPath), { recursive: true });
  const content = serializeSpecMarkdown(
    {
      id: params.id,
      title: params.title,
      dependsOn: params.dependsOn,
      status: params.status,
      mode: "navigator",
      agentProfile: params.agentProfile,
      worktree: null,
    },
    params.body,
  );
  const tmpPath = `${targetPath}.${process.pid}.${Date.now()}.tmp`;
  fs.writeFileSync(tmpPath, content, "utf8");
  fs.renameSync(tmpPath, targetPath);

  const st = fs.statSync(targetPath);
  return SpecNodeSchema.parse({
    id: params.id,
    title: params.title,
    filePath: path.relative(path.resolve(repoPath), targetPath).replaceAll("\\", "/"),
    dependsOn: params.dependsOn,
    status: params.status,
    mode: "navigator",
    agentProfile: params.agentProfile,
    worktree: null,
    bodyPreview: params.body.trim().slice(0, 400),
    unblocked: params.dependsOn.length === 0,
    inCycle: false,
    updatedAt: st.mtime.toISOString(),
  });
}

/**
 * Reads a single `.gaolda/specs/<nodeId>.md` file safely and returns both its parsed
 * metadata and its complete untruncated Markdown body (avoiding the 400-char preview limit).
 */
export function readSpecNode(repoPath: string, nodeId: string): { node: SpecNode; body: string } {
  const safeId = SafeTaskIdSchema.parse(nodeId);
  const targetPath = resolveSafeSpecFilePath(repoPath, safeId);
  if (!fs.existsSync(targetPath)) {
    throw new Error(`Spec node "${safeId}" not found.`);
  }
  const st = fs.lstatSync(targetPath);
  if (!st.isFile() || st.isSymbolicLink()) {
    throw new Error(`Spec node "${safeId}" must be a regular file.`);
  }
  const raw = fs.readFileSync(targetPath, "utf8");
  const { frontmatter, body } = parseSpecMarkdown(raw, safeId);
  const node = SpecNodeSchema.parse({
    id: frontmatter.id,
    title: frontmatter.title,
    filePath: path.relative(path.resolve(repoPath), targetPath).replaceAll("\\", "/"),
    dependsOn: frontmatter.dependsOn,
    status: frontmatter.status,
    mode: frontmatter.mode,
    agentProfile: frontmatter.agentProfile,
    worktree: frontmatter.worktree,
    bodyPreview: body.trim().slice(0, 400),
    unblocked: frontmatter.dependsOn.length === 0,
    inCycle: false,
    updatedAt: st.mtime.toISOString(),
  });
  return { node, body };
}

/**
 * Bidirectional Markdown sync: updates frontmatter fields (and optional body) of an existing
 * `.gaolda/specs/<nodeId>.md` file atomically while preserving the original body verbatim.
 */
export function updateSpecNode(
  repoPath: string,
  rawParams: Omit<SpecUpdateNodeParams, "projectId"> & { projectId?: string },
): SpecNode {
  const params = SpecUpdateNodeParamsSchema.parse({
    ...rawParams,
    projectId: rawParams.projectId ?? "local",
  });
  const targetPath = resolveSafeSpecFilePath(repoPath, params.nodeId);
  if (!fs.existsSync(targetPath)) {
    throw new Error(`Spec node "${params.nodeId}" not found.`);
  }
  const existingRaw = fs.readFileSync(targetPath, "utf8");
  const { frontmatter, body } = parseSpecMarkdown(existingRaw, params.nodeId);

  const nextFrontmatter: ParsedSpecFrontmatter = {
    id: frontmatter.id,
    title: params.title ?? frontmatter.title,
    dependsOn: params.dependsOn ?? frontmatter.dependsOn,
    status: params.status ?? frontmatter.status,
    mode: frontmatter.mode,
    agentProfile: params.agentProfile ?? frontmatter.agentProfile,
    worktree: params.worktree !== undefined ? params.worktree : frontmatter.worktree,
  };
  const nextBody = params.body !== undefined ? params.body : body;

  const content = serializeSpecMarkdown(nextFrontmatter, nextBody);
  const tmpPath = `${targetPath}.${process.pid}.${Date.now()}.tmp`;
  fs.writeFileSync(tmpPath, content, "utf8");
  fs.renameSync(tmpPath, targetPath);

  const st = fs.statSync(targetPath);
  return SpecNodeSchema.parse({
    id: nextFrontmatter.id,
    title: nextFrontmatter.title,
    filePath: path.relative(path.resolve(repoPath), targetPath).replaceAll("\\", "/"),
    dependsOn: nextFrontmatter.dependsOn,
    status: nextFrontmatter.status,
    mode: nextFrontmatter.mode,
    agentProfile: nextFrontmatter.agentProfile,
    worktree: nextFrontmatter.worktree,
    bodyPreview: nextBody.trim().slice(0, 400),
    unblocked: false,
    inCycle: false,
    updatedAt: st.mtime.toISOString(),
  });
}

/**
 * Selects the next batch of unblocked ready/pending nodes in topological order respecting
 * the active hardware profile's concurrency ceiling (`eco: 1`, `balanced: 3`, `performance: 8`).
 */
export function selectReadyNodesForDispatch(snapshot: SpecGraphSnapshot): string[] {
  if (snapshot.mode !== "dag") {
    throw new SpecGraphNotExecutableError();
  }
  if (snapshot.cyclePaths.length > 0) {
    throw new SpecGraphCycleError(snapshot.cyclePaths);
  }
  const slots = Math.max(0, snapshot.maxParallelWorkers - snapshot.activeWorkers);
  if (slots === 0) {
    return [];
  }
  const nodeMap = new Map(snapshot.nodes.map((n) => [n.id, n]));
  const selected: string[] = [];
  for (const id of snapshot.topologicalOrder) {
    if (selected.length >= slots) break;
    const node = nodeMap.get(id);
    if (!node) continue;
    if (node.unblocked && (node.status === "pending" || node.status === "ready")) {
      selected.push(id);
    }
  }
  return selected;
}
