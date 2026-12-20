import { spawn } from "node:child_process";
import { BoardError } from "../domain/errors.js";

/**
 * Answer Vikunja's two password prompts (`user create`) over a pseudo-terminal from
 * the base system (`/usr/bin/script`). `cat` sits in front because `script` needs a
 * pipe, not a socket, as its input. The password travels only through that pipe:
 * never in process arguments, and tool output is never included in errors.
 */
export function answerPasswordPrompts(
  command: string,
  args: readonly string[],
  password: string,
  options: { readonly cwd: string; readonly env: NodeJS.ProcessEnv; readonly timeoutMs: number },
): Promise<void> {
  return new Promise((resolve, reject) => {
    const child = spawn("/bin/sh", ["-c", '/bin/cat | /usr/bin/script -q /dev/null "$0" "$@"', command, ...args], {
      cwd: options.cwd,
      env: options.env,
      stdio: ["pipe", "pipe", "pipe"],
    });
    let output = "";
    let stage = 0;
    let settled = false;
    const finish = (err?: Error): void => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (!child.stdin.destroyed) child.stdin.end();
      output = "";
      if (err === undefined) resolve();
      else reject(err);
    };
    const timer = setTimeout(() => {
      child.kill("SIGTERM");
      finish(new BoardError({ code: "PROVIDER_ERROR", message: "Creating the first Vikunja account timed out." }));
    }, options.timeoutMs);
    child.stdout.on("data", (chunk: Buffer) => {
      output += chunk.toString("utf8");
      if (stage === 0 && output.includes("Enter Password:")) {
        stage = 1;
        child.stdin.write(`${password}\n`);
      } else if (stage === 1 && output.includes("Confirm Password:")) {
        stage = 2;
        child.stdin.write(`${password}\n`);
      } else if (stage === 2 && output.includes("User was created successfully")) {
        stage = 3;
        // Closing input ends `cat`, then `script` and the shell.
        child.stdin.end();
      }
    });
    child.stderr.resume();
    child.on("error", (err) =>
      finish(new BoardError({ code: "PROVIDER_ERROR", message: "Could not run the account helper.", cause: err })),
    );
    child.on("close", () => {
      if (stage === 3) finish();
      else finish(new BoardError({ code: "PROVIDER_ERROR", message: "Vikunja did not confirm the first account. No password was printed." }));
    });
  });
}
