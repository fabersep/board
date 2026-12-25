#!/usr/bin/env node
/**
 * Entry of `faber-board`. It checks Node.js before it loads the program (FR-03): Node.js links
 * every static import first, so an old version would fail there with an error that does not
 * name the cause. Keep static imports out of this file.
 */

const MIN_NODE_MAJOR = 24;
const running = process.versions.node;

if (Number.parseInt(running, 10) >= MIN_NODE_MAJOR) {
  const { main } = await import("./cli-main.js");
  await main();
} else {
  const message = [
    `Node.js ${MIN_NODE_MAJOR} or newer is required, but this is Node.js ${running} (${process.execPath}).`,
    `Install a newer version from https://nodejs.org, or with nvm: nvm install ${MIN_NODE_MAJOR}`,
    "Then install Board again with that version: npm install -g @fabersep/board",
  ].join("\n");
  const code = "UNSUPPORTED_OPERATION";
  process.stderr.write(process.argv.includes("--json")
    ? `${JSON.stringify({ ok: false, error: { code, message } })}\n`
    : `Error [${code}]: ${message}\n`);
  process.exitCode = 1;
}
