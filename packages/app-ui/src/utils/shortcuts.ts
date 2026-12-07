/**
 * OS-adaptive keyboard shortcut formatter so Windows & Linux users see
 * `Ctrl+Alt+1` / `Ctrl+Shift+P` instead of macOS `⌘⌥1` / `⌘⇧P` glyphs.
 */

export function isMacPlatform(platformOverride?: string): boolean {
  if (typeof platformOverride === "string") {
    return /mac|iphone|ipad|ipod/i.test(platformOverride);
  }
  if (typeof navigator === "undefined") {
    return false;
  }
  const nav = navigator as Navigator & { userAgentData?: { platform?: string } };
  const raw = nav.userAgentData?.platform || nav.platform || nav.userAgent || "";
  return /mac|iphone|ipad|ipod/i.test(raw);
}

/**
 * Formats a canonical shortcut chord (`"mod+alt+1"`, `"mod+shift+p"`, `"mod+,"`, `"mod+o"`)
 * into the native visual style for the active operating system.
 */
export function formatShortcut(chord: string, isMac = isMacPlatform()): string {
  const parts = chord
    .split("+")
    .map((p) => p.trim())
    .filter(Boolean);

  if (isMac) {
    return parts
      .map((p) => {
        const lower = p.toLowerCase();
        if (lower === "mod" || lower === "cmd" || lower === "meta") return "⌘";
        if (lower === "ctrl" || lower === "control") return "⌃";
        if (lower === "alt" || lower === "option") return "⌥";
        if (lower === "shift") return "⇧";
        return p.length === 1 ? p.toUpperCase() : p;
      })
      .join("");
  }

  return parts
    .map((p) => {
      const lower = p.toLowerCase();
      if (
        lower === "mod" ||
        lower === "cmd" ||
        lower === "meta" ||
        lower === "ctrl" ||
        lower === "control"
      ) {
        return "Ctrl";
      }
      if (lower === "alt" || lower === "option") return "Alt";
      if (lower === "shift") return "Shift";
      return p.length === 1 ? p.toUpperCase() : p;
    })
    .join("+");
}

/**
 * Replaces macOS glyph chords inside localized strings (e.g. `"(⌘⌥1)"`, `"(⌘,)"`, `"(⌘K)"`)
 * with Windows/Linux equivalents when running on non-macOS platforms.
 */
export function localizeShortcutText(text: string, isMac = isMacPlatform()): string {
  if (isMac) return text;
  return text
    .replaceAll("⌘⇧", "Ctrl+Shift+")
    .replaceAll("⇧⌘", "Ctrl+Shift+")
    .replaceAll("⌘⌥", "Ctrl+Alt+")
    .replaceAll("⌘", "Ctrl+")
    .replaceAll("⌥", "Alt+")
    .replaceAll("⇧", "Shift+");
}
