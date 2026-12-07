import { describe, expect, it } from "vitest";
import { buildGaoldaDshPatchYaml } from "../src/gaolda-dsh-patch.js";

describe("DSH plan-mode config validity", () => {
  it("emits a non-empty section for @deepseek-ai/dsh-plan-mode so session creation succeeds", () => {
    const yaml = buildGaoldaDshPatchYaml({
      gaoldaPluginPath: "/tmp/gaolda-plugin.js",
    });
    expect(yaml).toContain("name: '@deepseek-ai/dsh-plan-mode'");
    expect(yaml).toMatch(/name: '@deepseek-ai\/dsh-plan-mode'\n\s+config:\n\s+section:/);
  });
});
