import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const desktopDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const srcTauriDir = path.join(desktopDir, "src-tauri");

test("tauri.conf.json enforces loopback-only CSP, identifier, icons, and valid frontendDist", () => {
  const conf = JSON.parse(fs.readFileSync(path.join(srcTauriDir, "tauri.conf.json"), "utf8"));
  assert.equal(conf.identifier, "com.gaolda.ide");
  assert.equal(conf.productName, "Gaolda IDE");
  assert.equal(conf.build.devUrl, "http://localhost:5173");

  const resolvedDist = path.resolve(srcTauriDir, conf.build.frontendDist);
  assert.equal(resolvedDist, path.resolve(desktopDir, "..", "..", "packages", "app-ui", "dist"));

  const csp = String(conf.app?.security?.csp ?? "");
  assert.match(csp, /default-src 'self'/);
  assert.match(csp, /connect-src[^;]*http:\/\/127\.0\.0\.1:\*/);
  assert.match(csp, /frame-src[^;]*http:\/\/127\.0\.0\.1:\*/);
  assert.equal(/\bhttps?:\/\/\*/.test(csp), false);

  const icons = conf.bundle?.icon ?? [];
  assert.ok(Array.isArray(icons) && icons.length > 0);
  for (const relIcon of icons) {
    assert.equal(fs.existsSync(path.join(srcTauriDir, relIcon)), true, `Missing icon: ${relIcon}`);
  }
});

test("capabilities/default.json enables core and dialog permissions for main window", () => {
  const cap = JSON.parse(
    fs.readFileSync(path.join(srcTauriDir, "capabilities", "default.json"), "utf8"),
  );
  assert.deepEqual(cap.windows, ["main"]);
  assert.ok(cap.permissions.includes("core:default"));
  assert.ok(cap.permissions.includes("dialog:default"));
});

test("desktop package.json depends on @gaolda/app-ui and avoids racing parallel vite build", () => {
  const pkg = JSON.parse(fs.readFileSync(path.join(desktopDir, "package.json"), "utf8"));
  assert.equal(pkg.devDependencies?.["@gaolda/app-ui"], "workspace:*");
  const buildScript = String(pkg.scripts?.build ?? "");
  assert.ok(buildScript.length > 0);
  assert.equal(
    /vite\s+build|@gaolda\/app-ui\s+build/.test(buildScript),
    false,
    `desktop build script must not invoke vite build directly: ${buildScript}`,
  );
});

test("tauri.conf.json configures monitor-adaptive startup window without hardcoded 1320x840 defaults", () => {
  const conf = JSON.parse(fs.readFileSync(path.join(srcTauriDir, "tauri.conf.json"), "utf8"));
  const windows = conf.app?.windows ?? [];
  assert.equal(windows.length, 1);
  const mainWin = windows[0];
  assert.equal(mainWin.label, "main");
  assert.equal(mainWin.visible, false, "main window must start hidden until sized to monitor");
  assert.equal(mainWin.minWidth, 720);
  assert.equal(mainWin.minHeight, 520);
  assert.equal(mainWin.resizable, true);
  assert.equal(mainWin.width, undefined, "tauri.conf.json must not hardcode a rigid default width");
  assert.equal(
    mainWin.height,
    undefined,
    "tauri.conf.json must not hardcode a rigid default height",
  );
});
