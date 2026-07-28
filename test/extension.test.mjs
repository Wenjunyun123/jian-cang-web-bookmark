import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

test("browser extension uses narrow permissions and only talks to local JianCang", () => {
  const manifest = JSON.parse(
    fs.readFileSync(path.join(root, "browser-extension", "manifest.json"), "utf8")
  );
  assert.equal(manifest.manifest_version, 3);
  assert.deepEqual(manifest.permissions.sort(), ["activeTab", "scripting"]);
  assert.deepEqual(manifest.host_permissions.sort(), [
    "http://127.0.0.1:3000/*",
    "http://localhost:3000/*"
  ]);
  assert.equal(JSON.stringify(manifest).includes("<all_urls>"), false);
  assert.equal(JSON.stringify(manifest).includes("cookies"), false);
});
