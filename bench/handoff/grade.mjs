// Runs the hidden checks of one task against a finished working copy: node grade.mjs <task> <dir>
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { tasks } from "./tasks.mjs";

const [id, dir] = process.argv.slice(2);
const task = tasks.find((t) => t.id === id);
const module = await import(pathToFileURL(join(dir, task.entry)).href).catch(() => null);
const result = {};
for (const [name, check] of Object.entries(task.checks)) {
  try { await check(module); result[name] = true; } catch { result[name] = false; }
}
process.stdout.write(JSON.stringify(result));
process.exit(0);
