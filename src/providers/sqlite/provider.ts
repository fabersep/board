import * as fs from "node:fs/promises";
import * as path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { ensurePrivateDir, PRIVATE_FILE_MODE } from "../../config/permissions.js";
import { BoardError, getErrorMessage } from "../../domain/errors.js";
import type {
  AccessMode,
  ProviderCapabilities,
  ProviderHealthReport,
  ProjectSummary,
  StageMapping,
  StarterProjectResult,
} from "../../domain/types.js";
import type { BoardProvider } from "../contract.js";
import { initializeSqliteSchema, seedDefaultStageColumns } from "./schema.js";

/**
 * Local SQLite board provider built on Node.js 24+ `node:sqlite` (FR-03, AC-89, AC-110, AC-113).
 */

export interface LocalSqliteProviderOptions {
  readonly databasePath: string;
  readonly readOnly?: boolean;
}

const DEFAULT_LIST_LIMIT = 50;

const SQLITE_CAPABILITIES: ProviderCapabilities = {
  dates: "native",
  labels: "native",
  links: "native",
  parents: "native",
  dependencies: "native",
  checkpoints: "native",
  assignment: "native",
  conflictCheck: "conditional",
  assignmentGuarantee: "atomic",
};

interface ProjectRow {
  readonly key: string;
  readonly name: string;
  readonly description: string;
  readonly card_count: number;
  readonly created_at: string;
}

function toProjectSummary(row: ProjectRow): ProjectSummary {
  return {
    key: row.key,
    name: row.name,
    description: row.description,
    cardCount: Number(row.card_count),
    createdAt: row.created_at,
  };
}

export class LocalSqliteProvider implements BoardProvider {
  public readonly kind = "sqlite" as const;
  public readonly displayName = "Local SQLite";

  private readonly databasePath: string;
  private readonly readOnly: boolean;
  private db: DatabaseSync | null = null;

  public constructor(options: LocalSqliteProviderOptions) {
    this.databasePath = path.resolve(options.databasePath);
    this.readOnly = options.readOnly ?? false;
  }

  public getDatabasePath(): string {
    return this.databasePath;
  }

  public getCapabilities(): ProviderCapabilities {
    return SQLITE_CAPABILITIES;
  }

  public async getEffectiveAccess(): Promise<AccessMode> {
    if (this.readOnly) {
      return "read";
    }
    try {
      await fs.access(this.databasePath, fs.constants.W_OK);
      return "write";
    } catch {
      // If DB does not exist yet, check parent directory writability.
      try {
        await fs.access(this.databasePath, fs.constants.F_OK);
        // File exists but is not writable.
        return "read";
      } catch {
        try {
          await fs.access(path.dirname(this.databasePath), fs.constants.W_OK);
          return "write";
        } catch {
          return "read";
        }
      }
    }
  }

  public async ensureStarterProject(
    projectKey: string,
    projectName = "Personal Board",
  ): Promise<StarterProjectResult> {
    if (this.readOnly) {
      throw new BoardError({
        code: "PROVIDER_READ_ONLY",
        message: "Cannot initialize starter project on a read-only SQLite connection.",
      });
    }

    const db = await this.openWritable();
    const now = new Date().toISOString();
    let created = false;

    db.exec("BEGIN IMMEDIATE;");
    try {
      const existing = db
        .prepare("SELECT key FROM projects WHERE key = ?")
        .get(projectKey) as { key?: string } | undefined;

      if (existing === undefined) {
        db.prepare(
          `INSERT INTO projects (key, name, description, next_card_seq, created_at, updated_at)
           VALUES (?, ?, ?, 1, ?, ?)`,
        ).run(projectKey, projectName, "Default local personal board project.", now, now);
        created = true;
      }

      seedDefaultStageColumns(db, projectKey);
      db.exec("COMMIT;");
    } catch (err: unknown) {
      db.exec("ROLLBACK;");
      throw new BoardError({
        code: "STORAGE_ERROR",
        message: `Failed to initialize starter project "${projectKey}".`,
        cause: err,
      });
    }

    const project = await this.getProject(projectKey);
    if (project === null) {
      throw new BoardError({
        code: "STORAGE_ERROR",
        message: `Starter project "${projectKey}" could not be loaded after initialization.`,
      });
    }

    return {
      project,
      created,
      databasePath: this.databasePath,
    };
  }

  public async getProject(projectKey: string): Promise<ProjectSummary | null> {
    const db = await this.openExistingReadOnlyOrActive();
    if (db === null) {
      return null;
    }

    const row = db
      .prepare(
        `SELECT p.key, p.name, p.description, p.created_at,
                COUNT(c.key) AS card_count
         FROM projects p
         LEFT JOIN cards c ON c.project_key = p.key
         WHERE p.key = ?
         GROUP BY p.key`,
      )
      .get(projectKey) as ProjectRow | undefined;

    return row !== undefined ? toProjectSummary(row) : null;
  }

  public async listProjects(limit = DEFAULT_LIST_LIMIT): Promise<readonly ProjectSummary[]> {
    const db = await this.openExistingReadOnlyOrActive();
    if (db === null) {
      return [];
    }

    const safeLimit = Math.max(1, Math.min(limit, 200));
    const rows = db
      .prepare(
        `SELECT p.key, p.name, p.description, p.created_at,
                COUNT(c.key) AS card_count
         FROM projects p
         LEFT JOIN cards c ON c.project_key = p.key
         GROUP BY p.key
         ORDER BY p.created_at ASC
         LIMIT ?`,
      )
      .all(safeLimit) as unknown as ProjectRow[];

    return rows.map(toProjectSummary);
  }

  public async checkHealth(_stageMapping: StageMapping): Promise<ProviderHealthReport> {
    try {
      await fs.access(this.databasePath, fs.constants.R_OK);
    } catch {
      return {
        reachable: false,
        credentialValid: true,
        effectiveAccess: "read",
        databasePath: this.databasePath,
        message: `SQLite database file is missing or unreadable: ${this.databasePath}`,
      };
    }

    let checkDb: DatabaseSync | null = null;
    try {
      checkDb = new DatabaseSync(this.databasePath, { readOnly: true });
      const integrity = checkDb.prepare("PRAGMA quick_check;").get() as
        | { quick_check?: string }
        | undefined;
      if (integrity?.quick_check !== "ok") {
        return {
          reachable: false,
          credentialValid: true,
          effectiveAccess: "read",
          databasePath: this.databasePath,
          message: "SQLite database integrity check failed.",
        };
      }

      const meta = checkDb
        .prepare("SELECT value FROM board_meta WHERE key = 'schema_version'")
        .get() as { value?: string } | undefined;

      if (meta?.value === undefined) {
        return {
          reachable: false,
          credentialValid: true,
          effectiveAccess: "read",
          databasePath: this.databasePath,
          message: "SQLite database is missing board schema metadata; run `faber-board init`.",
        };
      }

      const effectiveAccess = await this.getEffectiveAccess();
      return {
        reachable: true,
        credentialValid: true,
        effectiveAccess,
        databasePath: this.databasePath,
        message: `SQLite database is healthy (schema v${meta.value}).`,
      };
    } catch (err: unknown) {
      return {
        reachable: false,
        credentialValid: true,
        effectiveAccess: "read",
        databasePath: this.databasePath,
        message: `SQLite health check failed: ${getErrorMessage(err)}`,
      };
    } finally {
      if (checkDb !== null) {
        checkDb.close();
      }
    }
  }

  public async close(): Promise<void> {
    if (this.db !== null) {
      this.db.close();
      this.db = null;
    }
  }

  private async openWritable(): Promise<DatabaseSync> {
    if (this.db !== null) {
      return this.db;
    }

    await ensurePrivateDir(path.dirname(this.databasePath));
    const db = new DatabaseSync(this.databasePath);
    try {
      initializeSqliteSchema(db);
      if (process.platform !== "win32") {
        await fs.chmod(this.databasePath, PRIVATE_FILE_MODE);
      }
      this.db = db;
      return db;
    } catch (err: unknown) {
      db.close();
      throw new BoardError({
        code: "STORAGE_ERROR",
        message: `Unable to open SQLite database at ${this.databasePath}.`,
        cause: err,
      });
    }
  }

  private async openExistingReadOnlyOrActive(): Promise<DatabaseSync | null> {
    if (this.db !== null) {
      return this.db;
    }

    try {
      await fs.access(this.databasePath, fs.constants.R_OK);
    } catch {
      return null;
    }

    const db = new DatabaseSync(this.databasePath, { readOnly: this.readOnly });
    if (!this.readOnly) {
      db.exec("PRAGMA foreign_keys = ON;");
      db.exec("PRAGMA busy_timeout = 5000;");
    }
    this.db = db;
    return db;
  }
}
