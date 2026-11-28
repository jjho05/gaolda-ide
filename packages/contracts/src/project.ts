import { createHash } from "node:crypto";
import { z } from "zod";

function collapseDotSegments(segments: readonly string[], allowLeadingParent: boolean): string[] {
  const stack: string[] = [];
  for (const segment of segments) {
    if (segment === "" || segment === ".") {
      continue;
    }
    if (segment === "..") {
      if (stack.length > 0 && stack[stack.length - 1] !== "..") {
        stack.pop();
      } else if (allowLeadingParent) {
        stack.push("..");
      }
      continue;
    }
    stack.push(segment);
  }
  return stack;
}

/**
 * Normalizes a repository filesystem path across Windows and POSIX hosts:
 * - Applies Unicode NFC normalization so decomposed and precomposed accents match.
 * - Converts Windows backslashes (`\`) to forward slashes (`/`).
 * - Collapses duplicate slashes while preserving a leading UNC `//server` prefix.
 * - Collapses `.` and `..` segments cleanly while clamping at roots (`/`, `C:/`, `//server/share`).
 * - Trims trailing slashes except on POSIX root (`/`) or Windows drive roots (`C:/`).
 */
export function normalizeRepoPath(rawPath: string): string {
  if (rawPath.length === 0) {
    return "";
  }

  const nfc = rawPath.normalize("NFC").replaceAll("\\", "/");
  if (/^\/\/[^/]/.test(nfc)) {
    const collapsed = `//${nfc.slice(2).replace(/\/{2,}/g, "/")}`;
    const parts = collapsed.slice(2).split("/").filter(Boolean);
    if (parts.length <= 1) {
      return parts.length === 1 ? `//${parts[0]}` : "//";
    }
    const uncRoot = `//${parts[0]}/${parts[1]}`;
    const rest = collapseDotSegments(parts.slice(2), false);
    return rest.length > 0 ? `${uncRoot}/${rest.join("/")}` : uncRoot;
  }

  const collapsed = nfc.replace(/\/{2,}/g, "/");

  const driveAbsMatch = /^([A-Za-z]:)\/(.*)$/.exec(collapsed);
  if (driveAbsMatch) {
    const drive = driveAbsMatch[1] ?? "";
    const rest = collapseDotSegments((driveAbsMatch[2] ?? "").split("/"), false);
    return rest.length > 0 ? `${drive}/${rest.join("/")}` : `${drive}/`;
  }

  const driveRelMatch = /^([A-Za-z]:)([^/].*)$/.exec(collapsed);
  if (driveRelMatch) {
    const drive = driveRelMatch[1] ?? "";
    const rest = collapseDotSegments((driveRelMatch[2] ?? "").split("/"), true);
    return rest.length > 0 ? `${drive}${rest.join("/")}` : `${drive}.`;
  }

  if (collapsed.startsWith("/")) {
    const rest = collapseDotSegments(collapsed.slice(1).split("/"), false);
    return rest.length > 0 ? `/${rest.join("/")}` : "/";
  }

  const rest = collapseDotSegments(collapsed.split("/"), true);
  return rest.length > 0 ? rest.join("/") : ".";
}

/**
 * Derives a deterministic 16-hex-character SHA-256 project identifier from a normalized path.
 */
export function deriveProjectId(normalizedPath: string): string {
  return createHash("sha256").update(normalizedPath).digest("hex").slice(0, 16);
}

/**
 * Registered Gaolda workspace project metadata.
 */
export const ProjectSchema = z.object({
  id: z.string().regex(/^[a-f0-9]{16}$/),
  name: z.string().min(1),
  path: z.string().min(1),
  createdAt: z.string().datetime({ offset: true }).optional(),
  lastOpenedAt: z.string().datetime({ offset: true }).nullable().default(null),
});

export type Project = z.infer<typeof ProjectSchema>;
