import * as assert from "node:assert/strict";
import * as fs from "node:fs/promises";
import * as path from "node:path";
import { describe, it } from "node:test";
import {
  JsonlAuditLogger,
  readAuditRecords,
  type AuditLogger,
  type AuditOutcomeInput,
} from "../src/audit/logger.js";
import { createSqliteProfile } from "../src/config/store.js";
import { BoardError } from "../src/domain/errors.js";
import type { BoardConfig } from "../src/domain/types.js";
import { AccessGuard, resolveAccessProfile } from "../src/guard/access.js";
import { createDisposableHome } from "./helpers/disposable.js";

describe("AccessGuard (FR-05, FR-07)", () => {
  it("AC-22: defaults to read-only and denies writes without calling provider", async () => {
    const home = await createDisposableHome();
    try {
      const logFile = path.join(home.boardHome, "state", "audit.jsonl");
      const config: BoardConfig = {
        schemaVersion: 1,
        activeProfile: "local-sqlite",
        profiles: {
          "local-sqlite": createSqliteProfile({
            databasePath: path.join(home.boardHome, "data", "board.sqlite"),
          }),
        },
      };

      const profile = resolveAccessProfile(config, { env: {} });
      assert.equal(profile.access, "read");

      let mutated = false;
      const guard = new AccessGuard(
        profile,
        {
          kind: "sqlite",
          async getEffectiveAccess() {
            return "write";
          },
        },
        new JsonlAuditLogger(logFile),
      );

      await assert.rejects(
        () =>
          guard.executeWrite(
            { operation: "card.add", projectKey: "PERSONAL" },
            async () => {
              mutated = true;
              return "created";
            },
          ),
        (err: unknown) => err instanceof BoardError && err.code === "ACCESS_DENIED",
      );

      assert.equal(mutated, false, "Provider mutation must not be invoked when read-only");
      const records = await readAuditRecords(logFile);
      assert.equal(records.length, 1);
      assert.equal(records[0]?.kind, "denied");
      assert.equal(records[0]?.errorCode, "ACCESS_DENIED");
    } finally {
      await home.cleanup();
    }
  });

  it("AC-109: rejects writes when provider credential/backend only allows read-only access", async () => {
    const home = await createDisposableHome();
    try {
      const logFile = path.join(home.boardHome, "state", "audit.jsonl");
      let mutated = false;

      const guard = new AccessGuard(
        {
          profileName: "local-sqlite",
          provider: "sqlite",
          access: "write",
          caller: "dev-session",
          identity: "local-user",
        },
        {
          kind: "sqlite",
          async getEffectiveAccess() {
            return "read";
          },
        },
        new JsonlAuditLogger(logFile),
      );

      await assert.rejects(
        () =>
          guard.executeWrite(
            { operation: "card.edit", projectKey: "PERSONAL", cardKey: "PERSONAL-1" },
            async () => {
              mutated = true;
              return "updated";
            },
          ),
        (err: unknown) => err instanceof BoardError && err.code === "PROVIDER_READ_ONLY",
      );

      assert.equal(mutated, false);
      const records = await readAuditRecords(logFile);
      assert.equal(records.length, 1);
      assert.equal(records[0]?.kind, "denied");
      assert.equal(records[0]?.errorCode, "PROVIDER_READ_ONLY");
    } finally {
      await home.cleanup();
    }
  });

  it("AC-39 & AC-133: records authorized write intent + outcome without leaking user note content", async () => {
    const home = await createDisposableHome();
    try {
      const logFile = path.join(home.boardHome, "state", "audit.jsonl");
      const privateNote = "CONFIDENTIAL_CHECKPOINT_NOTE_DO_NOT_AUDIT";

      const guard = new AccessGuard(
        {
          profileName: "local-sqlite",
          provider: "sqlite",
          access: "write",
          caller: "agent-1",
          identity: "local-user",
        },
        {
          kind: "sqlite",
          async getEffectiveAccess() {
            return "write";
          },
        },
        new JsonlAuditLogger(logFile),
      );

      const result = await guard.executeWrite(
        { operation: "card.checkpoint", projectKey: "PERSONAL", cardKey: "PERSONAL-7" },
        async () => ({ savedNote: privateNote }),
      );

      assert.equal(result.value.savedNote, privateNote);
      assert.equal(result.warnings.length, 0);

      const raw = await fs.readFile(logFile, "utf8");
      assert.equal(raw.includes(privateNote), false, "User content must never appear in audit log");

      const records = await readAuditRecords(logFile);
      assert.equal(records.length, 2);
      assert.equal(records[0]?.kind, "intent");
      assert.equal(records[1]?.kind, "outcome");
      assert.equal(records[1]?.status, "ok");
      assert.equal(records[1]?.intentId, result.intentId);
    } finally {
      await home.cleanup();
    }
  });

  it("AC-40: records linked error outcome when provider rejects mutation after intent", async () => {
    const home = await createDisposableHome();
    try {
      const logFile = path.join(home.boardHome, "state", "audit.jsonl");
      const guard = new AccessGuard(
        {
          profileName: "local-sqlite",
          provider: "sqlite",
          access: "write",
          caller: "agent-1",
          identity: "local-user",
        },
        {
          kind: "sqlite",
          async getEffectiveAccess() {
            return "write";
          },
        },
        new JsonlAuditLogger(logFile),
      );

      await assert.rejects(
        () =>
          guard.executeWrite(
            { operation: "card.move", projectKey: "PERSONAL", cardKey: "PERSONAL-2" },
            async () => {
              throw new BoardError({
                code: "CONFLICT",
                message: "Concurrent update detected.",
              });
            },
          ),
        (err: unknown) => err instanceof BoardError && err.code === "CONFLICT",
      );

      const records = await readAuditRecords(logFile);
      assert.equal(records.length, 2);
      assert.equal(records[0]?.kind, "intent");
      assert.equal(records[1]?.kind, "outcome");
      assert.equal(records[1]?.status, "error");
      assert.equal(records[1]?.errorCode, "CONFLICT");
      assert.equal(records[1]?.intentId, records[0]?.intentId);
    } finally {
      await home.cleanup();
    }
  });

  it("AC-42: blocks provider mutation completely when audit intent cannot be written", async () => {
    const home = await createDisposableHome();
    try {
      // Create a regular file where the audit directory should be so creating the log fails deterministically.
      const blockingFile = path.join(home.boardHome, "not-a-dir");
      await fs.mkdir(home.boardHome, { recursive: true });
      await fs.writeFile(blockingFile, "blocker", "utf8");
      const unwritableLog = path.join(blockingFile, "audit.jsonl");

      let mutated = false;
      const guard = new AccessGuard(
        {
          profileName: "local-sqlite",
          provider: "sqlite",
          access: "write",
          caller: "agent-1",
          identity: "local-user",
        },
        {
          kind: "sqlite",
          async getEffectiveAccess() {
            return "write";
          },
        },
        new JsonlAuditLogger(unwritableLog),
      );

      await assert.rejects(
        () =>
          guard.executeWrite(
            { operation: "card.add", projectKey: "PERSONAL" },
            async () => {
              mutated = true;
              return "should-not-happen";
            },
          ),
        (err: unknown) => err instanceof BoardError && err.code === "AUDIT_UNAVAILABLE",
      );

      assert.equal(mutated, false, "No provider mutation may occur when intent logging fails");
    } finally {
      await home.cleanup();
    }
  });

  it("AC-43: returns successful result with warning and does not replay when outcome logging fails", async () => {
    const home = await createDisposableHome();
    try {
      const logFile = path.join(home.boardHome, "state", "audit.jsonl");
      const realLogger = new JsonlAuditLogger(logFile);

      const flakyOutcomeLogger: AuditLogger = {
        logFile,
        recordIntent: (input) => realLogger.recordIntent(input),
        recordDenied: (input) => realLogger.recordDenied(input),
        checkWritable: () => realLogger.checkWritable(),
        async recordOutcome(_input: AuditOutcomeInput) {
          throw new BoardError({
            code: "AUDIT_UNAVAILABLE",
            message: "Simulated disk full on outcome append.",
          });
        },
      };

      let mutationCalls = 0;
      const guard = new AccessGuard(
        {
          profileName: "local-sqlite",
          provider: "sqlite",
          access: "write",
          caller: "agent-1",
          identity: "local-user",
        },
        {
          kind: "sqlite",
          async getEffectiveAccess() {
            return "write";
          },
        },
        flakyOutcomeLogger,
      );

      const result = await guard.executeWrite(
        { operation: "card.edit", projectKey: "PERSONAL", cardKey: "PERSONAL-3" },
        async () => {
          mutationCalls += 1;
          return { cardKey: "PERSONAL-3", updated: true };
        },
      );

      assert.equal(mutationCalls, 1, "Mutation must never be replayed on outcome failure");
      assert.equal(result.value.updated, true);
      assert.equal(result.warnings.length, 1);
      assert.equal(result.warnings[0]?.code, "AUDIT_OUTCOME_FAILED");
    } finally {
      await home.cleanup();
    }
  });
});
