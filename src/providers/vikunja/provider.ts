import * as crypto from "node:crypto";
import {
  CODE_AVAILABILITY_NOTE,
  assertNoReservedMarkers,
  parseStoredCheckpoint,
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
  type BoardWarning,
  type CanonicalStage,
  type CardComment,
  type CardDetail,
  type CardPage,
  type CardHandoff,
  type CardLink,
  type CardRecord,
  type CardType,
  type ChangeDependencyInput,
  type CheckpointRecord,
  type CreateCardInput,
  type DependencyChange,
  type EditCardInput,
  type ListCardsFilter,
  type MoveCardInput,
  type ParentPlanView,
  type ProjectSummary,
  type ProviderCapabilities,
  type ProviderHealthReport,
  type StageMapping,
  type StarterProjectResult,
  type TransferCardInput,
} from "../../domain/types.js";
import {
  resolveColumnForStage,
  validateCardKey,
  validateCardType,
  validateCommentBody,
  validateIsoDateOrTimestamp,
  validateLabels,
  validateLimit,
  validateOffset,
  validateStageFilter,
  validateLinkKind,
  validateLinkUrl,
  validatePriority,
  validateStage,
  validateTitle,
} from "../../domain/validation.js";
import type { BoardProvider } from "../contract.js";
import { BACKUP_GUIDE_URL } from "../registry.js";
import { VikunjaHttp } from "./http.js";
import {
  assertProseHasNoBlock,
  changesProse,
  parseDescription,
  updateDescription,
  type FallbackMetadata,
  type ParsedDescription,
} from "./metadata.js";
import { lostFormatting } from "./rich-text.js";
import { readSigned, signedHtml } from "./signed-text.js";

function withWarnings(record: CardRecord, warnings: readonly BoardWarning[]): CardRecord {
  return warnings.length === 0 ? record : { ...record, providerWarnings: [...(record.providerWarnings ?? []), ...warnings] };
}

/**
 * Connection-only Vikunja provider (FR-01, FR-02, FR-03, FR-06, FR-08).
 *
 * - Stage comes only from the configured Kanban view's bucket (AC-124); a task is
 *   complete only when the mapped done bucket and the native done flag agree (AC-125).
 * - Ownership is the authenticated native account; starts are best-effort and checked
 *   before and after writing (AC-106, AC-121, AC-122).
 * - Edits use a best-effort `updated` timestamp precheck (AC-83).
 * - Type, model, effort and typed links live in the visible fallback block; parents
 *   and dependencies use native relations; checkpoints are reserved-marker comments.
 * - Board never creates projects, views, buckets, users or sample cards (AC-90).
 */

export const CHECKPOINT_COMMENT_MARKER = "faber-board:checkpoint";
const NULL_DATE = "0001-01-01T00:00:00Z";
const PAGE_SIZE = 50;
const MAX_PAGES = 40;
const MAX_RELATION_WALK = 200;
const MAX_COMMENT_PAGES = 20;

const VIKUNJA_CAPABILITIES: ProviderCapabilities = {
  dates: "native",
  labels: "native",
  links: "fallback",
  parents: "native",
  dependencies: "native",
  checkpoints: "fallback",
  assignment: "native",
  conflictCheck: "timestamp",
  assignmentGuarantee: "best-effort",
};

interface VUser {
  readonly id: number;
  readonly username: string;
}

interface VLabel {
  readonly id: number;
  readonly title: string;
}

interface VRelated {
  readonly id: number;
  readonly project_id: number;
}

interface VTask {
  readonly id: number;
  readonly title: string;
  readonly description: string;
  readonly project_id: number;
  readonly done: boolean;
  readonly due_date: string;
  readonly start_date: string;
  readonly priority: number;
  readonly assignees: readonly VUser[] | null;
  readonly labels: readonly VLabel[] | null;
  readonly related_tasks: Record<string, readonly VRelated[] | null> | null;
  readonly created: string;
  readonly updated: string;
  readonly [extra: string]: unknown;
}

interface VBucket {
  readonly id: number;
  readonly title: string;
  readonly tasks?: readonly VTask[] | null;
  readonly count?: number;
}

interface VView {
  readonly id: number;
  readonly project_id: number;
  readonly view_kind: string;
  readonly done_bucket_id: number;
}

interface VComment {
  readonly id: number;
  readonly comment: string;
  readonly author: VUser | null;
  readonly created: string;
}

interface VProject {
  readonly id: number;
  readonly title: string;
  readonly description: string;
  readonly identifier: string;
  readonly created: string;
}

interface Placement {
  readonly bucketId: number;
  readonly bucketTitle: string;
  readonly task: VTask;
}

interface Snapshot {
  readonly byTask: Map<number, Placement>;
  readonly buckets: readonly { readonly id: number; readonly title: string }[];
  readonly complete: boolean;
  /** Cards per column: the larger of the reported and the retrieved count. */
  readonly columnCounts: ReadonlyMap<number, number>;
}

export interface VikunjaProviderOptions {
  /** Board profile behind this connection, named in suggested commands. */
  readonly profileName?: string;
  readonly baseUrl: string;
  readonly insecureHttpConsent?: string;
  readonly loadToken: () => Promise<string>;
  readonly projectId: number;
  readonly viewId: number;
  readonly projectKey: string;
  /** Native username of the authenticated account (ownership identity). */
  readonly identity: string;
  readonly readOnly?: boolean;
  readonly stageMapping?: StageMapping;
  readonly timeoutMs?: number;
  readonly backoffMs?: number;
}

function fromVikunjaDate(value: string | null | undefined): string | null {
  if (value === null || value === undefined || value.startsWith("0001-01-01")) {
    return null;
  }
  return value.endsWith("T00:00:00Z") ? value.slice(0, 10) : value;
}

function toVikunjaDate(value: string | null): string {
  if (value === null) {
    return NULL_DATE;
  }
  return /^\d{4}-\d{2}-\d{2}$/.test(value) ? `${value}T00:00:00Z` : new Date(value).toISOString();
}

function relatedIds(task: VTask, kind: string): number[] {
  return (task.related_tasks?.[kind] ?? []).map((t) => t.id);
}

function usernames(task: VTask): string[] {
  return (task.assignees ?? []).map((u) => u.username);
}

function versionOf(task: VTask): number {
  const ms = Date.parse(task.updated);
  return Number.isFinite(ms) && ms > 0 ? ms : 1;
}

export class VikunjaProvider implements BoardProvider {
  public readonly kind = "vikunja" as const;
  public readonly displayName = "Vikunja";

  private readonly options: VikunjaProviderOptions;
  private http: VikunjaHttp | null = null;
  private view: VView | null = null;
  private self: VUser | null = null;

  public constructor(options: VikunjaProviderOptions) {
    this.options = options;
  }

  public getCapabilities(): ProviderCapabilities {
    return VIKUNJA_CAPABILITIES;
  }

  public async getEffectiveAccess(): Promise<AccessMode> {
    if (this.options.readOnly === true) return "read";
    const me = await this.currentUser();
    if (me.username !== this.options.identity) {
      throw new BoardError({ code: "ACCESS_DENIED", message: "The Vikunja credential does not match the configured account. Reconnect the profile before writing." });
    }
    return "write";
  }

  public async ensureStarterProject(): Promise<StarterProjectResult> {
    throw new BoardError({
      code: "UNSUPPORTED_OPERATION",
      message: "Board connects to an existing Vikunja project and never creates one.",
    });
  }

  public async getProject(projectKey: string): Promise<ProjectSummary | null> {
    if (projectKey !== this.options.projectKey) {
      return null;
    }
    const project = (await (await this.client()).get<VProject>(`/projects/${this.options.projectId}`)).data;
    const snapshot = await this.loadSnapshot();
    return {
      key: this.options.projectKey,
      name: project.title,
      description: project.description,
      cardCount: snapshot.byTask.size,
      createdAt: project.created,
    };
  }

  public async listProjects(): Promise<readonly ProjectSummary[]> {
    const project = await this.getProject(this.options.projectKey);
    return project !== null ? [project] : [];
  }

  // ---------------------------------------------------------------- reads

  public async listCards(filter: ListCardsFilter, stageMapping: StageMapping): Promise<CardPage> {
    const limit = validateLimit(filter.limit);
    const offset = validateOffset(filter.offset);
    if (filter.projectKey !== this.options.projectKey) {
      return { cards: [], total: 0 };
    }
    const stage = filter.stage !== undefined ? validateStageFilter(filter.stage) : undefined;
    const parentId = filter.parentKey !== undefined ? this.parseKey(filter.parentKey) : undefined;
    const since = filter.updatedSince !== undefined
      ? Date.parse(validateIsoDateOrTimestamp(filter.updatedSince, "updatedSince"))
      : undefined;
    const priority = filter.priority !== undefined ? validatePriority(filter.priority) : undefined;
    const snapshot = await this.loadSnapshot();

    if (!snapshot.complete) this.incompleteView();
    const cards = [...snapshot.byTask.values()]
      .filter(({ task }) => parentId === undefined || relatedIds(task, "parenttask").includes(parentId))
      .map((placement) => this.toRecord(placement.task, placement, stageMapping))
      .filter((card) => {
        if (stage !== undefined && card.stage !== (stage === "unmapped" ? null : stage)) return false;
        if (filter.active === true && (card.stage === null || !ACTIVE_STAGES.includes(card.stage))) return false;
        if (filter.assignee !== undefined && !(card.assignee ?? "").split(", ").includes(filter.assignee.trim())) return false;
        if (priority !== undefined && card.priority !== priority) return false;
        if (filter.label !== undefined && filter.label.trim().length > 0 && !card.labels.includes(filter.label.trim())) return false;
        if (since !== undefined && Date.parse(card.updatedAt) < since) return false;
        return true;
      })
      .sort((a, b) => Date.parse(b.updatedAt) - Date.parse(a.updatedAt) || a.key.localeCompare(b.key));
    return { cards: cards.slice(offset, offset + limit), total: cards.length };
  }

  public async showCard(cardKey: string, stageMapping: StageMapping): Promise<CardDetail | null> {
    const id = this.parseKey(cardKey);
    let task: VTask;
    try {
      task = await this.getTask(id);
    } catch (err: unknown) {
      if (isBoardError(err) && err.code === "NOT_FOUND") {
        return null;
      }
      throw err;
    }
    const snapshot = await this.loadSnapshot();
    const base = this.toRecord(task, snapshot.byTask.get(id) ?? null, stageMapping);
    const warnings = [...(base.providerWarnings ?? [])];
    if (!snapshot.complete) warnings.push({ code: "INCOMPLETE_VIEW", message: "Vikunja did not return the complete Kanban view. Stage and progress may be incomplete." });
    const comments = await this.loadComments(id);
    const parsed = parseDescription(task.description);
    const links = parsed.status === "valid" ? this.toLinks(base.key, parsed.metadata) : [];

    const parentIds = relatedIds(task, "parenttask");
    const parentPlan =
      parentIds[0] !== undefined ? await this.loadParentPlan(parentIds[0], snapshot, stageMapping) : null;
    const childIds = relatedIds(task, "subtask");
    const epicProgress =
      base.type === "epic" || childIds.length > 0
        ? summarizeEpicProgress(
            childIds.map((childId) => {
              const placement = snapshot.byTask.get(childId);
              const conflict = placement !== undefined && this.completionConflict(placement.task, placement, stageMapping);
              if (conflict) warnings.push({ ...conflict, message: `${this.keyFor(childId)}: ${conflict.message}` });
              return {
                key: this.keyFor(childId),
                title: placement?.task.title ?? "(not in the configured view)",
                stage: placement !== undefined && !conflict ? this.stageFor(placement, stageMapping) : null,
              };
            }),
            snapshot.complete,
          )
        : null;

    return {
      ...base,
      ...(warnings.length > 0 ? { providerWarnings: warnings } : {}),
      comments: comments.map((c) => this.toComment(base.key, c)),
      links,
      handoff: this.buildHandoff(base.key, comments),
      parentPlan,
      epicProgress,
    };
  }

  // ---------------------------------------------------------------- writes

  public async addCard(input: CreateCardInput, stageMapping: StageMapping): Promise<CardRecord> {
    this.assertWritable("addCard");
    if (input.projectKey !== this.options.projectKey) {
      throw new BoardError({
        code: "NOT_FOUND",
        message: `Project "${input.projectKey}" is not the connected Vikunja project "${this.options.projectKey}".`,
      });
    }
    const title = validateTitle(input.title);
    const stage: CanonicalStage = input.stage !== undefined ? validateStage(input.stage) : "backlog";
    const bucketId = this.bucketFor(stage, stageMapping);
    const cardType: CardType = input.type !== undefined ? validateCardType(input.type) : "task";
    const priority = input.priority !== undefined ? validatePriority(input.priority) : 3;
    const labels = input.labels !== undefined ? validateLabels(input.labels) : [];
    const prose = input.description ?? "";
    assertProseHasNoBlock(prose);
    const startDate = input.startDate != null ? validateIsoDateOrTimestamp(input.startDate, "startDate") : null;
    const dueDate = input.dueDate != null ? validateIsoDateOrTimestamp(input.dueDate, "dueDate") : null;
    const parentId = input.parentKey != null ? this.parseKey(validateCardKey(input.parentKey)) : null;
    const metadata: FallbackMetadata = {
      type: cardType,
      model: input.modelHint?.trim() || null,
      effort: input.effortHint?.trim() || null,
      links: [],
      createdBy: input.signature ?? null,
    };
    if (parentId !== null) {
      await this.assertValidParent(parentId, null);
    }

    const http = await this.client();
    const created = await http.write<VTask>("PUT", `/projects/${this.options.projectId}/tasks`, {
      title,
      description: updateDescription(parseDescription(""), { prose, metadata: () => metadata }),
      priority,
      start_date: toVikunjaDate(startDate),
      due_date: toVikunjaDate(dueDate),
    });
    const key = this.keyFor(created.id);

    // Follow-up writes report known effects instead of retrying (FR-08).
    try {
      await this.moveToBucket(created.id, bucketId);
      if (stage === "done") {
        await this.setDoneFlag(created.id, true);
      }
      for (const label of labels) {
        await this.attachLabel(created.id, label);
      }
      if (parentId !== null) {
        await http.write("PUT", `/tasks/${created.id}/relations`, {
          other_task_id: parentId,
          relation_kind: "parenttask",
        });
      }
    } catch (err: unknown) {
      throw new BoardError({
        code: isBoardError(err) ? err.code : "PROVIDER_ERROR",
        message: `Created ${key} in Vikunja, but a follow-up step failed: ${getErrorMessage(err)} Read ${key} before retrying.`,
        details: { cardKey: key },
        cause: err,
      });
    }
    return this.readSaved(created.id, stageMapping, parentId ?? undefined);
  }

  public async editCard(input: EditCardInput, stageMapping: StageMapping): Promise<CardRecord> {
    this.assertWritable("editCard");
    const id = this.parseKey(validateCardKey(input.cardKey));
    const nextTitle = input.title !== undefined ? validateTitle(input.title) : undefined;
    const nextPriority = input.priority !== undefined ? validatePriority(input.priority) : undefined;
    if (input.description !== undefined) assertProseHasNoBlock(input.description);
    const nextLabels = input.labels !== undefined ? validateLabels(input.labels) : undefined;
    const addLabels = input.addLabels !== undefined ? validateLabels(input.addLabels) : [];
    const removeLabels = input.removeLabels !== undefined ? validateLabels(input.removeLabels) : [];
    const nextStart = input.startDate === undefined ? undefined
      : input.startDate === null ? null : validateIsoDateOrTimestamp(input.startDate, "startDate");
    const nextDue = input.dueDate === undefined ? undefined
      : input.dueDate === null ? null : validateIsoDateOrTimestamp(input.dueDate, "dueDate");
    const nextParent = input.parentKey === undefined ? undefined
      : input.parentKey === null ? null : this.parseKey(validateCardKey(input.parentKey));

    // This check may read many cards, so the card itself is read after it and not edited from old data.
    if (nextParent !== undefined && nextParent !== null) {
      await this.assertValidParent(nextParent, id);
    }
    const task = await this.getTask(id);
    this.assertVersion(task, input.expectedVersion);
    await this.assertActiveOwner(task, input.actorIdentity, stageMapping);

    const parsed = parseDescription(task.description);
    const metadataChange = input.modelHint !== undefined || input.effortHint !== undefined
      ? (prev: FallbackMetadata): FallbackMetadata => ({
          ...prev,
          ...(input.modelHint !== undefined ? { model: input.modelHint?.trim() || null } : {}),
          ...(input.effortHint !== undefined ? { effort: input.effortHint?.trim() || null } : {}),
        })
      : undefined;
    const description = updateDescription(parsed, {
      ...(input.description !== undefined ? { prose: input.description } : {}),
      ...(metadataChange !== undefined ? { metadata: metadataChange } : {}),
    });

    const currentParents = relatedIds(task, "parenttask");
    if (nextParent !== undefined && currentParents.length > 1) {
      throw new BoardError({
        code: "CONFLICT",
        message: `${this.keyFor(id)} has several parents: ${currentParents.map((p) => this.keyFor(p)).join(", ")}. Board does not change them. Leave one parent in Vikunja first.`,
        details: { cardKey: this.keyFor(id) },
      });
    }
    const http = await this.client();
    await http.write("POST", `/tasks/${id}`, {
      ...task,
      title: nextTitle ?? task.title,
      description,
      priority: nextPriority ?? task.priority,
      start_date: nextStart !== undefined ? toVikunjaDate(nextStart) : task.start_date,
      due_date: nextDue !== undefined ? toVikunjaDate(nextDue) : task.due_date,
    });

    const current = new Set((task.labels ?? []).map((l) => l.title));
    const wanted = nextLabels !== undefined
      ? new Set(nextLabels)
      : new Set([...[...current].filter((l) => !removeLabels.includes(l)), ...addLabels]);
    for (const label of task.labels ?? []) {
      if (!wanted.has(label.title)) {
        await http.write("DELETE", `/tasks/${id}/labels/${label.id}`);
      }
    }
    for (const label of wanted) {
      if (!current.has(label)) {
        await this.attachLabel(id, label);
      }
    }

    if (nextParent !== undefined) {
      await this.writeParent(id, currentParents[0], nextParent);
    }
    const record = await this.readSaved(id, stageMapping, nextParent);
    const lost = input.description !== undefined && changesProse(parsed, input.description)
      ? lostFormatting(parsed.stored)
      : [];
    if (lost.length === 0) return record;
    const warning = {
      code: "FORMATTING_REPLACED",
      message: `The new description is plain text; this formatting was removed: ${lost.join(", ")}.`,
    };
    return { ...record, providerWarnings: [...(record.providerWarnings ?? []), warning] };
  }

  public async moveCard(input: MoveCardInput): Promise<CardRecord> {
    this.assertWritable("moveCard");
    const id = this.parseKey(validateCardKey(input.cardKey));
    const toStage = validateStage(input.toStage);
    const targetBucket = this.bucketFor(toStage, input.stageMapping);

    const task = await this.getTask(id);
    this.assertVersion(task, input.expectedVersion);
    const snapshot = await this.loadSnapshot();
    const placement = snapshot.byTask.get(id) ?? null;
    if (!snapshot.complete || placement === null) this.incompleteView();
    const currentStage = this.stageFor(placement, input.stageMapping);
    const me = await this.currentUser();
    if (toStage !== "in_progress" || usernames(task).length !== 0) {
      this.assertOwnerAt(task, currentStage, input.actorIdentity);
    }

    const assigned = usernames(task);
    if (toStage === "in_progress") {
      // Never displace a native assignment (AC-122); ambiguous assignment is refused.
      const others = assigned.filter((u) => u !== me.username);
      if (others.length > 0) {
        throw new BoardError({
          code: "CONFLICT",
          message: `Cannot start ${this.keyFor(id)}: it is assigned to ${others.join(", ")} in Vikunja. The assignment was left unchanged.`,
          details: { cardKey: this.keyFor(id), currentOwner: others.join(", ") },
        });
      }
    }
    if (toStage === "in_progress" || toStage === "done") {
      const blocked = this.dependencyProblem(task, snapshot, input.stageMapping, toStage);
      if (blocked !== null) throw blocked;
    }

    const http = await this.client();
    if (placement?.bucketId !== targetBucket) {
      await this.moveToBucket(id, targetBucket);
    }
    // Vikunja couples the flag only to the view's own done bucket; when the mapped
    // done or cancelled bucket differs, set or clear it explicitly (AC-126).
    await this.setDoneFlag(id, toStage === "done");

    if (toStage === "in_progress" && !assigned.includes(me.username)) {
      await http.write("PUT", `/tasks/${id}/assignees`, { user_id: me.id });
    } else if (toStage !== "in_progress" && currentStage === "in_progress" && assigned.includes(me.username)) {
      // Release only this account's assignment; other assignees stay (FR-06).
      await http.write("DELETE", `/tasks/${id}/assignees/${me.id}`);
    }

    // Verify bucket, completion flag and assignment after writing (FR-01, FR-06).
    const after = await this.getTask(id);
    const afterSnapshot = await this.loadSnapshot();
    const afterPlacement = afterSnapshot.byTask.get(id) ?? null;
    const wantDone = toStage === "done";
    if (afterPlacement?.bucketId !== targetBucket || after.done !== wantDone) {
      throw new BoardError({
        code: "CONFLICT",
        message: `Moving ${this.keyFor(id)} to ${toStage} did not settle: bucket ${String(afterPlacement?.bucketId ?? "none")} with done=${String(after.done)}. Read the card before repairing it.`,
        details: { cardKey: this.keyFor(id), bucketId: afterPlacement?.bucketId ?? null, done: after.done },
      });
    }
    const warnings: BoardWarning[] = [];
    const afterAssigned = usernames(after);
    if (toStage === "in_progress" && (afterAssigned.length !== 1 || afterAssigned[0] !== me.username)) {
      warnings.push({
        code: "ASSIGNMENT_CONFLICT",
        message: `The current account is not the sole verified assignee (${afterAssigned.join(", ") || "unassigned"}). Resolve the assignment before continuing.`,
      });
    }
    if (wantDone) warnings.push(...this.openDependencyWarnings(after, afterSnapshot, input.stageMapping));
    return withWarnings(this.toRecord(after, afterPlacement, input.stageMapping), warnings);
  }

  public async addComment(input: AddCommentInput): Promise<CardComment> {
    this.assertWritable("addComment");
    const id = this.parseKey(validateCardKey(input.cardKey));
    const body = validateCommentBody(input.body);
    if ((input.kind ?? "comment") !== "comment") {
      throw new BoardError({
        code: "INVALID_ARGUMENT",
        message: "Checkpoints must be recorded with the explicit checkpoint option, not as ordinary comments.",
      });
    }
    assertNoReservedMarkers(body, "comment");
    const task = await this.getTask(id);
    await this.assertActiveOwner(task, input.actorIdentity);
    const created = await (await this.client()).write<VComment>("PUT", `/tasks/${id}/comments`, { comment: signedHtml(input.signature, body) });
    return this.toComment(this.keyFor(id), created);
  }

  public async addCheckpoint(input: AddCheckpointInput): Promise<CheckpointRecord> {
    this.assertWritable("addCheckpoint");
    const id = this.parseKey(validateCardKey(input.cardKey));
    const task = await this.getTask(id);
    await this.assertActiveOwner(task, input.actorIdentity);
    const created = await (await this.client()).write<VComment>("PUT", `/tasks/${id}/comments`, {
      comment: signedHtml(input.signature, `${CHECKPOINT_COMMENT_MARKER}\n${JSON.stringify(input.content)}`),
    });
    return {
      ...input.content,
      id: String(created.id),
      cardKey: this.keyFor(id),
      author: created.author?.username ?? input.author,
      signature: input.signature ?? null,
      createdAt: created.created,
    };
  }

  public async changeDependency(input: ChangeDependencyInput, stageMapping: StageMapping): Promise<DependencyChange> {
    this.assertWritable("changeDependency");
    const id = this.parseKey(validateCardKey(input.cardKey));
    const blockerId = this.parseKey(validateCardKey(input.dependsOnKey));
    if (id === blockerId) {
      throw new BoardError({ code: "INVALID_ARGUMENT", message: `Card "${input.cardKey}" cannot depend on itself.` });
    }
    const task = await this.getTask(id);
    const snapshot = await this.assertActiveOwner(task, input.actorIdentity, stageMapping);
    const existing = relatedIds(task, "blocked");
    const http = await this.client();

    if (input.action === "remove") {
      if (!existing.includes(blockerId)) {
        return { card: await this.readRecord(id, stageMapping), changed: false };
      }
      await http.write("DELETE", `/tasks/${id}/relations/blocked/${blockerId}`);
      return { card: await this.readSaved(id, stageMapping), changed: true };
    }

    // getTask enforces the same project: blockers from other projects read as not found.
    await this.getTask(blockerId, "Blocker card");
    if (existing.includes(blockerId)) {
      return { card: await this.readRecord(id, stageMapping), changed: false };
    }
    await this.assertNoCycle(id, blockerId);
    if (this.isInDone(id, snapshot, stageMapping) && !this.isComplete(blockerId, snapshot, stageMapping)) {
      throw new BoardError({
        code: "CONFLICT",
        message: openBlockerOnDoneText(this.keyFor(id), this.keyFor(blockerId)),
        details: { cardKey: this.keyFor(id), unresolvedDependencies: [this.keyFor(blockerId)] },
      });
    }
    await http.write("PUT", `/tasks/${id}/relations`, { other_task_id: blockerId, relation_kind: "blocked" });
    const after = await this.getTask(id);
    const afterSnapshot = await this.loadSnapshot();
    const record = this.toRecord(after, afterSnapshot.byTask.get(id) ?? null, stageMapping);
    const warnings = record.stage === "done" ? this.openDependencyWarnings(after, afterSnapshot, stageMapping) : [];
    return { card: withWarnings(record, warnings), changed: true };
  }

  public async addLink(input: AddLinkInput): Promise<CardLink> {
    this.assertWritable("addLink");
    const id = this.parseKey(validateCardKey(input.cardKey));
    const kind = validateLinkKind(input.kind);
    const url = validateLinkUrl(input.url);
    const label = (input.label ?? "").trim();
    const task = await this.getTask(id);
    await this.assertActiveOwner(task, input.actorIdentity);
    const link = { id: crypto.randomUUID(), kind, url, label, createdAt: new Date().toISOString() };
    const description = updateDescription(parseDescription(task.description), {
      metadata: (prev) => ({ ...prev, links: [...prev.links, link] }),
    });
    await (await this.client()).write("POST", `/tasks/${id}`, { ...task, description });
    return { ...link, cardKey: this.keyFor(id) };
  }

  public async transferCard(input: TransferCardInput, stageMapping: StageMapping): Promise<CardRecord> {
    this.assertWritable("transferCard");
    const id = this.parseKey(validateCardKey(input.cardKey));
    const task = await this.getTask(id);
    this.assertVersion(task, input.expectedVersion);
    const snapshot = await this.loadSnapshot();
    const placement = snapshot.byTask.get(id) ?? null;
    if (placement === null || this.stageFor(placement, stageMapping) !== "in_progress") {
      throw new BoardError({ code: "CONFLICT", message: `Cannot transfer ${this.keyFor(id)}: it is not in progress.` });
    }
    const assigned = usernames(task);
    if (assigned.length !== 1 || assigned[0] !== input.expectedCurrentOwner) {
      throw new BoardError({
        code: "CONFLICT",
        message: `Assignment of ${this.keyFor(id)} changed before transfer (expected "${input.expectedCurrentOwner}", found "${assigned.join(", ") || "unassigned"}").`,
      });
    }
    const http = await this.client();
    const members = (await http.get<VUser[]>(`/projects/${this.options.projectId}/projectusers`)).data ?? [];
    const target = members.find((u) => u.username === input.targetOwner);
    if (target === undefined) {
      throw new BoardError({
        code: "NOT_FOUND",
        message: `Target account "${input.targetOwner}" is not a member of the connected Vikunja project.`,
      });
    }
    const previous = (task.assignees ?? [])[0];
    await http.write("PUT", `/tasks/${id}/assignees`, { user_id: target.id });
    if (previous !== undefined) {
      try {
        await http.write("DELETE", `/tasks/${id}/assignees/${previous.id}`);
      } catch (cause: unknown) {
        throw new BoardError({
          code: "WRITE_UNCERTAIN",
          message: `The target was assigned to ${this.keyFor(id)}, but removing the previous owner could not be confirmed. Re-read the assignment before retrying.`,
          cause,
        });
      }
    }
    return this.readSaved(id, stageMapping);
  }

  public async checkHealth(stageMapping: StageMapping): Promise<ProviderHealthReport> {
    try {
      const me = await this.currentUser();
      const view = await this.loadView();
      const snapshot = await this.loadSnapshot();
      const bucketIds = new Set(snapshot.buckets.map((b) => String(b.id)));
      const missing = Object.entries(stageMapping)
        .filter(([, bucket]) => bucket !== undefined && !bucketIds.has(bucket))
        .map(([stage]) => stage);
      const viewOk = view.view_kind === "kanban";
      const mapped = new Set(Object.values(stageMapping));
      return {
        unmappedColumns: snapshot.buckets
          .filter((bucket) => !mapped.has(String(bucket.id)))
          .map((bucket) => ({ name: bucket.title, cardCount: snapshot.columnCounts.get(bucket.id) ?? 0 }))
          .filter((column) => column.cardCount > 0),
        reachable: viewOk && missing.length === 0,
        credentialValid: me.username === this.options.identity,
        effectiveAccess: await this.getEffectiveAccess(),
        message: !viewOk
          ? `Configured view ${view.id} is not a Kanban view.`
          : missing.length > 0
            ? `Mapped buckets no longer exist for: ${missing.join(", ")}.`
            : `Vikunja is reachable as "${me.username}"; project ${this.options.projectId}, Kanban view ${view.id} with ${snapshot.buckets.length} buckets.`,
        storageNote:
          `Vikunja owns the data: back up its database and attachment files with the Vikunja procedure (${BACKUP_GUIDE_URL}#vikunja).`,
      };
    } catch (err: unknown) {
      return {
        reachable: false,
        credentialValid: !(isBoardError(err) && err.code === "ACCESS_DENIED"),
        effectiveAccess: "read",
        message: `Vikunja check failed: ${getErrorMessage(err)}`,
      };
    }
  }

  public async close(): Promise<void> {
    this.http = null;
  }

  // ---------------------------------------------------------------- internals

  private async client(): Promise<VikunjaHttp> {
    if (this.http === null) {
      this.http = new VikunjaHttp({
        baseUrl: this.options.baseUrl,
        token: await this.options.loadToken(),
        ...(this.options.insecureHttpConsent !== undefined ? { insecureHttpConsent: this.options.insecureHttpConsent } : {}),
        ...(this.options.timeoutMs !== undefined ? { timeoutMs: this.options.timeoutMs } : {}),
        ...(this.options.backoffMs !== undefined ? { backoffMs: this.options.backoffMs } : {}),
      });
    }
    return this.http;
  }

  private assertWritable(operation: string): void {
    if (this.options.readOnly === true) {
      throw new BoardError({
        code: "PROVIDER_READ_ONLY",
        message: `Cannot run "${operation}" on a read-only Vikunja connection.`,
      });
    }
  }

  private keyFor(taskId: number): string {
    return `${this.options.projectKey}-${taskId}`;
  }

  /** Keys resolve only within the configured board; never search elsewhere (FR-01). */
  private parseKey(cardKey: string): number {
    const prefix = `${this.options.projectKey}-`;
    const key = cardKey.trim();
    const rest = key.startsWith(prefix) ? key.slice(prefix.length) : "";
    if (!/^[1-9]\d{0,15}$/.test(rest)) {
      throw new BoardError({
        code: "NOT_FOUND",
        message: `Card "${cardKey}" does not belong to the active Vikunja board (keys look like ${prefix}<id>).`,
      });
    }
    return Number(rest);
  }

  private async currentUser(): Promise<VUser> {
    if (this.self === null) {
      this.self = (await (await this.client()).get<VUser>("/user")).data;
    }
    return this.self;
  }

  private async loadView(): Promise<VView> {
    if (this.view === null) {
      const view = (await (await this.client()).get<VView>(
        `/projects/${this.options.projectId}/views/${this.options.viewId}`,
      )).data;
      this.view = view;
    }
    return this.view;
  }

  private async getTask(id: number, label = "Card"): Promise<VTask> {
    const task = (await (await this.client()).get<VTask>(`/tasks/${id}`)).data;
    if (task.project_id !== this.options.projectId) {
      throw new BoardError({
        code: "NOT_FOUND",
        message: `${label} "${this.keyFor(id)}" is not in the connected Vikunja project.`,
      });
    }
    return task;
  }

  /** Read bucket membership from the configured view, page by page (AC-124, DATA-03). */
  private async loadSnapshot(): Promise<Snapshot> {
    const http = await this.client();
    const byTask = new Map<number, Placement>();
    const buckets = new Map<number, string>();
    const counts = new Map<number, number>();
    let complete = false;
    let totalPages = 1;
    for (let page = 1; page <= MAX_PAGES; page += 1) {
      const before = byTask.size;
      const res = await http.get<VBucket[] | null>(
        `/projects/${this.options.projectId}/views/${this.options.viewId}/tasks?page=${page}&per_page=${PAGE_SIZE}`,
      );
      totalPages = Math.max(totalPages, res.totalPages ?? 1);
      for (const bucket of res.data ?? []) {
        buckets.set(bucket.id, bucket.title);
        if (Number.isSafeInteger(bucket.count) && bucket.count !== undefined && bucket.count >= 0) {
          counts.set(bucket.id, Math.max(bucket.count, counts.get(bucket.id) ?? 0));
        }
        for (const task of bucket.tasks ?? []) {
          byTask.set(task.id, { bucketId: bucket.id, bucketTitle: bucket.title, task });
        }
      }
      const observed = new Map<number, number>();
      for (const { bucketId } of byTask.values()) observed.set(bucketId, (observed.get(bucketId) ?? 0) + 1);
      const reconciled = [...counts].every(([id, count]) => (observed.get(id) ?? 0) >= count);
      if (page >= totalPages && reconciled) {
        complete = true;
        break;
      }
      if (page > 1 && before === byTask.size) break;
    }
    const columnCounts = new Map(counts);
    const retrieved = new Map<number, number>();
    for (const { bucketId } of byTask.values()) retrieved.set(bucketId, (retrieved.get(bucketId) ?? 0) + 1);
    for (const [id, count] of retrieved) columnCounts.set(id, Math.max(count, columnCounts.get(id) ?? 0));
    return { byTask, buckets: [...buckets].map(([id, title]) => ({ id, title })), complete, columnCounts };
  }

  private stageFor(placement: Placement, stageMapping: StageMapping): CanonicalStage | null {
    const bucket = String(placement.bucketId);
    for (const [stage, mapped] of Object.entries(stageMapping)) {
      if (mapped === bucket) return stage as CanonicalStage;
    }
    return null;
  }

  private bucketFor(stage: CanonicalStage, stageMapping: StageMapping): number {
    return Number(resolveColumnForStage(stage, stageMapping));
  }

  private toRecord(task: VTask, placement: Placement | null, stageMapping: StageMapping): CardRecord {
    const parsed = parseDescription(task.description ?? "");
    const metadata = parsed.status === "valid" ? parsed.metadata : null;
    const stage = placement !== null ? this.stageFor(placement, stageMapping) : null;
    const warnings: BoardWarning[] = [];
    if (parsed.status === "malformed") {
      warnings.push({
        code: "FALLBACK_METADATA_IGNORED",
        message: "The faber-board metadata block is damaged; its type, model, effort and link fields were ignored.",
      });
    }
    const completion = this.completionConflict(task, placement, stageMapping);
    if (completion !== null) warnings.push(completion);
    const parentIds = relatedIds(task, "parenttask");
    const parentId = parentIds[0];
    if (parentIds.length > 1) {
      warnings.push({
        code: "MULTIPLE_PARENTS",
        message: `This card has several parents: ${parentIds.map((id) => this.keyFor(id)).join(", ")}. Only the first is shown. Leave one in Vikunja before changing the parent.`,
      });
    }
    const assigned = usernames(task);
    return {
      key: this.keyFor(task.id),
      projectKey: this.options.projectKey,
      title: task.title,
      description: parsed.prose,
      stage,
      nativeColumn: placement?.bucketTitle ?? "(not in the configured view)",
      unmappedStage: stage === null,
      type: metadata?.type ?? "task",
      assignee: assigned.length > 0 ? assigned.join(", ") : null,
      priority: task.priority >= 1 && task.priority <= 5 ? task.priority : null,
      labels: (task.labels ?? []).map((l) => l.title).sort(),
      dependencies: relatedIds(task, "blocked").map((id) => this.keyFor(id)).sort(),
      startDate: fromVikunjaDate(task.start_date),
      dueDate: fromVikunjaDate(task.due_date),
      parentKey: parentId !== undefined ? this.keyFor(parentId) : null,
      modelHint: metadata?.model ?? null,
      effortHint: metadata?.effort ?? null,
      creatorSignature: metadata?.createdBy ?? null,
      version: versionOf(task),
      createdAt: task.created,
      updatedAt: task.updated,
      ...(warnings.length > 0 ? { providerWarnings: warnings } : {}),
    };
  }

  /** The mapped done bucket and native flag must agree (FR-01, AC-125). */
  private completionConflict(
    task: VTask,
    placement: Placement | null,
    stageMapping: StageMapping,
  ): BoardWarning | null {
    const inDone = placement !== null && this.stageFor(placement, stageMapping) === "done";
    if (inDone === task.done) return null;
    return {
      code: "COMPLETION_CONFLICT",
      message: inDone
        ? "The task is in the done bucket but Vikunja's completion flag is clear; it does not count as complete."
        : "Vikunja marks the task complete but it is not in the mapped done bucket; it does not count as complete.",
    };
  }

  private async readRecord(id: number, stageMapping: StageMapping): Promise<CardRecord> {
    return this.toRecord(await this.getTask(id), (await this.loadSnapshot()).byTask.get(id) ?? null, stageMapping);
  }

  /** Read a card after its write was confirmed; pass the parent that was written to verify it (FR-08, FR-09). */
  private async readSaved(id: number, stageMapping: StageMapping, writtenParent?: number | null): Promise<CardRecord> {
    const readBack = async <T>(read: () => Promise<T>): Promise<T> => {
      try {
        return await read();
      } catch (err: unknown) {
        const key = this.keyFor(id);
        throw new BoardError({
          code: "WRITE_UNCERTAIN",
          message: `The change to ${key} was saved, but reading it back failed: ${getErrorMessage(err)} Read ${key} before retrying.`,
          details: { cardKey: key },
          cause: err,
        });
      }
    };
    const task = await readBack(() => this.getTask(id));
    // A parent conflict that is already known must not be lost to a failing board read.
    if (writtenParent !== undefined) this.assertParentSaved(task, writtenParent);
    const snapshot = await readBack(() => this.loadSnapshot());
    return this.toRecord(task, snapshot.byTask.get(id) ?? null, stageMapping);
  }

  private assertVersion(task: VTask, expected: number | undefined): void {
    if (expected !== undefined && versionOf(task) !== expected) {
      throw new BoardError({
        code: "CONFLICT",
        message: `Version conflict on ${this.keyFor(task.id)}: expected ${expected}, current ${versionOf(task)}. Re-read the card first.`,
        details: { cardKey: this.keyFor(task.id), expectedVersion: expected, currentVersion: versionOf(task) },
      });
    }
  }

  private incompleteView(): never {
    throw new BoardError({ code: "PROVIDER_ERROR", message: "Vikunja did not return the complete configured Kanban view. Re-read before relying on task stages or changing work." });
  }

  private assertOwnerAt(task: VTask, stage: CanonicalStage | null, actorIdentity: string): void {
    const assigned = usernames(task);
    if (stage === "in_progress" && (assigned.length !== 1 || assigned[0] !== actorIdentity)) {
      throw new BoardError({
        code: "CONFLICT",
        message: assigned.length === 0
          ? unownedInProgressMessage(this.keyFor(task.id), this.options.profileName)
          : `${this.keyFor(task.id)} requires one verified current owner. Assigned: ${assigned.join(", ")}. Resolve the assignment before continuing.`,
        details: { cardKey: this.keyFor(task.id), currentOwner: assigned.join(", "), actorIdentity },
      });
    }
  }

  private async assertActiveOwner(task: VTask, actorIdentity: string, stageMapping = this.options.stageMapping): Promise<Snapshot> {
    const snapshot = await this.loadSnapshot();
    const placement = snapshot.byTask.get(task.id);
    if (!snapshot.complete || placement === undefined) this.incompleteView();
    const assigned = usernames(task);
    if (stageMapping === undefined && (assigned.length !== 1 || assigned[0] !== actorIdentity)) {
      throw new BoardError({ code: "CONFLICT", message: "Cannot verify the task owner without the configured stage mapping." });
    }
    if (stageMapping !== undefined) this.assertOwnerAt(task, this.stageFor(placement, stageMapping), actorIdentity);
    return snapshot;
  }

  private isInDone(taskId: number, snapshot: Snapshot, stageMapping: StageMapping): boolean {
    const placement = snapshot.byTask.get(taskId);
    return placement !== undefined && this.stageFor(placement, stageMapping) === "done";
  }

  /** A blocker counts only in the done bucket with its completion flag set (AC-125). */
  private isComplete(taskId: number, snapshot: Snapshot, stageMapping: StageMapping): boolean {
    return this.isInDone(taskId, snapshot, stageMapping) && snapshot.byTask.get(taskId)?.task.done === true;
  }

  /** Vikunja has no transaction, so a dependency can appear between the check and the write (PIN-63). */
  private openDependencyWarnings(task: VTask, snapshot: Snapshot, stageMapping: StageMapping): BoardWarning[] {
    const open = relatedIds(task, "blocked").filter((id) => !this.isComplete(id, snapshot, stageMapping));
    if (open.length === 0) return [];
    const key = this.keyFor(task.id);
    if (!snapshot.complete) {
      return [{ code: "DEPENDENCY_UNVERIFIED", message: `${key} is done, but Vikunja did not return the complete view after the write, so its dependencies could not be checked again. Read the card again.` }];
    }
    return [{
      code: "DEPENDENCY_CONFLICT",
      message: `${key} is done, but a check after the write found dependencies that are not (${open.map((id) => this.keyFor(id)).join(", ")}). Finish them, remove a dependency that no longer applies, or move ${key} back.`,
    }];
  }

  private dependencyProblem(task: VTask, snapshot: Snapshot, stageMapping: StageMapping, gate: DependencyGate): BoardError | null {
    const unresolved: string[] = [];
    const conflicts: string[] = [];
    for (const blockerId of relatedIds(task, "blocked")) {
      if (this.isComplete(blockerId, snapshot, stageMapping)) continue;
      const halfDone = this.isInDone(blockerId, snapshot, stageMapping) || snapshot.byTask.get(blockerId)?.task.done === true;
      (halfDone ? conflicts : unresolved).push(this.keyFor(blockerId));
    }
    if (unresolved.length === 0 && conflicts.length === 0) return null;
    const parts: string[] = [];
    if (unresolved.length > 0) parts.push(`unresolved dependencies (${unresolved.join(", ")})`);
    if (conflicts.length > 0) {
      parts.push(`completion conflicts (${conflicts.join(", ")}): done bucket and Vikunja completion flag disagree`);
    }
    const { start, hint } = blockedMoveText(this.keyFor(task.id), gate, [...unresolved, ...conflicts]);
    return new BoardError({
      code: "CONFLICT",
      message: `${start}: ${parts.join("; ")}. Only "done" with a set completion flag satisfies a blocker.${hint}`,
      details: { cardKey: this.keyFor(task.id), unresolvedDependencies: unresolved, completionConflicts: conflicts },
    });
  }

  /** Any card of the project can be a parent, as long as no cycle results (FR-09). */
  private async assertValidParent(parentId: number, childId: number | null): Promise<void> {
    const parentKey = this.keyFor(parentId);
    if (childId === parentId) throw ownParentError(parentKey);
    let parent: VTask;
    try {
      parent = await this.getTask(parentId, "Parent");
    } catch (err: unknown) {
      if (isBoardError(err) && err.code === "NOT_FOUND") {
        throw new BoardError({
          code: "NOT_FOUND",
          message: `Parent "${parentKey}" was not found in the connected project; parents must belong to the same project.`,
          cause: err,
        });
      }
      throw err;
    }

    // Relations have no batch endpoint; the walk is bounded (DATA-01 exception).
    const above = new Set<number>();
    const queue = [parent];
    for (let task = queue.shift(); task !== undefined; task = queue.shift()) {
      for (const id of relatedIds(task, "parenttask")) {
        if (id === childId) throw parentCycleError(this.keyFor(id), parentKey);
        if (id === parentId || above.has(id)) continue;
        above.add(id);
        if (above.size > MAX_CARDS_ABOVE_PARENT) throw tooManyCardsAboveError(parentKey);
        try {
          queue.push(await this.getTask(id));
        } catch (err: unknown) {
          throw uncheckedParentError(parentKey, `"${this.keyFor(id)}" could not be read (${getErrorMessage(err)})`, err);
        }
      }
    }
  }

  /** Replace or remove the only parent. A failure reports what is known instead of success (FR-09). */
  private async writeParent(id: number, current: number | undefined, next: number | null): Promise<void> {
    if (current === next || (current === undefined && next === null)) return;
    const http = await this.client();
    const known: string[] = [];
    try {
      if (current !== undefined) {
        await http.write("DELETE", `/tasks/${id}/relations/parenttask/${current}`);
        known.push(`The parent ${this.keyFor(current)} was removed.`);
      }
      if (next !== null) {
        await http.write("PUT", `/tasks/${id}/relations`, { other_task_id: next, relation_kind: "parenttask" });
      }
    } catch (err: unknown) {
      const key = this.keyFor(id);
      const step = known.length === 0 && current !== undefined
        ? `Removing the parent ${this.keyFor(current)}`
        : `Setting the parent ${next === null ? "" : this.keyFor(next)}`;
      throw new BoardError({
        code: "WRITE_UNCERTAIN",
        message: [`The parent change of ${key} is not confirmed.`, ...known,
          `${step} failed: ${getErrorMessage(err)}`, `Other changes in the same edit were saved. Read ${key} before retrying.`].join(" "),
        details: { cardKey: key },
        cause: err,
      });
    }
  }

  /** Vikunja has no conditional write, so a competing parent change is looked for afterwards (DATA-06). */
  private assertParentSaved(task: VTask, expected: number | null): void {
    const found = relatedIds(task, "parenttask");
    if (expected === null ? found.length === 0 : found.length === 1 && found[0] === expected) return;
    const key = this.keyFor(task.id);
    const names = found.map((id) => this.keyFor(id)).join(", ") || "none";
    throw new BoardError({
      code: "CONFLICT",
      message: `${key} was saved, but its parent is not the requested one. Requested: ${expected === null ? "none" : this.keyFor(expected)}. Found: ${names}. Another change may have run at the same moment. Read ${key} before retrying.`,
      details: { cardKey: key },
    });
  }

  /** Walk the blocker's prerequisites; reaching the card means a cycle (AC-71). */
  private async assertNoCycle(cardId: number, blockerId: number): Promise<void> {
    const seen = new Set<number>([blockerId]);
    const queue = [blockerId];
    while (queue.length > 0) {
      const next = queue.shift();
      if (next === undefined) break;
      // Relations have no batch endpoint; the walk is bounded (DATA-01 exception).
      const task = (await (await this.client()).get<VTask>(`/tasks/${next}`)).data;
      for (const dep of relatedIds(task, "blocked")) {
        if (dep === cardId) {
          throw new BoardError({
            code: "CONFLICT",
            message: `Adding "${this.keyFor(blockerId)}" as a blocker of "${this.keyFor(cardId)}" would create a dependency cycle.`,
            details: { cardKey: this.keyFor(cardId), dependsOnKey: this.keyFor(blockerId) },
          });
        }
        if (!seen.has(dep)) {
          seen.add(dep);
          queue.push(dep);
        }
      }
      if (seen.size > MAX_RELATION_WALK) {
        throw new BoardError({
          code: "CONFLICT",
          message: `Cannot verify that "${this.keyFor(blockerId)}" adds no cycle: the dependency graph exceeds ${MAX_RELATION_WALK} tasks.`,
        });
      }
    }
  }

  private async moveToBucket(taskId: number, bucketId: number): Promise<void> {
    await (await this.client()).write(
      "POST",
      `/projects/${this.options.projectId}/views/${this.options.viewId}/buckets/${bucketId}/tasks`,
      { task_id: taskId },
    );
  }

  private async setDoneFlag(taskId: number, done: boolean): Promise<void> {
    const task = await this.getTask(taskId);
    if (task.done !== done) {
      await (await this.client()).write("POST", `/tasks/${taskId}`, { ...task, done });
    }
  }

  private async attachLabel(taskId: number, title: string): Promise<void> {
    const http = await this.client();
    const found = (await http.get<VLabel[] | null>(`/labels?s=${encodeURIComponent(title)}&per_page=${PAGE_SIZE}`)).data ?? [];
    const label = found.find((l) => l.title === title) ?? (await http.write<VLabel>("PUT", "/labels", { title }));
    await http.write("PUT", `/tasks/${taskId}/labels`, { label_id: label.id });
  }

  private async loadComments(taskId: number): Promise<VComment[]> {
    const http = await this.client();
    const all: VComment[] = [];
    for (let page = 1; page <= MAX_COMMENT_PAGES; page += 1) {
      const res = await http.get<VComment[] | null>(`/tasks/${taskId}/comments?page=${page}&per_page=${PAGE_SIZE}`);
      all.push(...(res.data ?? []));
      if (page >= (res.totalPages ?? 1)) break;
    }
    return all.sort((a, b) => a.id - b.id);
  }

  private toComment(cardKey: string, comment: VComment): CardComment {
    const { signature, text } = readSigned(comment.comment);
    const isCheckpoint = text.startsWith(CHECKPOINT_COMMENT_MARKER);
    return {
      id: String(comment.id),
      cardKey,
      author: comment.author?.username ?? "unknown",
      kind: isCheckpoint ? "checkpoint" : "comment",
      body: isCheckpoint ? "Checkpoint (structured handoff)" : text,
      signature,
      createdAt: comment.created,
    };
  }

  private buildHandoff(cardKey: string, comments: readonly VComment[]): CardHandoff {
    const history: CheckpointRecord[] = [];
    let invalidCount = 0;
    for (const comment of comments) {
      const { signature, text } = readSigned(comment.comment);
      if (!text.startsWith(CHECKPOINT_COMMENT_MARKER)) continue;
      const content = parseStoredCheckpoint(text.slice(CHECKPOINT_COMMENT_MARKER.length).trim());
      if (content === null) {
        invalidCount += 1;
        continue;
      }
      history.push({
        ...content,
        id: String(comment.id),
        cardKey,
        author: comment.author?.username ?? "unknown",
        signature,
        createdAt: comment.created,
      });
    }
    return {
      latest: history[history.length - 1] ?? null,
      history,
      invalidCount,
      note: CODE_AVAILABILITY_NOTE,
    };
  }

  private toLinks(cardKey: string, metadata: FallbackMetadata): CardLink[] {
    return metadata.links.map((l) => ({ ...l, cardKey }));
  }

  private async loadParentPlan(parentId: number, snapshot: Snapshot, stageMapping: StageMapping): Promise<ParentPlanView> {
    try {
      const parent = await this.getTask(parentId, "Parent");
      const parsed: ParsedDescription = parseDescription(parent.description);
      const placement = snapshot.byTask.get(parentId);
      return {
        status: "available",
        plan: {
          key: this.keyFor(parentId),
          title: parent.title,
          plan: parsed.prose,
          stage: placement !== undefined ? this.stageFor(placement, stageMapping) : null,
          references: parsed.status === "valid" ? this.toLinks(this.keyFor(parentId), parsed.metadata) : [],
          updatedAt: parent.updated,
        },
      };
    } catch (err: unknown) {
      return {
        status: "unavailable",
        parentKey: this.keyFor(parentId),
        warning: `Parent "${this.keyFor(parentId)}" could not be read: ${getErrorMessage(err)}`,
      };
    }
  }
}
