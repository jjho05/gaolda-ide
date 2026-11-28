import { createHash } from "node:crypto";
import { z } from "zod";

/**
 * Normalizes a repository filesystem path across Windows and POSIX hosts:
 * - Applies Unicode NFC normalization so decomposed and precomposed accents match.
 * - Converts Windows backslashes (`\`) to forward slashes (`/`).
 * - Collapses duplicate slashes while preserving a leading UNC `//server` prefix.
 * - Trims trailing slashes except on POSIX root (`/`) or Windows drive roots (`C:/`).
 */
export function normalizeRepoPath(rawPath: string): string {
  const nfc = rawPath.normalize("NFC").replaceAll("\\", "/");
  const isUnc = /^\/\/[^/]/.test(nfc);
  const collapsed = isUnc
    ? `//${nfc.slice(2).replace(/\/{2,}/g, "/")}`
    : nfc.replace(/\/{2,}/g, "/");

  if (collapsed === "/" || /^[A-Za-z]:\/$/.test(collapsed)) {
    return collapsed;
  }
  return collapsed.replace(/\/+$/, "");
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
