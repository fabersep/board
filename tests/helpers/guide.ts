import { spawn } from "node:child_process";
import * as path from "node:path";
import { stripVTControlCharacters } from "node:util";
import type { DisposableHome } from "./disposable.js";

/** Runs the guided setup in a real terminal and answers its prompts. */

const PTY_DRIVER = String.raw`
import errno, fcntl, json, os, pty, select, struct, subprocess, sys, termios, time

request = json.load(sys.stdin)
steps = request["steps"]
master, slave = pty.openpty()
fcntl.ioctl(slave, termios.TIOCSWINSZ, struct.pack("HHHH", request["rows"], request["columns"], 0, 0))
child = subprocess.Popen(sys.argv[1:], stdin=slave, stdout=slave, stderr=slave)
os.close(slave)
output = b""
start = 0
deadline = time.monotonic() + 25
try:
    while time.monotonic() < deadline:
        ready, _, _ = select.select([master], [], [], 0.1)
        if not ready:
            continue
        try:
            data = os.read(master, 8192)
        except OSError as error:
            if error.errno != errno.EIO:
                raise
            break
        if not data:
            break
        output += data
        while steps and steps[0][0].encode() in output[start:]:
            prompt, answer, *write = steps.pop(0)
            if write:
                with open(write[0], "w") as file:
                    file.write(write[1])
            # A step that only waits must not skip a prompt that arrived in the same read.
            start = len(output) if answer else output.index(prompt.encode(), start) + len(prompt.encode())
            os.write(master, answer.encode())
    if steps or child.poll() is None and time.monotonic() >= deadline:
        missing = steps[0][0] if steps else "process exit"
        raise RuntimeError("CLI did not reach " + missing)
    print(json.dumps({"status": child.wait(timeout=3), "output": output.decode(errors="replace")}))
finally:
    if child.poll() is None:
        child.kill()
        child.wait()
    os.close(master)
`;

export const DOWN = "\u001b[B";
export const UP = "\u001b[A";
export const ESC = "\u001b";

/** A step answers a prompt, optionally rewriting a file just before the answer is sent. */
export type Step = readonly [prompt: string, answer: string, file?: string, content?: string];

export function runGuide(home: DisposableHome, steps: readonly Step[], flags: readonly string[] = [], size = { rows: 60, columns: 200 }) {
  return new Promise<{ status: number; output: string; raw: string }>((resolve, reject) => {
    const cli = path.resolve("dist/cli.js");
    const child = spawn("python3", ["-c", PTY_DRIVER, process.execPath, cli, "init", ...flags], {
      cwd: home.rootDir, env: home.env, stdio: ["pipe", "pipe", "pipe"],
    });
    let output = "";
    let error = "";
    child.stdout.setEncoding("utf8").on("data", (value: string) => { output += value; });
    child.stderr.setEncoding("utf8").on("data", (value: string) => { error += value; });
    child.once("error", reject);
    child.once("close", (status) => {
      if (status !== 0) reject(new Error(error));
      else {
        const result = JSON.parse(output) as { status: number; output: string };
        resolve({ ...result, raw: result.output, output: stripVTControlCharacters(result.output) });
      }
    });
    child.stdin.on("error", reject);
    child.stdin.end(JSON.stringify({ ...size, steps: steps.map((step) => step.filter((part) => part !== undefined)) }));
  });
}

export const noPty = process.platform === "win32" ? "POSIX PTY required" : false;
