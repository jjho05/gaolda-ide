import { createRequire } from "node:module";
import path from "node:path";
import { describe, expect, it } from "vitest";

const req = createRequire(import.meta.url);
const ext = req(path.resolve(import.meta.dirname, "../src/gaolda-fim/extension.js")) as {
  buildRunCommandForFile: (filePath: string, platform?: NodeJS.Platform) => string | null;
};

describe("Gaolda Theia built-in cross-OS Code Runner", () => {
  it("builds POSIX commands safely for JS, TS, Python, Shell, Go, and C++", () => {
    expect(ext.buildRunCommandForFile("/tmp/my app/hello.js", "darwin")).toBe(
      "node '/tmp/my app/hello.js'",
    );
    expect(ext.buildRunCommandForFile("/tmp/hello.py", "linux")).toBe("python3 '/tmp/hello.py'");
    expect(ext.buildRunCommandForFile("/tmp/script.ts", "darwin")).toBe(
      "node --experimental-strip-types '/tmp/script.ts'",
    );
    expect(ext.buildRunCommandForFile("/tmp/run.sh", "linux")).toBe("bash '/tmp/run.sh'");
    expect(ext.buildRunCommandForFile("/tmp/main.go", "darwin")).toBe("go run '/tmp/main.go'");
    expect(ext.buildRunCommandForFile("/tmp/main.cpp", "linux")).toContain("c++ -std=c++17");
  });

  it("builds Windows-safe quoted commands for JS, Python, and PowerShell", () => {
    expect(ext.buildRunCommandForFile("C:\\Users\\José\\hello.py", "win32")).toBe(
      'python "C:\\Users\\José\\hello.py"',
    );
    expect(ext.buildRunCommandForFile("C:\\Users\\José\\app.js", "win32")).toBe(
      'node "C:\\Users\\José\\app.js"',
    );
    expect(ext.buildRunCommandForFile("C:\\Users\\José\\task.ps1", "win32")).toBe(
      'powershell -ExecutionPolicy Bypass -File "C:\\Users\\José\\task.ps1"',
    );
  });

  it("returns null for non-runnable files like README.md", () => {
    expect(ext.buildRunCommandForFile("/tmp/README.md", "darwin")).toBeNull();
  });
});
