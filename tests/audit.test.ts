import * as assert from "node:assert/strict";
import { spawn } from "node:child_process";
import * as fs from "node:fs/promises";
import * as path from "node:path";
import { pathToFileURL } from "node:url";
import { describe, it } from "node:test";
import { JsonlAuditLogger, readAuditRecords } from "../src/audit/logger.js";
import { createDisposableHome } from "./helpers/disposable.js";

describe("Audit logger (FR-07)", () => {
  it("AC-39 / AC-40 / AC-133: records linked intent and outcome with metadata only", async () => {
    const home = await createDisposableHome();
    try {
      const logFile = path.join(home.boardHome, "state", "audit.jsonl");
      const secretToken = "tk_synthetic_secret_987654321";
      const logger = new JsonlAuditLogger(logFile, [secretToken]);

      const intent = await logger.recordIntent({
        caller: `agent-${secretToken}`,
        profile: "local-sqlite",
        provider: "sqlite",
        operation: "card.checkpoint",
        projectKey: "PERSONAL",
        cardKey: "PERSONAL-1",
      });

      const outcome = await logger.recordOutcome({
        intentId: intent.intentId,
        caller: `agent-${secretToken}`,
        profile: "local-sqlite",
        provider: "sqlite",
        operation: "card.checkpoint",
        projectKey: "PERSONAL",
        cardKey: "PERSONAL-1",
        status: "ok",
      });

      assert.equal(outcome.intentId, intent.intentId);
      assert.equal(outcome.kind, "outcome");
      assert.equal(outcome.status, "ok");

      const raw = await fs.readFile(logFile, "utf8");
      assert.equal(raw.includes(secretToken), false, "Secret token must be redacted from audit log");

      const records = await readAuditRecords(logFile);
      assert.equal(records.length, 2);
      assert.equal(records[0]?.kind, "intent");
      assert.equal(records[1]?.kind, "outcome");
      assert.equal(records[1]?.intentId, records[0]?.intentId);
    } finally {
      await home.cleanup();
    }
  });

  it("AC-41: concurrent writes from multiple processes serialize cleanly without interleaved JSON lines", async () => {
    const home = await createDisposableHome();
    try {
      const logFile = path.join(home.boardHome, "state", "audit.jsonl");
      const loggerModulePath = path.resolve("dist/audit/logger.js");

      const workerScript = `
        import { JsonlAuditLogger } from ${JSON.stringify(pathToFileURL(loggerModulePath).href)};
        const logFile = process.env.TEST_AUDIT_LOG;
        const workerId = process.env.TEST_WORKER_ID;
        const count = Number(process.env.TEST_COUNT);
        const logger = new JsonlAuditLogger(logFile);
        for (let i = 0; i < count; i += 1) {
          const intent = await logger.recordIntent({
            caller: "worker-" + workerId,
            profile: "local-sqlite",
            provider: "sqlite",
            operation: "card.edit",
            projectKey: "PERSONAL",
            cardKey: "PERSONAL-" + workerId + "-" + i,
          });
          await logger.recordOutcome({
            intentId: intent.intentId,
            caller: "worker-" + workerId,
            profile: "local-sqlite",
            provider: "sqlite",
            operation: "card.edit",
            projectKey: "PERSONAL",
            cardKey: "PERSONAL-" + workerId + "-" + i,
            status: "ok",
          });
        }
      `;

      const workerCount = 4;
      const writesPerWorker = 10;

      const runs = Array.from({ length: workerCount }, (_, idx) => {
        return new Promise<void>((resolve, reject) => {
          const child = spawn(process.execPath, ["--input-type=module", "-e", workerScript], {
            env: {
              ...process.env,
              TEST_AUDIT_LOG: logFile,
              TEST_WORKER_ID: String(idx),
              TEST_COUNT: String(writesPerWorker),
            },
            stdio: ["ignore", "pipe", "pipe"],
          });

          let stderr = "";
          child.stderr.on("data", (chunk: Buffer) => {
            stderr += chunk.toString("utf8");
          });
          child.on("error", reject);
          child.on("close", (code) => {
            if (code === 0) {
              resolve();
            } else {
              reject(new Error(`Worker ${idx} exited with code ${code}: ${stderr}`));
            }
          });
        });
      });

      await Promise.all(runs);

      const raw = await fs.readFile(logFile, "utf8");
      const lines = raw.split("\n").filter((line) => line.length > 0);
      assert.equal(lines.length, workerCount * writesPerWorker * 2);

      const intents = new Set<string>();
      const outcomes = new Set<string>();
      for (const line of lines) {
        const parsed = JSON.parse(line) as { kind: string; intentId: string };
        if (parsed.kind === "intent") {
          intents.add(parsed.intentId);
        } else if (parsed.kind === "outcome") {
          outcomes.add(parsed.intentId);
        }
      }

      assert.equal(intents.size, workerCount * writesPerWorker);
      assert.equal(outcomes.size, workerCount * writesPerWorker);
      for (const id of intents) {
        assert.equal(outcomes.has(id), true, `Missing outcome for intent ${id}`);
      }
    } finally {
      await home.cleanup();
    }
  });
});
