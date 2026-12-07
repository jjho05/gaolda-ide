import { describe, expect, it } from "vitest";
import { pickRecommendedLocalModel } from "../src/components/OnboardingWizard.js";
import { formatShortcut, isMacPlatform, localizeShortcutText } from "../src/utils/shortcuts.js";

describe("Cross-OS shortcuts & Eco 1-click recommendation", () => {
  it("formats macOS vs Windows/Linux shortcuts accurately", () => {
    expect(isMacPlatform("MacIntel")).toBe(true);
    expect(isMacPlatform("Win32")).toBe(false);
    expect(isMacPlatform("Linux x86_64")).toBe(false);

    expect(formatShortcut("mod+alt+1", true)).toBe("⌘⌥1");
    expect(formatShortcut("mod+shift+p", true)).toBe("⌘⇧P");
    expect(formatShortcut("mod+,", true)).toBe("⌘,");

    expect(formatShortcut("mod+alt+1", false)).toBe("Ctrl+Alt+1");
    expect(formatShortcut("mod+shift+p", false)).toBe("Ctrl+Shift+P");
    expect(formatShortcut("mod+,", false)).toBe("Ctrl+,");

    expect(localizeShortcutText("Editar / Composer (⌘⌥K)", false)).toBe(
      "Editar / Composer (Ctrl+Alt+K)",
    );
    expect(localizeShortcutText("Ajustes unificados (⌘,)", true)).toBe("Ajustes unificados (⌘,)");
  });

  it("recommends the lightweight 1.5B model on 8 GB Eco instead of 14B", () => {
    const catalog = [
      {
        id: "qwen2.5-coder-1.5b",
        name: "Qwen2.5-Coder 1.5B",
        repoId: "Qwen/1.5B",
        fileName: "1.5b.gguf",
        quantization: "Q4_K_M",
        parameterLabel: "1.5B",
        sizeBytes: 1_120_000_000,
        sha256: "a".repeat(64),
        downloadUrl: "https://example.com/1.5b.gguf",
        minProfile: "eco" as const,
        defaultCtx: 8192,
        supportsFim: true,
        description: "eco",
      },
      {
        id: "qwen2.5-coder-7b",
        name: "Qwen2.5-Coder 7B",
        repoId: "Qwen/7B",
        fileName: "7b.gguf",
        quantization: "Q4_K_M",
        parameterLabel: "7B",
        sizeBytes: 4_680_000_000,
        sha256: "b".repeat(64),
        downloadUrl: "https://example.com/7b.gguf",
        minProfile: "balanced" as const,
        defaultCtx: 8192,
        supportsFim: true,
        description: "balanced",
      },
      {
        id: "qwen2.5-coder-14b",
        name: "Qwen2.5-Coder 14B",
        repoId: "Qwen/14B",
        fileName: "14b.gguf",
        quantization: "Q4_K_M",
        parameterLabel: "14B",
        sizeBytes: 8_988_110_272,
        sha256: "c".repeat(64),
        downloadUrl: "https://example.com/14b.gguf",
        minProfile: "performance" as const,
        defaultCtx: 16384,
        supportsFim: false,
        description: "perf",
      },
    ];

    expect(pickRecommendedLocalModel(catalog, "eco")?.id).toBe("qwen2.5-coder-1.5b");
    expect(pickRecommendedLocalModel(catalog, "balanced")?.id).toBe("qwen2.5-coder-7b");
    expect(pickRecommendedLocalModel(catalog, "performance")?.id).toBe("qwen2.5-coder-14b");
  });
});
