import * as fs from "node:fs/promises";
import * as path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { ensurePrivateDir, PRIVATE_FILE_MODE } from "../../config/permissions.js";
import {
  CODE_AVAILABILITY_NOTE,
  assertNoReservedMarkers,
  parseStoredCheckpoint,
  summarizeCheckpoint,
} from "../../domain/checkpoint.js";
import { summarizeEpicProgress } from "../../domain/epics.js";
import {
  MAX_CARDS_ABOVE_PARENT,
  ownParentError,
  parentCycleError,
  tooManyCardsAboveError,
  uncheckedParentError,
} from "../../domain/parents.js";
import { blockedMoveText, openBlockerOnDoneText, type DependencyGate } from "../../domain/dependencies.js";
import { BoardError, getErrorMessage, isBoardError, unownedInProgressMessage } from "../../domain/errors.js";
import {
  ACTIVE_STAGES,
  type AccessMode,
  type AddCheckpointInput,
  type AddCommentInput,
  type AddLinkInput,
  type CardHandoff,
  type ChangeDependencyInput,
  type CheckpointRecord,
  type DependencyChange,
  type EpicProgress,
  type ParentPlanView,
  type CanonicalStage,
  type CardComment,
  type CardDetail,
  type CardPage,
  type UnmappedColumn,
  type CardLink,
  type CardRecord,
  type CardType,
  type CommentKind,
  type CreateCardInput,
  type EditCardInput,
  type LinkKind,
  type ListCardsFilter,
  type MoveCardInput,
  type ProviderCapabilities,
  type ProviderHealthReport,
  type ProjectSummary,
  type StageMapping,
  type StarterProjectResult,
  type TransferCardInput,
} from "../../domain/types.js";
import {
  resolveColumnForStage,
  resolveStageForColumn,
  validateCardKey,
  validateCardType,
  validateCommentBody,
  validateIsoDateOrTimestamp,
  validateLabels,
  validateLimit,
  validateOffset,
  validateLinkKind,
  validateLinkUrl,
  validatePriority,
  validateStage,
  validateTitle,
} from "../../domain/validation.js";
import type { BoardProvider } from "../contract.js";
import {
  SQLITE_BUSY_TIMEOUT_MS,
  addSignatureColumns,
  initializeSqliteSchema,
  seedDefaultStageColumns,
} from "./schema.js";

/**
 * Local SQLite board provider built on Node.js 24+ `node:sqlite` (FR-03, AC-89, AC-110, AC-113).
 */

export interface LocalSqliteProviderOptions {
  readonly databasePath: string;
  readonly readOnly?: boolean;
  /** Board profile behind this database, named in suggested commands. */
  readonly profileName?: string;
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

interface CardRow {
  readonly key: string;
  readonly project_key: string;
  readonly title: string;
  readonly description: string;
  readonly stage: string | null;
  readonly native_column: string;
  readonly type: string;
  readonly assignee: string | null;
  readonly priority: number;
  readonly start_date: string | null;
  readonly due_date: string | null;
  readonly parent_key: string | null;
  readonly model_hint: string | null;
  readonly effort_hint: string | null;
  readonly creator_signature?: string | null;
  readonly version: number;
  readonly created_at: string;
  readonly updated_at: string;
}

interface LabelRow {
  readonly card_key: string;
  readonly label: string;
}

interface DependencyRow {
  readonly card_key: string;
  readonly depends_on_key: string;
}

interface CommentRow {
  readonly id: number;
  readonly card_key: string;
  readonly author: string;
  readonly kind: string;
  readonly body: string;
  readonly checkpoint_json: string | null;
  readonly signature?: string | null;
  readonly created_at: string;
}

interface LinkRow {
  readonly id: number;
  readonly card_key: string;
  readonly kind: string;
  readonly url: string;
  readonly label: string;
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

function toCardRecord(
  row: CardRow,
  labels: readonly string[],
  dependencies: readonly string[],
  stageMapping: StageMapping,
): CardRecord {
  const mappedStage = resolveStageForColumn(row.native_column, stageMapping);
  return {
    key: row.key,
    projectKey: row.project_key,
    title: row.title,
    description: row.description,
    stage: mappedStage,
    nativeColumn: row.native_column,
    unmappedStage: mappedStage === null,
    type: row.type === "epic" ? "epic" : "task",
    assignee: row.assignee,
    priority: Number(row.priority),
    labels,
    dependencies,
    startDate: row.start_date,
    dueDate: row.due_date,
    parentKey: row.parent_key,
    modelHint: row.model_hint,
    effortHint: row.effort_hint,
    creatorSignature: row.creator_signature ?? null,
    version: Number(row.version),
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function toCardComment(row: CommentRow): CardComment {
  return {
    id: String(row.id),
    cardKey: row.card_key,
    author: row.author,
    kind: row.kind === "checkpoint" ? "checkpoint" : "comment",
    body: row.body,
    signature: row.signature ?? null,
    createdAt: row.created_at,
  };
}

function toCardLink(row: LinkRow): CardLink {
  return {
    id: String(row.id),
    cardKey: row.card_key,
    kind: row.kind as LinkKind,
    url: row.url,
    label: row.label,
    createdAt: row.created_at,
  };
}

function loadCardRelationsBatch(
  db: DatabaseSync,
  cardKeys: readonly string[],
): {
  labelsByCard: Map<string, string[]>;
  depsByCard: Map<string, string[]>;
} {
  const labelsByCard = new Map<string, string[]>();
  const depsByCard = new Map<string, string[]>();

  if (cardKeys.length === 0) {
    return { labelsByCard, depsByCard };
  }

  const placeholders = cardKeys.map(() => "?").join(", ");
  const labelRows = db
    .prepare(
      `SELECT card_key, label FROM card_labels WHERE card_key IN (${placeholders}) ORDER BY label ASC`,
    )
    .all(...cardKeys) as unknown as LabelRow[];

  for (const row of labelRows) {
    const existing = labelsByCard.get(row.card_key);
    if (existing !== undefined) {
      existing.push(row.label);
    } else {
      labelsByCard.set(row.card_key, [row.label]);
    }
  }

  const depRows = db
    .prepare(
      `SELECT card_key, depends_on_key FROM card_dependencies WHERE card_key IN (${placeholders}) ORDER BY depends_on_key ASC`,
    )
    .all(...cardKeys) as unknown as DependencyRow[];

  for (const row of depRows) {
    const existing = depsByCard.get(row.card_key);
    if (existing !== undefined) {
      existing.push(row.depends_on_key);
    } else {
      depsByCard.set(row.card_key, [row.depends_on_key]);
    }
  }

  return { labelsByCard, depsByCard };
}

const MAX_LISTED_CHILDREN = 200;

function buildHandoff(commentRows: readonly CommentRow[]): CardHandoff {
  const history: CheckpointRecord[] = [];
  let invalidCount = 0;
  for (const row of commentRows) {
    if (row.kind !== "checkpoint") {
      continue;
    }
    const content = parseStoredCheckpoint(row.checkpoint_json);
    if (content === null) {
      invalidCount += 1;
      continue;
    }
    history.push({
      ...content,
      id: String(row.id),
      cardKey: row.card_key,
      author: row.author,
      signature: row.signature ?? null,
      createdAt: row.created_at,
    });
  }
  return {
    latest: history.length > 0 ? (history[history.length - 1] ?? null) : null,
    history,
    invalidCount,
    note: CODE_AVAILABILITY_NOTE,
  };
}

/**
 * Any card of the same project can be a parent, as long as no cycle results (FR-09).
 * Runs inside the write transaction, so a competing change cannot slip in between.
 * Grouping never creates a dependency.
 */
function assertValidParent(
  db: DatabaseSync,
  parentKey: string,
  child: { readonly key: string | null; readonly projectKey: string },
): void {
  if (parentKey === child.key) throw ownParentError(parentKey);

  const readParent = db.prepare("SELECT project_key, parent_key FROM cards WHERE key = ?");
  const read = (key: string) =>
    readParent.get(key) as { project_key: string; parent_key: string | null } | undefined;

  const parentRow = read(parentKey);
  if (parentRow === undefined) {
    throw new BoardError({
      code: "NOT_FOUND",
      message: `Parent "${parentKey}" was not found.`,
    });
  }
  if (parentRow.project_key !== child.projectKey) {
    throw new BoardError({
      code: "INVALID_ARGUMENT",
      message: `Parent "${parentKey}" belongs to project "${parentRow.project_key}", not "${child.projectKey}".`,
    });
  }

  const above = new Set<string>();
  let next = parentRow.parent_key;
  while (next !== null && next !== parentKey && !above.has(next)) {
    if (next === child.key) throw parentCycleError(child.key, parentKey);
    above.add(next);
    if (above.size > MAX_CARDS_ABOVE_PARENT) throw tooManyCardsAboveError(parentKey);
    const row = read(next);
    if (row === undefined) throw uncheckedParentError(parentKey, `"${next}" could not be read.`);
    next = row.parent_key;
  }
}

function assertActiveOwner(
  profileName: string | undefined,
  row: Pick<CardRow, "key" | "stage" | "native_column" | "assignee">,
  actorIdentity: string,
  stageMapping?: StageMapping,
  starting = false,
): void {
  const currentStage =
    stageMapping !== undefined
      ? (resolveStageForColumn(row.native_column, stageMapping) ?? row.stage)
      : row.stage;

  if (currentStage === "in_progress" && row.assignee !== actorIdentity && !(starting && row.assignee === null)) {
    throw new BoardError({
      code: "CONFLICT",
      message: row.assignee === null
        ? unownedInProgressMessage(row.key, profileName)
        : `Card "${row.key}" is actively owned by "${row.assignee}". Transfer ownership before modifying it as "${actorIdentity}".`,
      details: {
        cardKey: row.key,
        currentOwner: row.assignee,
        actorIdentity,
      },
    });
  }
}

function runImmediateTransaction<T>(db: DatabaseSync, fn: () => T): T {
  db.exec("BEGIN IMMEDIATE;");
  try {
    const result = fn();
    db.exec("COMMIT;");
    return result;
  } catch (err: unknown) {
    try {
      db.exec("ROLLBACK;");
    } catch {
      // Ignore rollback error if transaction already closed.
    }
    if (isBoardError(err)) {
      throw err;
    }
    throw new BoardError({
      code: "STORAGE_ERROR",
      message: `SQLite transaction failed: ${getErrorMessage(err)}`,
      cause: err,
    });
  }
}

export class LocalSqliteProvider implements BoardProvider {
  public readonly kind = "sqlite" as const;
  public readonly displayName = "Local SQLite";

  private readonly databasePath: string;
  private readonly readOnly: boolean;
  private readonly profileName: string | undefined;
  private db: DatabaseSync | null = null;

  public constructor(options: LocalSqliteProviderOptions) {
    this.databasePath = path.resolve(options.databasePath);
    this.readOnly = options.readOnly ?? false;
    this.profileName = options.profileName;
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

  public async listCards(
    filter: ListCardsFilter,
    stageMapping: StageMapping,
  ): Promise<CardPage> {
    const db = await this.openExistingReadOnlyOrActive();
    if (db === null) {
      return { cards: [], total: 0 };
    }

    const limit = validateLimit(filter.limit);
    const offset = validateOffset(filter.offset);
    const clauses: string[] = ["c.project_key = ?"];
    const params: (string | number)[] = [filter.projectKey];

    if (filter.stage === "unmapped") {
      const mapped = Object.values(stageMapping).filter((col): col is string => col !== undefined);
      if (mapped.length > 0) {
        clauses.push(`c.native_column NOT IN (${mapped.map(() => "?").join(", ")})`);
        params.push(...mapped);
      }
    } else if (filter.stage !== undefined) {
      const stage = validateStage(filter.stage);
      const mappedCol = stageMapping[stage];
      if (mappedCol === undefined) {
        return { cards: [], total: 0 };
      }
      clauses.push("c.native_column = ?");
      params.push(mappedCol);
    }

    if (filter.active === true) {
      const activeCols = ACTIVE_STAGES.map((s) => stageMapping[s]).filter(
        (col): col is string => col !== undefined && col.trim().length > 0,
      );
      if (activeCols.length === 0) {
        return { cards: [], total: 0 };
      }
      const placeholders = activeCols.map(() => "?").join(", ");
      clauses.push(`c.native_column IN (${placeholders})`);
      params.push(...activeCols);
    }

    if (filter.parentKey !== undefined) {
      clauses.push("c.parent_key = ?");
      params.push(validateCardKey(filter.parentKey));
    }

    if (filter.assignee !== undefined) {
      clauses.push("c.assignee = ?");
      params.push(filter.assignee.trim());
    }

    if (filter.priority !== undefined) {
      clauses.push("c.priority = ?");
      params.push(validatePriority(filter.priority));
    }

    if (filter.label !== undefined) {
      const label = filter.label.trim();
      if (label.length > 0) {
        clauses.push(
          "EXISTS (SELECT 1 FROM card_labels cl WHERE cl.card_key = c.key AND cl.label = ?)",
        );
        params.push(label);
      }
    }

    if (filter.updatedSince !== undefined) {
      const since = validateIsoDateOrTimestamp(filter.updatedSince, "updatedSince");
      clauses.push("c.updated_at >= ?");
      params.push(new Date(since).toISOString());
    }

    // One read transaction: the total and the page must describe the same cards.
    db.exec("BEGIN");
    try {
      const counted = db
        .prepare(`SELECT COUNT(*) AS total FROM cards c WHERE ${clauses.join(" AND ")}`)
        .get(...params) as unknown as { total: number };
      params.push(limit, offset);

      const rows = db
        .prepare(
          `SELECT c.*
           FROM cards c
           WHERE ${clauses.join(" AND ")}
           ORDER BY c.updated_at DESC, c.key ASC
           LIMIT ? OFFSET ?`,
        )
        .all(...params) as unknown as CardRow[];

      const keys = rows.map((r) => r.key);
      const { labelsByCard, depsByCard } = loadCardRelationsBatch(db, keys);

      const cards = rows.map((row) =>
        toCardRecord(
          row,
          labelsByCard.get(row.key) ?? [],
          depsByCard.get(row.key) ?? [],
          stageMapping,
        ),
      );
      return { cards, total: Number(counted.total) };
    } finally {
      db.exec("COMMIT");
    }
  }

  public async showCard(cardKey: string, stageMapping: StageMapping): Promise<CardDetail | null> {
    const safeKey = validateCardKey(cardKey);
    const db = await this.openExistingReadOnlyOrActive();
    if (db === null) {
      return null;
    }

    const row = db
      .prepare(
        `SELECT *
         FROM cards
         WHERE key = ?`,
      )
      .get(safeKey) as CardRow | undefined;

    if (row === undefined) {
      return null;
    }

    const { labelsByCard, depsByCard } = loadCardRelationsBatch(db, [row.key]);
    const commentRows = db
      .prepare(
        `SELECT *
         FROM card_comments
         WHERE card_key = ?
         ORDER BY id ASC`,
      )
      .all(row.key) as unknown as CommentRow[];

    const base = toCardRecord(
      row,
      labelsByCard.get(row.key) ?? [],
      depsByCard.get(row.key) ?? [],
      stageMapping,
    );

    return {
      ...base,
      comments: commentRows.map(toCardComment),
      links: this.loadLinks(db, row.key),
      handoff: buildHandoff(commentRows),
      parentPlan: row.parent_key !== null ? this.loadParentPlan(db, row.parent_key, stageMapping) : null,
      epicProgress: this.loadEpicProgress(db, base, stageMapping),
    };
  }

  private loadLinks(db: DatabaseSync, cardKey: string): CardLink[] {
    const linkRows = db
      .prepare(
        `SELECT id, card_key, kind, url, label, created_at
         FROM card_links
         WHERE card_key = ?
         ORDER BY id ASC`,
      )
      .all(cardKey) as unknown as LinkRow[];
    return linkRows.map(toCardLink);
  }

  /** Read the direct parent as separate guidance; warn instead of failing the child read (FR-09, AC-54, AC-79). */
  private loadParentPlan(
    db: DatabaseSync,
    parentKey: string,
    stageMapping: StageMapping,
  ): ParentPlanView {
    try {
      const parent = db
        .prepare("SELECT key, title, description, native_column, updated_at FROM cards WHERE key = ?")
        .get(parentKey) as
        | { key: string; title: string; description: string; native_column: string; updated_at: string }
        | undefined;
      if (parent === undefined) {
        return {
          status: "unavailable",
          parentKey,
          warning: `Parent "${parentKey}" could not be read; the task's own instructions are shown without its plan.`,
        };
      }
      return {
        status: "available",
        plan: {
          key: parent.key,
          title: parent.title,
          plan: parent.description,
          stage: resolveStageForColumn(parent.native_column, stageMapping),
          references: this.loadLinks(db, parent.key),
          updatedAt: parent.updated_at,
        },
      };
    } catch (err: unknown) {
      return {
        status: "unavailable",
        parentKey,
        warning: `Parent "${parentKey}" could not be read: ${getErrorMessage(err)}`,
      };
    }
  }

  /** Progress of the direct children; an epic also shows it while it has none (FR-09). */
  private loadEpicProgress(
    db: DatabaseSync,
    card: CardRecord,
    stageMapping: StageMapping,
  ): EpicProgress | null {
    const rows = db
      .prepare(
        `SELECT key, title, native_column
         FROM cards
         WHERE parent_key = ?
         ORDER BY key ASC
         LIMIT ?`,
      )
      .all(card.key, MAX_LISTED_CHILDREN + 1) as unknown as {
      key: string;
      title: string;
      native_column: string;
    }[];

    if (rows.length === 0 && card.type !== "epic") return null;

    const listComplete = rows.length <= MAX_LISTED_CHILDREN;
    const children = rows.slice(0, MAX_LISTED_CHILDREN).map((child) => ({
      key: child.key,
      title: child.title,
      stage: resolveStageForColumn(child.native_column, stageMapping),
    }));
    return summarizeEpicProgress(children, listComplete);
  }

  public async addCard(input: CreateCardInput, stageMapping: StageMapping): Promise<CardRecord> {
    this.assertWritable("addCard");

    const title = validateTitle(input.title);
    const stage: CanonicalStage = input.stage !== undefined ? validateStage(input.stage) : "backlog";
    const nativeColumn = resolveColumnForStage(stage, stageMapping);
    const cardType: CardType = input.type !== undefined ? validateCardType(input.type) : "task";
    const priority = input.priority !== undefined ? validatePriority(input.priority) : 3;
    const labels = input.labels !== undefined ? validateLabels(input.labels) : [];
    const description = input.description ?? "";
    const startDate =
      input.startDate != null ? validateIsoDateOrTimestamp(input.startDate, "startDate") : null;
    const dueDate =
      input.dueDate != null ? validateIsoDateOrTimestamp(input.dueDate, "dueDate") : null;
    const parentKey = input.parentKey != null ? validateCardKey(input.parentKey) : null;
    const modelHint =
      input.modelHint != null && input.modelHint.trim().length > 0 ? input.modelHint.trim() : null;
    const effortHint =
      input.effortHint != null && input.effortHint.trim().length > 0
        ? input.effortHint.trim()
        : null;

    const db = await this.openWritable();
    const now = new Date().toISOString();

    return runImmediateTransaction(db, () => {
      const projectRow = db
        .prepare("SELECT key, next_card_seq FROM projects WHERE key = ?")
        .get(input.projectKey) as { key: string; next_card_seq: number } | undefined;

      if (projectRow === undefined) {
        throw new BoardError({
          code: "NOT_FOUND",
          message: `Project "${input.projectKey}" does not exist.`,
        });
      }

      if (parentKey !== null) {
        assertValidParent(db, parentKey, {
          key: null,
          projectKey: input.projectKey,
        });
      }

      const seq = Number(projectRow.next_card_seq);
      const cardKey = `${input.projectKey}-${seq}`;

      db.prepare("UPDATE projects SET next_card_seq = ?, updated_at = ? WHERE key = ?").run(
        seq + 1,
        now,
        input.projectKey,
      );

      db.prepare(
        `INSERT INTO cards (
           key, project_key, title, description, stage, native_column,
           type, assignee, priority, start_date, due_date, parent_key,
           model_hint, effort_hint, creator_signature, version, created_at, updated_at
         ) VALUES (?, ?, ?, ?, ?, ?, ?, NULL, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?)`,
      ).run(
        cardKey,
        input.projectKey,
        title,
        description,
        stage,
        nativeColumn,
        cardType,
        priority,
        startDate,
        dueDate,
        parentKey,
        modelHint,
        effortHint,
        input.signature ?? null,
        now,
        now,
      );

      if (labels.length > 0) {
        const insertLabel = db.prepare(
          "INSERT OR IGNORE INTO card_labels (card_key, label) VALUES (?, ?)",
        );
        for (const label of labels) {
          insertLabel.run(cardKey, label);
        }
      }

      const created = this.loadCardRow(db, cardKey);
      return toCardRecord(created, labels, [], stageMapping);
    });
  }

  public async editCard(input: EditCardInput, stageMapping: StageMapping): Promise<CardRecord> {
    this.assertWritable("editCard");
    const safeKey = validateCardKey(input.cardKey);

    const nextTitle = input.title !== undefined ? validateTitle(input.title) : undefined;
    const nextPriority =
      input.priority !== undefined ? validatePriority(input.priority) : undefined;
    const nextStartDate =
      input.startDate === undefined
        ? undefined
        : input.startDate === null
          ? null
          : validateIsoDateOrTimestamp(input.startDate, "startDate");
    const nextDueDate =
      input.dueDate === undefined
        ? undefined
        : input.dueDate === null
          ? null
          : validateIsoDateOrTimestamp(input.dueDate, "dueDate");
    const nextLabels = input.labels !== undefined ? validateLabels(input.labels) : undefined;
    const addLabels = input.addLabels !== undefined ? validateLabels(input.addLabels) : undefined;
    const removeLabels =
      input.removeLabels !== undefined ? validateLabels(input.removeLabels) : undefined;
    const nextModelHint =
      input.modelHint === undefined
        ? undefined
        : input.modelHint === null || input.modelHint.trim().length === 0
          ? null
          : input.modelHint.trim();
    const nextEffortHint =
      input.effortHint === undefined
        ? undefined
        : input.effortHint === null || input.effortHint.trim().length === 0
          ? null
          : input.effortHint.trim();
    const nextParentKey =
      input.parentKey === undefined
        ? undefined
        : input.parentKey === null
          ? null
          : validateCardKey(input.parentKey);

    const db = await this.openWritable();
    const now = new Date().toISOString();

    return runImmediateTransaction(db, () => {
      const existing = this.loadCardRow(db, safeKey);

      if (input.expectedVersion !== undefined && existing.version !== input.expectedVersion) {
        throw new BoardError({
          code: "CONFLICT",
          message: `Version conflict on "${safeKey}": expected version ${input.expectedVersion}, current version is ${existing.version}.`,
          details: {
            cardKey: safeKey,
            expectedVersion: input.expectedVersion,
            currentVersion: existing.version,
          },
        });
      }

      assertActiveOwner(this.profileName, existing, input.actorIdentity, stageMapping);

      if (nextParentKey !== undefined && nextParentKey !== null) {
        assertValidParent(db, nextParentKey, {
          key: existing.key,
          projectKey: existing.project_key,
        });
      }

      const finalTitle = nextTitle ?? existing.title;
      const finalDescription = input.description ?? existing.description;
      const finalPriority = nextPriority ?? existing.priority;
      const finalStartDate = nextStartDate !== undefined ? nextStartDate : existing.start_date;
      const finalDueDate = nextDueDate !== undefined ? nextDueDate : existing.due_date;
      const finalModelHint = nextModelHint !== undefined ? nextModelHint : existing.model_hint;
      const finalEffortHint = nextEffortHint !== undefined ? nextEffortHint : existing.effort_hint;
      const finalParentKey = nextParentKey !== undefined ? nextParentKey : existing.parent_key;

      db.prepare(
        `UPDATE cards
         SET title = ?, description = ?, priority = ?, start_date = ?, due_date = ?,
             model_hint = ?, effort_hint = ?, parent_key = ?, version = version + 1, updated_at = ?
         WHERE key = ?`,
      ).run(
        finalTitle,
        finalDescription,
        finalPriority,
        finalStartDate,
        finalDueDate,
        finalModelHint,
        finalEffortHint,
        finalParentKey,
        now,
        safeKey,
      );

      if (nextLabels !== undefined) {
        db.prepare("DELETE FROM card_labels WHERE card_key = ?").run(safeKey);
        const insertLabel = db.prepare(
          "INSERT OR IGNORE INTO card_labels (card_key, label) VALUES (?, ?)",
        );
        for (const label of nextLabels) {
          insertLabel.run(safeKey, label);
        }
      } else {
        if (addLabels !== undefined && addLabels.length > 0) {
          const insertLabel = db.prepare(
            "INSERT OR IGNORE INTO card_labels (card_key, label) VALUES (?, ?)",
          );
          for (const label of addLabels) {
            insertLabel.run(safeKey, label);
          }
        }
        if (removeLabels !== undefined && removeLabels.length > 0) {
          const deleteLabel = db.prepare(
            "DELETE FROM card_labels WHERE card_key = ? AND label = ?",
          );
          for (const label of removeLabels) {
            deleteLabel.run(safeKey, label);
          }
        }
      }

      const updated = this.loadCardRow(db, safeKey);
      const { labelsByCard, depsByCard } = loadCardRelationsBatch(db, [safeKey]);
      return toCardRecord(
        updated,
        labelsByCard.get(safeKey) ?? [],
        depsByCard.get(safeKey) ?? [],
        stageMapping,
      );
    });
  }

  public async moveCard(input: MoveCardInput): Promise<CardRecord> {
    this.assertWritable("moveCard");
    const safeKey = validateCardKey(input.cardKey);
    const toStage = validateStage(input.toStage);
    const targetColumn = resolveColumnForStage(toStage, input.stageMapping);

    const db = await this.openWritable();
    const now = new Date().toISOString();

    return runImmediateTransaction(db, () => {
      const existing = this.loadCardRow(db, safeKey);

      if (input.expectedVersion !== undefined && existing.version !== input.expectedVersion) {
        throw new BoardError({
          code: "CONFLICT",
          message: `Version conflict on "${safeKey}": expected version ${input.expectedVersion}, current version is ${existing.version}.`,
          details: {
            cardKey: safeKey,
            expectedVersion: input.expectedVersion,
            currentVersion: existing.version,
          },
        });
      }

      const currentStage =
        resolveStageForColumn(existing.native_column, input.stageMapping) ??
        (existing.stage as CanonicalStage | null);

      assertActiveOwner(this.profileName, existing, input.actorIdentity, input.stageMapping, toStage === "in_progress");

      let nextAssignee: string | null = existing.assignee;

      if (toStage === "in_progress") {
        if (existing.assignee !== null && existing.assignee !== input.actorIdentity) {
          throw new BoardError({
            code: "CONFLICT",
            message: `Cannot start "${safeKey}": already owned by "${existing.assignee}".`,
            details: {
              cardKey: safeKey,
              currentOwner: existing.assignee,
              actorIdentity: input.actorIdentity,
            },
          });
        }

        this.assertDependenciesDone(db, safeKey, input.stageMapping, "in_progress");
        nextAssignee = input.actorIdentity;
      } else if (currentStage === "in_progress") {
        // Release active ownership when leaving in_progress (FR-06).
        nextAssignee = null;
      }
      if (toStage === "done") this.assertDependenciesDone(db, safeKey, input.stageMapping, "done");

      db.prepare(
        `UPDATE cards
         SET stage = ?, native_column = ?, assignee = ?, version = version + 1, updated_at = ?
         WHERE key = ?`,
      ).run(toStage, targetColumn, nextAssignee, now, safeKey);

      const updated = this.loadCardRow(db, safeKey);
      const { labelsByCard, depsByCard } = loadCardRelationsBatch(db, [safeKey]);
      return toCardRecord(
        updated,
        labelsByCard.get(safeKey) ?? [],
        depsByCard.get(safeKey) ?? [],
        input.stageMapping,
      );
    });
  }

  public async addComment(input: AddCommentInput): Promise<CardComment> {
    this.assertWritable("addComment");
    const safeKey = validateCardKey(input.cardKey);
    const body = validateCommentBody(input.body);
    const kind: CommentKind = input.kind ?? "comment";
    if (kind !== "comment") {
      throw new BoardError({
        code: "INVALID_ARGUMENT",
        message: "Checkpoints must be recorded with the explicit checkpoint option, not as ordinary comments.",
      });
    }
    assertNoReservedMarkers(body, "comment");
    const signature = input.signature ?? null;
    const author = input.author.trim();
    if (author.length === 0) {
      throw new BoardError({
        code: "INVALID_ARGUMENT",
        message: "Comment author must not be blank.",
      });
    }

    const db = await this.openWritable();
    const now = new Date().toISOString();

    return runImmediateTransaction(db, () => {
      const existing = this.loadCardRow(db, safeKey);
      assertActiveOwner(this.profileName, existing, input.actorIdentity);

      const res = db
        .prepare(
          `INSERT INTO card_comments (card_key, author, kind, body, signature, created_at)
           VALUES (?, ?, ?, ?, ?, ?)`,
        )
        .run(safeKey, author, kind, body, signature, now);

      db.prepare("UPDATE cards SET updated_at = ? WHERE key = ?").run(now, safeKey);

      return {
        id: String(res.lastInsertRowid),
        cardKey: safeKey,
        author,
        kind,
        body,
        signature,
        createdAt: now,
      };
    });
  }

  public async addCheckpoint(input: AddCheckpointInput): Promise<CheckpointRecord> {
    this.assertWritable("addCheckpoint");
    const safeKey = validateCardKey(input.cardKey);
    const author = input.author.trim();
    if (author.length === 0) {
      throw new BoardError({
        code: "INVALID_ARGUMENT",
        message: "Checkpoint author must not be blank.",
      });
    }
    const payload = JSON.stringify(input.content);
    const body = summarizeCheckpoint(input.content);
    const signature = input.signature ?? null;

    const db = await this.openWritable();
    const now = new Date().toISOString();

    // One atomic insert: a failed or interrupted submission leaves the previous checkpoint latest (AC-63).
    // Stage, access and assignment are untouched (AC-64, FR-10).
    return runImmediateTransaction(db, () => {
      const existing = this.loadCardRow(db, safeKey);
      assertActiveOwner(this.profileName, existing, input.actorIdentity);

      const res = db
        .prepare(
          `INSERT INTO card_comments (card_key, author, kind, body, checkpoint_json, signature, created_at)
           VALUES (?, ?, 'checkpoint', ?, ?, ?, ?)`,
        )
        .run(safeKey, author, body, payload, signature, now);

      db.prepare("UPDATE cards SET updated_at = ? WHERE key = ?").run(now, safeKey);

      return {
        ...input.content,
        id: String(res.lastInsertRowid),
        cardKey: safeKey,
        author,
        signature,
        createdAt: now,
      };
    });
  }

  public async changeDependency(
    input: ChangeDependencyInput,
    stageMapping: StageMapping,
  ): Promise<DependencyChange> {
    this.assertWritable("changeDependency");
    const safeKey = validateCardKey(input.cardKey);
    const blockerKey = validateCardKey(input.dependsOnKey);
    if (safeKey === blockerKey) {
      throw new BoardError({
        code: "INVALID_ARGUMENT",
        message: `Card "${safeKey}" cannot depend on itself.`,
      });
    }

    const db = await this.openWritable();
    const now = new Date().toISOString();

    return runImmediateTransaction(db, () => {
      const existing = this.loadCardRow(db, safeKey);
      assertActiveOwner(this.profileName, existing, input.actorIdentity, stageMapping);

      const changed =
        input.action === "add"
          ? this.insertDependency(db, existing, blockerKey, now, stageMapping)
          : this.deleteDependency(db, safeKey, blockerKey);

      if (changed) {
        db.prepare(
          "UPDATE cards SET version = version + 1, updated_at = ? WHERE key = ?",
        ).run(now, safeKey);
      }

      const updated = this.loadCardRow(db, safeKey);
      const { labelsByCard, depsByCard } = loadCardRelationsBatch(db, [safeKey]);
      return {
        card: toCardRecord(
          updated,
          labelsByCard.get(safeKey) ?? [],
          depsByCard.get(safeKey) ?? [],
          stageMapping,
        ),
        changed,
      };
    });
  }

  /** Only `done` satisfies a dependency, at a start and at a move to `done` (AC-71, PIN-33). */
  private assertDependenciesDone(db: DatabaseSync, cardKey: string, stageMapping: StageMapping, gate: DependencyGate): void {
    const rows = db
      .prepare(
        `SELECT d.depends_on_key, c.stage, c.native_column
         FROM card_dependencies d
         JOIN cards c ON c.key = d.depends_on_key
         WHERE d.card_key = ?
         ORDER BY d.depends_on_key ASC`,
      )
      .all(cardKey) as unknown as { depends_on_key: string; stage: string | null; native_column: string }[];
    const unresolved = rows
      .filter((row) => (resolveStageForColumn(row.native_column, stageMapping) ?? row.stage) !== "done")
      .map((row) => row.depends_on_key);
    if (unresolved.length === 0) return;
    const { start, hint } = blockedMoveText(cardKey, gate, unresolved);
    throw new BoardError({
      code: "CONFLICT",
      message: `${start}: unresolved dependencies (${unresolved.join(", ")}). Only "done" satisfies a blocker.${hint}`,
      details: { cardKey, unresolvedDependencies: unresolved },
    });
  }

  /** Add a same-project dependency unless it already exists; reject cycles (AC-71). */
  private insertDependency(
    db: DatabaseSync,
    card: Pick<CardRow, "key" | "project_key" | "stage" | "native_column">,
    blockerKey: string,
    now: string,
    stageMapping: StageMapping,
  ): boolean {
    const blocker = db
      .prepare("SELECT key, project_key, stage, native_column FROM cards WHERE key = ?")
      .get(blockerKey) as Pick<CardRow, "key" | "project_key" | "stage" | "native_column"> | undefined;
    if (blocker === undefined) {
      throw new BoardError({
        code: "NOT_FOUND",
        message: `Blocker card "${blockerKey}" was not found.`,
      });
    }
    if (blocker.project_key !== card.project_key) {
      throw new BoardError({
        code: "INVALID_ARGUMENT",
        message: `Blocker "${blockerKey}" belongs to project "${blocker.project_key}", not "${card.project_key}". Dependencies stay within one project.`,
      });
    }

    const already = db
      .prepare("SELECT 1 AS present FROM card_dependencies WHERE card_key = ? AND depends_on_key = ?")
      .get(card.key, blockerKey);
    if (already !== undefined) {
      return false;
    }

    // Walk the blocker's transitive prerequisites in one query; reaching the card means a cycle.
    const cycle = db
      .prepare(
        `WITH RECURSIVE upstream(key) AS (
           SELECT depends_on_key FROM card_dependencies WHERE card_key = ?
           UNION
           SELECT d.depends_on_key FROM card_dependencies d JOIN upstream u ON d.card_key = u.key
         )
         SELECT 1 AS found FROM upstream WHERE key = ? LIMIT 1`,
      )
      .get(blockerKey, card.key);
    if (cycle !== undefined) {
      throw new BoardError({
        code: "CONFLICT",
        message: `Adding "${blockerKey}" as a blocker of "${card.key}" would create a dependency cycle.`,
        details: { cardKey: card.key, dependsOnKey: blockerKey },
      });
    }

    const isDone = (row: Pick<CardRow, "stage" | "native_column">): boolean =>
      (resolveStageForColumn(row.native_column, stageMapping) ?? row.stage) === "done";
    if (isDone(card) && !isDone(blocker)) {
      throw new BoardError({
        code: "CONFLICT",
        message: openBlockerOnDoneText(card.key, blockerKey),
        details: { cardKey: card.key, unresolvedDependencies: [blockerKey] },
      });
    }

    db.prepare(
      "INSERT INTO card_dependencies (card_key, depends_on_key, created_at) VALUES (?, ?, ?)",
    ).run(card.key, blockerKey, now);
    return true;
  }

  private deleteDependency(db: DatabaseSync, cardKey: string, blockerKey: string): boolean {
    const res = db
      .prepare("DELETE FROM card_dependencies WHERE card_key = ? AND depends_on_key = ?")
      .run(cardKey, blockerKey);
    return Number(res.changes) > 0;
  }

  public async addLink(input: AddLinkInput): Promise<CardLink> {
    this.assertWritable("addLink");
    const safeKey = validateCardKey(input.cardKey);
    const kind = validateLinkKind(input.kind);
    const url = validateLinkUrl(input.url);
    const label = (input.label ?? "").trim();

    const db = await this.openWritable();
    const now = new Date().toISOString();

    return runImmediateTransaction(db, () => {
      const existing = this.loadCardRow(db, safeKey);
      assertActiveOwner(this.profileName, existing, input.actorIdentity);

      const res = db
        .prepare(
          `INSERT INTO card_links (card_key, kind, url, label, created_at)
           VALUES (?, ?, ?, ?, ?)`,
        )
        .run(safeKey, kind, url, label, now);

      db.prepare("UPDATE cards SET updated_at = ? WHERE key = ?").run(now, safeKey);

      return {
        id: String(res.lastInsertRowid),
        cardKey: safeKey,
        kind,
        url,
        label,
        createdAt: now,
      };
    });
  }

  public async transferCard(
    input: TransferCardInput,
    stageMapping: StageMapping,
  ): Promise<CardRecord> {
    this.assertWritable("transferCard");
    const safeKey = validateCardKey(input.cardKey);
    const expectedOwner = input.expectedCurrentOwner.trim();
    const targetOwner = input.targetOwner.trim();

    if (expectedOwner.length === 0 || targetOwner.length === 0) {
      throw new BoardError({
        code: "INVALID_ARGUMENT",
        message: "Both current owner and target owner must be non-empty.",
      });
    }

    const db = await this.openWritable();
    const now = new Date().toISOString();

    return runImmediateTransaction(db, () => {
      const existing = this.loadCardRow(db, safeKey);

      if (input.expectedVersion !== undefined && existing.version !== input.expectedVersion) {
        throw new BoardError({
          code: "CONFLICT",
          message: `Version conflict on "${safeKey}": expected version ${input.expectedVersion}, current version is ${existing.version}.`,
        });
      }

      const currentStage =
        resolveStageForColumn(existing.native_column, stageMapping) ??
        (existing.stage as CanonicalStage | null);

      if (currentStage !== "in_progress") {
        throw new BoardError({
          code: "CONFLICT",
          message: `Cannot transfer "${safeKey}": task is in stage "${currentStage ?? "unmapped"}", not "in_progress".`,
        });
      }

      if (existing.assignee !== expectedOwner) {
        throw new BoardError({
          code: "CONFLICT",
          message: `Ownership of "${safeKey}" changed before transfer (expected "${expectedOwner}", found "${existing.assignee ?? "unassigned"}").`,
          details: {
            cardKey: safeKey,
            expectedOwner,
            actualOwner: existing.assignee,
          },
        });
      }

      if (targetOwner === existing.assignee) {
        throw new BoardError({
          code: "CONFLICT",
          message: `Card "${safeKey}" is already owned by "${targetOwner}".`,
        });
      }

      db.prepare(
        `UPDATE cards
         SET assignee = ?, version = version + 1, updated_at = ?
         WHERE key = ?`,
      ).run(targetOwner, now, safeKey);

      const updated = this.loadCardRow(db, safeKey);
      const { labelsByCard, depsByCard } = loadCardRelationsBatch(db, [safeKey]);
      return toCardRecord(
        updated,
        labelsByCard.get(safeKey) ?? [],
        depsByCard.get(safeKey) ?? [],
        stageMapping,
      );
    });
  }

  private assertWritable(operation: string): void {
    if (this.readOnly) {
      throw new BoardError({
        code: "PROVIDER_READ_ONLY",
        message: `Cannot run "${operation}" on a read-only SQLite connection.`,
      });
    }
  }

  private loadCardRow(db: DatabaseSync, cardKey: string): CardRow {
    const row = db
      .prepare(
        `SELECT *
         FROM cards
         WHERE key = ?`,
      )
      .get(cardKey) as CardRow | undefined;

    if (row === undefined) {
      throw new BoardError({
        code: "NOT_FOUND",
        message: `Card "${cardKey}" was not found.`,
      });
    }
    return row;
  }

  public async checkHealth(stageMapping: StageMapping, projectKey?: string): Promise<ProviderHealthReport> {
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
      checkDb = new DatabaseSync(this.databasePath, { readOnly: true, timeout: SQLITE_BUSY_TIMEOUT_MS });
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
      const mapped = new Set(Object.values(stageMapping));
      const columns = checkDb
        .prepare(`SELECT native_column AS name, COUNT(*) AS cardCount FROM cards
          WHERE ?1 IS NULL OR project_key = ?1 GROUP BY native_column ORDER BY native_column`)
        .all(projectKey ?? null) as unknown as UnmappedColumn[];
      return {
        unmappedColumns: columns
          .filter((column) => !mapped.has(column.name))
          .map((column) => ({ name: column.name, cardCount: Number(column.cardCount) })),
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

    const db = new DatabaseSync(this.databasePath, { readOnly: this.readOnly, timeout: SQLITE_BUSY_TIMEOUT_MS });
    if (!this.readOnly) {
      db.exec("PRAGMA foreign_keys = ON;");
      // This handle is reused for writes, so an older database gets the columns here too.
      addSignatureColumns(db);
    }
    this.db = db;
    return db;
  }
}
