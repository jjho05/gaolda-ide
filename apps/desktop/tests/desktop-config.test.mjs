import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import zlib from "node:zlib";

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

test("capabilities/default.json enables core, dialog, process, and updater permissions for main window", () => {
  const cap = JSON.parse(
    fs.readFileSync(path.join(srcTauriDir, "capabilities", "default.json"), "utf8"),
  );
  assert.deepEqual(cap.windows, ["main"]);
  assert.ok(cap.permissions.includes("core:default"));
  assert.ok(cap.permissions.includes("dialog:default"));
  assert.ok(cap.permissions.includes("process:default"));
  assert.ok(cap.permissions.includes("updater:default"));

  const conf = JSON.parse(fs.readFileSync(path.join(srcTauriDir, "tauri.conf.json"), "utf8"));
  assert.ok(conf.plugins?.updater?.pubkey);
  assert.deepEqual(conf.plugins?.updater?.endpoints, [
    "https://github.com/jjho05/gaolda-ide/releases/latest/download/latest.json",
  ]);

  const libRs = fs.readFileSync(path.join(srcTauriDir, "src", "lib.rs"), "utf8");
  for (const menuId of [
    '"app.about"',
    '"app.check_updates"',
    '"help.about"',
    '"help.check_updates"',
  ]) {
    assert.ok(libRs.includes(menuId), `lib.rs must register native menu item ${menuId}`);
  }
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

function readPngTopLeftAlpha(pngPath) {
  const buf = fs.readFileSync(pngPath);
  let pos = 8;
  let bitDepth = 0;
  let colorType = 0;
  const idatChunks = [];
  while (pos < buf.length) {
    const length = buf.readUInt32BE(pos);
    const type = buf.subarray(pos + 4, pos + 8).toString("ascii");
    const data = buf.subarray(pos + 8, pos + 8 + length);
    if (type === "IHDR") {
      bitDepth = data[8];
      colorType = data[9];
    } else if (type === "IDAT") {
      idatChunks.push(data);
    }
    pos += 12 + length;
  }
  assert.equal(bitDepth, 8, `${path.basename(pngPath)} must be 8-bit PNG`);
  assert.equal(colorType, 6, `${path.basename(pngPath)} must be RGBA (colorType 6)`);
  const raw = zlib.inflateSync(Buffer.concat(idatChunks));
  // At (0, 0), left=0 and up=0 for all PNG scanline filter types (0..4), so raw[4] is exact alpha.
  return raw[4];
}

test("desktop PNG app icons keep transparent corners (no opaque white square behind squircle)", () => {
  for (const name of ["icon.png", "32x32.png", "64x64.png", "128x128.png", "128x128@2x.png"]) {
    const alpha = readPngTopLeftAlpha(path.join(srcTauriDir, "icons", name));
    assert.equal(
      alpha,
      0,
      `${name} corner (0,0) must be fully transparent (alpha=0), got ${alpha}`,
    );
  }
});
