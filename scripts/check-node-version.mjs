#!/usr/bin/env node
import * as fs from "node:fs";
import * as path from "node:path";
import { fileURLToPath } from "node:url";

/**
 * Stops early when the running Node.js is older than `engines.node` in package.json.
 * Only a `>=X[.Y[.Z]]` range is understood. An optional first argument replaces the
 * running version so the check can be tested without a second Node.js installation.
 */

const packagePath = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "package.json");
const range = JSON.parse(fs.readFileSync(packagePath, "utf8")).engines?.node;
const minimum = /^>=\s*(\d+)(?:\.(\d+))?(?:\.(\d+))?$/.exec(String(range ?? "").trim());
if (!minimum) {
  console.error(`check-node-version: unsupported engines.node range: ${String(range)}`);
  process.exit(2);
}

const required = [minimum[1], minimum[2], minimum[3]].map((part) => Number(part ?? 0));
const running = process.argv[2] ?? process.versions.node;
const actual = running.split(".").map((part) => Number.parseInt(part, 10) || 0);

let isOlder = false;
for (let i = 0; i < 3; i += 1) {
  const have = actual[i] ?? 0;
  const need = required[i] ?? 0;
  if (have !== need) {
    isOlder = have < need;
    break;
  }
}

if (isOlder) {
  console.error(`Node.js ${String(range)} is required, but this is Node.js ${running}.`);
  process.exit(1);
}
