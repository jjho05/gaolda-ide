import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import {
  classifyProcesses,
  evaluateRamBudget,
  parseLinuxProcStatusRssKb,
  parsePosixPsOutput,
  parseWindowsProcessJson,
  runBenchCli,
} from "../bench-ram.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const BENCH_SCRIPT_PATH = path.resolve(__dirname, "../bench-ram.mjs");

test("evaluateRamBudget enforces Eco 150/200 MB App and 420/600 MB IDE limits", () => {
  assert.equal(evaluateRamBudget("app", 138).status, "pass");
  assert.equal(evaluateRamBudget("app", 180).status, "warn");
  assert.equal(evaluateRamBudget("app", 215).status, "fail");
  assert.equal(evaluateRamBudget("ide", 390).status, "pass");
  assert.equal(evaluateRamBudget("ide", 620).status, "fail");
});

test("evaluateRamBudget enforces balanced, performance, and plan-b profiles with exact boundaries", () => {
  // Eco exact boundaries
  assert.deepEqual(evaluateRamBudget("app", 150, "eco"), {
    mode: "app",
    profile: "eco",
    rssMb: 150,
    targetMb: 150,
    hardMaxMb: 200,
    status: "pass",
  });
  assert.equal(evaluateRamBudget("app", 200, "eco").status, "warn");
  assert.equal(evaluateRamBudget("app", 200.1, "eco").status, "fail");
  assert.equal(evaluateRamBudget("ide", 420, "eco").status, "pass");
  assert.equal(evaluateRamBudget("ide", 600, "eco").status, "warn");

  // Balanced: app 220/320, ide 650/900
  assert.deepEqual(evaluateRamBudget("app", 220, "balanced"), {
    mode: "app",
    profile: "balanced",
    rssMb: 220,
    targetMb: 220,
    hardMaxMb: 320,
    status: "pass",
  });
  assert.equal(evaluateRamBudget("app", 280, "balanced").status, "warn");
  assert.equal(evaluateRamBudget("app", 321, "balanced").status, "fail");
  assert.equal(evaluateRamBudget("ide", 650, "balanced").status, "pass");
  assert.equal(evaluateRamBudget("ide", 900, "balanced").status, "warn");
  assert.equal(evaluateRamBudget("ide", 901, "balanced").status, "fail");

  // Performance: app 320/480, ide 1024/1536
  assert.equal(evaluateRamBudget("app", 320, "performance").status, "pass");
  assert.equal(evaluateRamBudget("app", 480, "performance").status, "warn");
  assert.equal(evaluateRamBudget("app", 481, "performance").status, "fail");
  assert.equal(evaluateRamBudget("ide", 1024, "performance").status, "pass");
  assert.equal(evaluateRamBudget("ide", 1536, "performance").status, "warn");
  assert.equal(evaluateRamBudget("ide", 1537, "performance").status, "fail");

  // Plan B (Lazy Electron ceiling): app 190/240, ide 480/550
  assert.deepEqual(evaluateRamBudget("app", 190, "plan-b"), {
    mode: "app",
    profile: "plan-b",
    rssMb: 190,
    targetMb: 190,
    hardMaxMb: 240,
    status: "pass",
  });
  assert.equal(evaluateRamBudget("app", 240, "plan-b").status, "warn");
  assert.equal(evaluateRamBudget("app", 241, "plan-b").status, "fail");
  assert.equal(evaluateRamBudget("ide", 480, "plan-b").status, "pass");
  assert.equal(evaluateRamBudget("ide", 550, "plan-b").status, "warn");
  assert.equal(evaluateRamBudget("ide", 551, "plan-b").status, "fail");
});

test("evaluateRamBudget rejects invalid mode, profile, or rssMb", () => {
  assert.throws(() => evaluateRamBudget("desktop", 100), /mode/i);
  assert.throws(() => evaluateRamBudget("app", 100, "ultra"), /profile/i);
  assert.throws(() => evaluateRamBudget("app", -1, "eco"), /rssMb/i);
  assert.throws(() => evaluateRamBudget("app", Number.NaN, "eco"), /rssMb/i);
});

test("parsePosixPsOutput parses macOS and Linux ps output preserving spaces in commands", () => {
  const sample = [
    "  101     1  40960 /Applications/Gaolda IDE.app/Contents/MacOS/Gaolda IDE",
    "  102   101  51200 /System/Library/Frameworks/WebKit.framework/Versions/A/XPCServices/com.apple.WebKit.WebContent.xpc/Contents/MacOS/WebKitWebProcess",
    "  103   101  12288 /System/Library/Frameworks/WebKit.framework/WKWebView",
    "  104   101  16384 /usr/libexec/webkit2gtk-4.1/WebKitNetworkProcess",
    "  105     1  30720 node /Users/dev/Gaolda-IDE/packages/daemon/dist/index.js --gaolda-daemon",
    "  106   105 184320 node /Users/dev/Gaolda-IDE/packages/theia-ide/lib/backend/main.js --port=4000",
    "  200     1 102400 /Applications/Safari.app/Contents/MacOS/Safari",
    "  201   200  92160 /System/Library/Frameworks/WebKit.framework/WebKitWebProcess",
    "",
  ].join("\n");

  const parsed = parsePosixPsOutput(sample);
  assert.equal(parsed.length, 8);
  assert.deepEqual(parsed[0], {
    pid: 101,
    ppid: 1,
    rssKb: 40960,
    rssMb: 40,
    command: "/Applications/Gaolda IDE.app/Contents/MacOS/Gaolda IDE",
  });
  assert.equal(parsed[5].pid, 106);
  assert.equal(parsed[5].ppid, 105);
  assert.equal(parsed[5].rssMb, 180);
});

test("parseLinuxProcStatusRssKb extracts VmRSS in kB and returns null when absent", () => {
  const statusWithRss = [
    "Name:\tgaolda-desktop",
    "Umask:\t0022",
    "State:\tS (sleeping)",
    "Tgid:\t4412",
    "Pid:\t4412",
    "PPid:\t1",
    "VmPeak:\t  912340 kB",
    "VmSize:\t  854120 kB",
    "VmRSS:\t   65536 kB",
    "Threads:\t12",
  ].join("\n");

  assert.equal(parseLinuxProcStatusRssKb(statusWithRss), 65536);

  const kernelThreadStatus = ["Name:\tkthreadd", "Pid:\t2", "PPid:\t0", "Threads:\t1"].join("\n");
  assert.equal(parseLinuxProcStatusRssKb(kernelThreadStatus), null);
});

test("parseWindowsProcessJson parses single object, array, and null CommandLine", () => {
  const singleJson = JSON.stringify({
    ProcessId: 4012,
    ParentProcessId: 1024,
    WorkingSetSize: 52428800,
    Name: "gaolda-desktop.exe",
    CommandLine: null,
  });

  const single = parseWindowsProcessJson(singleJson);
  assert.equal(single.length, 1);
  assert.deepEqual(single[0], {
    pid: 4012,
    ppid: 1024,
    rssKb: 51200,
    rssMb: 50,
    command: "gaolda-desktop.exe",
  });

  const arrayJson = JSON.stringify([
    {
      ProcessId: 4012,
      ParentProcessId: 1024,
      WorkingSetSize: 52428800,
      Name: "gaolda-desktop.exe",
      CommandLine: '"C:\\Program Files\\Gaolda IDE\\Gaolda IDE.exe"',
    },
    {
      ProcessId: 4088,
      ParentProcessId: 4012,
      WorkingSetSize: 73400320,
      Name: "msedgewebview2.exe",
      CommandLine:
        '"C:\\Program Files (x86)\\Microsoft\\EdgeWebView\\msedgewebview2.exe" --type=renderer',
    },
  ]);

  const arr = parseWindowsProcessJson(arrayJson);
  assert.equal(arr.length, 2);
  assert.equal(arr[0].rssMb, 50);
  assert.equal(arr[1].rssMb, 70);
  assert.equal(parseWindowsProcessJson("").length, 0);
});

test("classifyProcesses strictly isolates Gaolda own processes and WebView descendants from excluded workloads and foreign WebViews", () => {
  const processes = [
    // Gaolda desktop root
    { pid: 100, ppid: 1, rssKb: 40 * 1024, command: "/opt/Gaolda/gaolda-desktop" },
    // Direct WebView descendant
    {
      pid: 101,
      ppid: 100,
      rssKb: 30 * 1024,
      command: "/usr/libexec/webkit2gtk/WebKitNetworkProcess",
    },
    // Multi-hop WebView descendant (child of 101)
    { pid: 102, ppid: 101, rssKb: 50 * 1024, command: "/usr/libexec/webkit2gtk/WebKitWebProcess" },
    // Windows WebView2 descendant (if cross-OS fixture combined)
    {
      pid: 103,
      ppid: 100,
      rssKb: 25 * 1024,
      command: "C:\\WebView2\\msedgewebview2.exe --type=gpu-process",
    },
    // macOS WKWebView descendant
    {
      pid: 104,
      ppid: 100,
      rssKb: 15 * 1024,
      command: "/System/Library/Frameworks/WebKit.framework/WKWebView",
    },
    // Daemon + Theia backend
    {
      pid: 200,
      ppid: 1,
      rssKb: 28 * 1024,
      command: "node /repo/packages/daemon/dist/index.js gaolda-daemon",
    },
    {
      pid: 201,
      ppid: 200,
      rssKb: 140 * 1024,
      command: "node /repo/packages/theia-ide/lib/backend/main.js",
    },
    // Excluded local LLM servers (even if parented by daemon!)
    {
      pid: 300,
      ppid: 200,
      rssKb: 4096 * 1024,
      command: "/usr/local/bin/llama-server -m qwen.gguf",
    },
    { pid: 301, ppid: 1, rssKb: 2048 * 1024, command: "/usr/local/bin/ollama serve" },
    { pid: 302, ppid: 1, rssKb: 512 * 1024, command: "/usr/local/bin/lms server start" },
    // Excluded user language servers (even if parented by Theia backend!)
    {
      pid: 400,
      ppid: 201,
      rssKb: 250 * 1024,
      command: "node /repo/node_modules/.bin/typescript-language-server --stdio",
    },
    {
      pid: 401,
      ppid: 201,
      rssKb: 180 * 1024,
      command: "node /repo/node_modules/typescript/lib/tsserver.js",
    },
    { pid: 402, ppid: 201, rssKb: 300 * 1024, command: "/home/dev/.cargo/bin/rust-analyzer" },
    { pid: 403, ppid: 201, rssKb: 120 * 1024, command: "pyright-langserver --stdio" },
    { pid: 404, ppid: 201, rssKb: 90 * 1024, command: "pylsp" },
    { pid: 405, ppid: 201, rssKb: 200 * 1024, command: "clangd --background-index" },
    { pid: 406, ppid: 201, rssKb: 150 * 1024, command: "gopls" },
    {
      pid: 407,
      ppid: 201,
      rssKb: 400 * 1024,
      command: "java -jar jdtls/plugins/org.eclipse.equinox.launcher.jar",
    },
    { pid: 408, ppid: 201, rssKb: 60 * 1024, command: "eslint_d start" },
    // Foreign WebViews (Safari / Edge) — must be ignored completely (not Gaolda, not excluded LLM/LSP)
    {
      pid: 500,
      ppid: 1,
      rssKb: 200 * 1024,
      command: "/Applications/Safari.app/Contents/MacOS/Safari",
    },
    {
      pid: 501,
      ppid: 500,
      rssKb: 300 * 1024,
      command: "/System/Library/Frameworks/WebKit.framework/WebKitWebProcess",
    },
    {
      pid: 502,
      ppid: 500,
      rssKb: 150 * 1024,
      command: "C:\\Program Files (x86)\\Microsoft\\Edge\\msedgewebview2.exe",
    },
    // bench-ram script itself must never self-count
    {
      pid: 600,
      ppid: 1,
      rssKb: 35 * 1024,
      command: "node scripts/bench-ram.mjs --mode=ide --json",
    },
  ];

  const classified = classifyProcesses(processes);
  assert.deepEqual(
    classified.gaoldaProcesses.map((p) => p.pid).sort((a, b) => a - b),
    [100, 101, 102, 103, 104, 200, 201],
  );
  assert.equal(classified.gaoldaRssMb, 40 + 30 + 50 + 25 + 15 + 28 + 140);

  assert.deepEqual(
    classified.excludedProcesses.map((p) => p.pid).sort((a, b) => a - b),
    [300, 301, 302, 400, 401, 402, 403, 404, 405, 406, 407, 408],
  );
  assert.equal(
    classified.excludedRssMb,
    4096 + 2048 + 512 + 250 + 180 + 300 + 120 + 90 + 200 + 150 + 400 + 60,
  );
});

test("bench-ram CLI returns exit code 2 on invalid arguments and 0 on --help", () => {
  const helpRes = spawnSync(process.execPath, [BENCH_SCRIPT_PATH, "--help"], {
    encoding: "utf8",
  });
  assert.equal(helpRes.status, 0);
  assert.match(helpRes.stdout, /--mode=/);
  assert.match(helpRes.stdout, /--profile=/);

  const invalidRes = spawnSync(process.execPath, [BENCH_SCRIPT_PATH, "--mode=bogus"], {
    encoding: "utf8",
  });
  assert.equal(invalidRes.status, 2);
});

test("runBenchCli fails with exit code 1 and no-processes when 0 Gaolda processes are running", () => {
  const result = runBenchCli(["--mode=app", "--json"], {
    platform: "linux",
    sampleProcesses: () => [
      { pid: 900, ppid: 1, rssKb: 10240, command: "/opt/homebrew/opt/ollama/bin/ollama serve" },
    ],
  });
  assert.equal(result.exitCode, 1);
  const report = JSON.parse(result.stdout);
  assert.equal(report.status, "no-processes");
  assert.equal(report.gaoldaProcessCount, 0);
  assert.match(report.error, /no running gaolda/i);
  assert.match(result.stderr, /no running gaolda/i);
});

test("runBenchCli fails with exit code 1 and missing-ide-host in --mode=ide without a Theia backend", () => {
  const result = runBenchCli(["--mode=ide", "--json"], {
    platform: "linux",
    sampleProcesses: () => [
      { pid: 100, ppid: 1, rssKb: 40 * 1024, command: "/opt/Gaolda/gaolda-desktop" },
      {
        pid: 101,
        ppid: 1,
        rssKb: 30 * 1024,
        command: "node /repo/packages/daemon/dist/index.js",
      },
    ],
  });
  assert.equal(result.exitCode, 1);
  const report = JSON.parse(result.stdout);
  assert.equal(report.status, "missing-ide-host");
  assert.equal(report.gaoldaProcessCount, 2);
  assert.match(report.error, /theia/i);
  assert.match(result.stderr, /theia/i);
});

test("runBenchCli passes when required processes are present within budget and emits darwin launchd caveat", () => {
  const result = runBenchCli(["--mode=ide", "--json"], {
    platform: "darwin",
    sampleProcesses: () => [
      {
        pid: 100,
        ppid: 1,
        rssKb: 50 * 1024,
        command: "/Applications/Gaolda IDE.app/Contents/MacOS/Gaolda IDE",
      },
      {
        pid: 200,
        ppid: 1,
        rssKb: 150 * 1024,
        command: "node /repo/packages/theia-ide/lib/backend/main.js --port=4000",
      },
    ],
  });
  assert.equal(result.exitCode, 0);
  const report = JSON.parse(result.stdout);
  assert.equal(report.status, "pass");
  assert.equal(report.rssMb, 200);
  assert.ok(Array.isArray(report.notes));
  assert.ok(report.notes.some((note) => /launchd/i.test(note) && /WebKit/i.test(note)));
});

test("classifyProcesses handles macOS com.apple.WebKit.* XPC helpers and Linux WebKitGPUProcess accurately", () => {
  const processes = [
    {
      pid: 100,
      ppid: 1,
      rssKb: 50 * 1024,
      command: "/Applications/Gaolda IDE.app/Contents/MacOS/Gaolda IDE",
    },
    // Linux WebKitGPUProcess descendant
    {
      pid: 101,
      ppid: 100,
      rssKb: 20 * 1024,
      command: "/usr/libexec/webkit2gtk-4.1/WebKitGPUProcess",
    },
    // macOS XPC helpers spawned by launchd (ppid=1) with explicit Gaolda identifier
    {
      pid: 102,
      ppid: 1,
      rssKb: 40 * 1024,
      command:
        "/System/Library/Frameworks/WebKit.framework/Versions/A/XPCServices/com.apple.WebKit.WebContent.xpc/Contents/MacOS/com.apple.WebKit.WebContent -NSApplicationBundleIdentifier com.gaolda.ide",
    },
    {
      pid: 103,
      ppid: 1,
      rssKb: 12 * 1024,
      command:
        "/System/Library/Volumes/Preboot/Cryptexes/OS/System/Library/Frameworks/WebKit.framework/Versions/A/XPCServices/com.apple.WebKit.Networking.xpc/Contents/MacOS/com.apple.WebKit.Networking --host-app Gaolda IDE",
    },
    {
      pid: 104,
      ppid: 100,
      rssKb: 18 * 1024,
      command:
        "/System/Library/Frameworks/WebKit.framework/Versions/A/XPCServices/com.apple.WebKit.GPU.xpc/Contents/MacOS/com.apple.WebKit.GPU",
    },
    // Foreign launchd-parented com.apple.WebKit.WebContent without Gaolda identifier — must be ignored
    {
      pid: 500,
      ppid: 1,
      rssKb: 300 * 1024,
      command:
        "/System/Library/Frameworks/WebKit.framework/Versions/A/XPCServices/com.apple.WebKit.WebContent.xpc/Contents/MacOS/com.apple.WebKit.WebContent",
    },
  ];

  const classified = classifyProcesses(processes);
  assert.deepEqual(
    classified.gaoldaProcesses.map((p) => p.pid).sort((a, b) => a - b),
    [100, 101, 102, 103, 104],
  );
  assert.equal(classified.gaoldaRssMb, 50 + 20 + 40 + 12 + 18);
});

test("classifyProcesses does not misclassify unrelated dev tools inside a Gaolda IDE directory or referencing packages/theia-ide", () => {
  const processes = [
    {
      pid: 700,
      ppid: 1,
      rssKb: 120 * 1024,
      command: 'node "/Users/dev/Gaolda IDE/node_modules/.bin/vitest" run',
    },
    {
      pid: 701,
      ppid: 1,
      rssKb: 90 * 1024,
      command:
        'node "/Users/dev/Gaolda IDE/node_modules/.bin/tsc" -p packages/theia-ide/tsconfig.json --noEmit',
    },
    {
      pid: 702,
      ppid: 1,
      rssKb: 150 * 1024,
      command: '/usr/bin/code "/Users/dev/Gaolda IDE/packages/theia-ide/src/index.ts"',
    },
    {
      pid: 703,
      ppid: 1,
      rssKb: 10 * 1024,
      command: 'cat "/Users/dev/Gaolda IDE/README.md"',
    },
  ];

  const classified = classifyProcesses(processes);
  assert.equal(classified.gaoldaProcesses.length, 0);
  assert.equal(classified.gaoldaRssMb, 0);
});
