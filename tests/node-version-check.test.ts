import * as assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import * as fs from "node:fs";
import * as path from "node:path";
import { describe, it } from "node:test";

const SCRIPT = path.resolve("scripts/check-node-version.mjs");
const range = (JSON.parse(fs.readFileSync("package.json", "utf8")) as { engines: { node: string } }).engines.node;
const [major = 0, minor = 0, patch = 0] = range.replace(/^>=\s*/, "").split(".").map(Number);

function run(version: string): { status: number | null; stdout: string; stderr: string } {
  return spawnSync(process.execPath, [SCRIPT, version], { encoding: "utf8" });
}

describe("node version check", () => {
  it("stops with one line naming both versions on an older Node.js", () => {
    const result = run(`${major - 1}.99.99`);
    assert.equal(result.status, 1);
    assert.equal(result.stdout, "");
    const lines = result.stderr.trim().split("\n");
    assert.equal(lines.length, 1);
    assert.match(lines[0] ?? "", new RegExp(range.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")));
    assert.match(lines[0] ?? "", new RegExp(`${major - 1}\\.99\\.99`));
  });

  it("is silent on exactly the required version", () => {
    const result = run(`${major}.${minor}.${patch}`);
    assert.deepEqual([result.status, result.stdout, result.stderr], [0, "", ""]);
  });

  it("is silent on a newer version", () => {
    for (const version of [`${major}.${minor}.${patch + 1}`, `${major + 1}.0.0`]) {
      const result = run(version);
      assert.deepEqual([result.status, result.stdout, result.stderr], [0, "", ""]);
    }
  });
});
