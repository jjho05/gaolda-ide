import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { auditLicenses } from "../audit-licenses.mjs";
import { auditTelemetry } from "../audit-telemetry.mjs";

test("auditTelemetry flags forbidden analytics SDK in package.json", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "gaolda-tel-"));
  try {
    fs.writeFileSync(
      path.join(dir, "package.json"),
      JSON.stringify({ dependencies: { "posthog-js": "^1.0.0" } }),
    );
    const res = auditTelemetry(dir);
    assert.equal(res.ok, false);
    assert.ok(res.violations.length >= 1);
    assert.match(res.violations[0].reason, /posthog/i);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 });
  }
});

test("auditTelemetry flags hardcoded telemetry endpoint in source files", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "gaolda-tel-src-"));
  try {
    fs.mkdirSync(path.join(dir, "src"), { recursive: true });
    fs.writeFileSync(
      path.join(dir, "src", "client.ts"),
      'export const url = "https://telemetry.vscode.dev/ingest";\n',
    );
    const res = auditTelemetry(dir);
    assert.equal(res.ok, false);
    assert.match(res.violations[0].reason, /telemetry\.vscode/i);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 });
  }
});

test("auditTelemetry passes clean workspace with zero analytics", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "gaolda-tel-ok-"));
  try {
    fs.writeFileSync(
      path.join(dir, "package.json"),
      JSON.stringify({ name: "clean", license: "MIT", dependencies: { zod: "^3.24.0" } }),
    );
    fs.mkdirSync(path.join(dir, "src"), { recursive: true });
    fs.writeFileSync(path.join(dir, "src", "index.ts"), 'export const ok = "127.0.0.1";\n');
    const res = auditTelemetry(dir);
    assert.equal(res.ok, true);
    assert.deepEqual(res.violations, []);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 });
  }
});

test("auditLicenses flags AGPL-3.0, GPL-3.0, and SUL-1.0 manifests", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "gaolda-lic-"));
  try {
    fs.writeFileSync(
      path.join(dir, "package.json"),
      JSON.stringify({ name: "bad-agpl", license: "AGPL-3.0" }),
    );
    fs.mkdirSync(path.join(dir, "packages", "sub"), { recursive: true });
    fs.writeFileSync(
      path.join(dir, "packages", "sub", "package.json"),
      JSON.stringify({ name: "bad-sul", license: "SUL-1.0" }),
    );
    const res = auditLicenses(dir);
    assert.equal(res.ok, false);
    assert.equal(res.violations.length, 2);
    assert.match(res.violations[0].reason, /AGPL-3\.0/);
    assert.match(res.violations[1].reason, /SUL-1\.0/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 });
  }
});

test("auditLicenses allows MIT, Apache-2.0, and EPL-2.0 manifests", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "gaolda-lic-ok-"));
  try {
    fs.writeFileSync(
      path.join(dir, "package.json"),
      JSON.stringify({ name: "root", license: "MIT OR Apache-2.0" }),
    );
    fs.mkdirSync(path.join(dir, "packages", "theia-ide"), { recursive: true });
    fs.writeFileSync(
      path.join(dir, "packages", "theia-ide", "package.json"),
      JSON.stringify({ name: "@gaolda/theia-ide", license: "EPL-2.0" }),
    );
    const res = auditLicenses(dir);
    assert.equal(res.ok, true);
    assert.deepEqual(res.violations, []);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 });
  }
});
