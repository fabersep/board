import type { DatabaseSync } from "node:sqlite";
import { DEFAULT_SQLITE_STAGE_MAPPING } from "../../config/store.js";
import { CANONICAL_STAGES } from "../../domain/types.js";

/**
 * SQLite schema initialization for @fabersep/board v0.1 (DATA-04).
 * Designed to support the bootstrap starter project and subsequent card/epic/handoff cards
 * without breaking migrations.
 */

export const SQLITE_SCHEMA_VERSION = 1;

const SCHEMA_SQL = `
CREATE TABLE IF NOT EXISTS board_meta (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS projects (
  key TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  next_card_seq INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS stage_columns (
  project_key TEXT NOT NULL,
  canonical_stage TEXT NOT NULL,
  native_column TEXT NOT NULL,
  sort_order INTEGER NOT NULL,
  PRIMARY KEY (project_key, canonical_stage),
  FOREIGN KEY (project_key) REFERENCES projects(key) ON DELETE RESTRICT
);

CREATE TABLE IF NOT EXISTS cards (
  key TEXT PRIMARY KEY,
  project_key TEXT NOT NULL,
  title TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  stage TEXT,
  native_column TEXT NOT NULL,
  type TEXT NOT NULL DEFAULT 'task' CHECK (type IN ('task', 'epic')),
  assignee TEXT,
  priority INTEGER NOT NULL DEFAULT 3 CHECK (priority BETWEEN 1 AND 5),
  start_date TEXT,
  due_date TEXT,
  parent_key TEXT,
  model_hint TEXT,
  effort_hint TEXT,
  creator_signature TEXT,
  version INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  FOREIGN KEY (project_key) REFERENCES projects(key) ON DELETE RESTRICT,
  FOREIGN KEY (parent_key) REFERENCES cards(key) ON DELETE RESTRICT
);

CREATE INDEX IF NOT EXISTS idx_cards_project_stage ON cards(project_key, stage);
CREATE INDEX IF NOT EXISTS idx_cards_parent ON cards(parent_key);
CREATE INDEX IF NOT EXISTS idx_cards_updated_at ON cards(updated_at);

CREATE TABLE IF NOT EXISTS card_labels (
  card_key TEXT NOT NULL,
  label TEXT NOT NULL,
  PRIMARY KEY (card_key, label),
  FOREIGN KEY (card_key) REFERENCES cards(key) ON DELETE RESTRICT
);

CREATE TABLE IF NOT EXISTS card_dependencies (
  card_key TEXT NOT NULL,
  depends_on_key TEXT NOT NULL,
  created_at TEXT NOT NULL,
  PRIMARY KEY (card_key, depends_on_key),
  CHECK (card_key <> depends_on_key),
  FOREIGN KEY (card_key) REFERENCES cards(key) ON DELETE RESTRICT,
  FOREIGN KEY (depends_on_key) REFERENCES cards(key) ON DELETE RESTRICT
);

CREATE TABLE IF NOT EXISTS card_links (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  card_key TEXT NOT NULL,
  kind TEXT NOT NULL,
  url TEXT NOT NULL,
  label TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL,
  FOREIGN KEY (card_key) REFERENCES cards(key) ON DELETE RESTRICT
);

CREATE TABLE IF NOT EXISTS card_comments (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  card_key TEXT NOT NULL,
  author TEXT NOT NULL,
  kind TEXT NOT NULL DEFAULT 'comment' CHECK (kind IN ('comment', 'checkpoint')),
  body TEXT NOT NULL,
  checkpoint_json TEXT,
  signature TEXT,
  created_at TEXT NOT NULL,
  FOREIGN KEY (card_key) REFERENCES cards(key) ON DELETE RESTRICT
);

CREATE INDEX IF NOT EXISTS idx_card_comments_card ON card_comments(card_key, id);
`;

/** How long a connection waits for another Board process, for reads as well as writes. */
export const SQLITE_BUSY_TIMEOUT_MS = 5000;

/** Databases made before agent signatures lack these columns; adding them keeps every row. */
export function addSignatureColumns(db: DatabaseSync): void {
  for (const [table, column] of [["cards", "creator_signature"], ["card_comments", "signature"]] as const) {
    const columns = db.prepare(`PRAGMA table_info(${table})`).all() as unknown as { name: string }[];
    if (columns.length > 0 && !columns.some((c) => c.name === column)) {
      db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} TEXT`);
    }
  }
}

export function initializeSqliteSchema(db: DatabaseSync): void {
  db.exec("PRAGMA foreign_keys = ON;");
  db.exec(`PRAGMA busy_timeout = ${SQLITE_BUSY_TIMEOUT_MS};`);
  db.exec("PRAGMA journal_mode = WAL;");

  db.exec("BEGIN IMMEDIATE;");
  try {
    db.exec(SCHEMA_SQL);
    addSignatureColumns(db);
    const stmt = db.prepare(
      "INSERT OR IGNORE INTO board_meta (key, value) VALUES (?, ?)",
    );
    stmt.run("schema_version", String(SQLITE_SCHEMA_VERSION));
    db.exec("COMMIT;");
  } catch (err: unknown) {
    db.exec("ROLLBACK;");
    throw err;
  }
}

export function seedDefaultStageColumns(db: DatabaseSync, projectKey: string): void {
  const stmt = db.prepare(
    `INSERT OR IGNORE INTO stage_columns (project_key, canonical_stage, native_column, sort_order)
     VALUES (?, ?, ?, ?)`,
  );
  CANONICAL_STAGES.forEach((stage, index) => {
    stmt.run(projectKey, stage, DEFAULT_SQLITE_STAGE_MAPPING[stage], index);
  });
}
