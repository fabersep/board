import * as fs from "node:fs/promises";
import { NativeVikunjaMethod } from "../../src/provisioning/native.js";
import { runProvisionCommand } from "../../src/provisioning/orchestrator.js";

/**
 * Runs native setup in its own Node process and exits, so a test can prove the
 * managed service outlives the setup process (AC-128). Arguments: archive path, port.
 * The cached archive stands in for the download; its digest is still verified.
 */
const [archive, port] = process.argv.slice(2);
if (archive === undefined || port === undefined) {
  process.stderr.write("usage: native-setup-child <archive> <port>\n");
  process.exit(2);
}
const method = new NativeVikunjaMethod({ download: (_url, destination) => fs.copyFile(archive, destination) });
const result = await runProvisionCommand({ methods: [method], access: "write", confirm: async () => true, port: Number(port), setupTimeoutMs: 60_000 });
process.stdout.write(`${JSON.stringify({ status: result.status })}\n`);
process.exit(0);
