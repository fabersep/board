import * as crypto from "node:crypto";
import { assertNoReservedMarkers } from "../../domain/checkpoint.js";
import { blockedMoveText, openBlockerOnDoneText, type DependencyGate } from "../../domain/dependencies.js";
import { summarizeEpicProgress } from "../../domain/epics.js";
import { BoardError, getErrorMessage, isBoardError, unownedInProgressMessage } from "../../domain/errors.js";
import {
  MAX_CARDS_ABOVE_PARENT,
  ownParentError,
  parentCycleError,
  tooManyCardsAboveError,
  uncheckedParentError,
} from "../../domain/parents.js";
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
  type CardLink,
  type CardPage,
  type CardRecord,
  type CardType,
  type ChangeDependencyInput,
  type CheckpointRecord,
  type CreateCardInput,
  type DependencyChange,
  type EditCardInput,
  type EpicProgress,
  type ListCardsFilter,
  type MoveCardInput,
  type ParentPlanView,
  type ProjectSummary,
  type ProviderCapabilities,
  type ProviderHealthReport,
  type StarterProjectResult,
  type TransferCardInput,
} from "../../domain/types.js";
import {
  validateCardKey,
  validateCardType,
  validateCommentBody,
  validateIsoDateOrTimestamp,
  validateLabels,
  validateLimit,
  validateLinkKind,
  validateLinkUrl,
  validateOffset,
  validatePriority,
  validateStage,
  validateStageFilter,
  validateTitle,
} from "../../domain/validation.js";
import type { BoardProvider } from "../contract.js";
import { assertProseHasNoBlock } from "../fallback-block.js";
import { BACKUP_GUIDE_URL } from "../registry.js";
import { buildHandoff, checkpointText, toCardComment, type StoredComment } from "../stored-comments.js";
import { GitHubHttp } from "./http.js";
import {
  assertUserLabels,
  closeReasonFor,
  hasLabel,
  priorityLabel,
  priorityOfLabels,
  sameLabels,
  splitLabels,
  stageLabel,
  stageOfLabels,
  uniqueLabels,
  type LabelSet,
  type OpenStage,
} from "./labels.js";
import { isPrivate, missingLabels, readRepository, type GRepository } from "./repository.js";
import {
  EMPTY_ISSUE_METADATA,
  normalizeText,
  parseBody,
  readSignedText,
  renderBody,
  signedText,
  updateBody,
  type IssueMetadata,
} from "./text.js";

/**
 * Issues of one private GitHub repository as a board (feature 07).
 *
 * - Every operation first reads the repository once: a write needs the same, still private
 *   repository; a read of a repository that became public carries a warning (FR-02).
 * - Stage and priority are labels, completion is the closed state, and dependencies and
 *   parents are native relations. The rest lives in the visible faber-board block.
 * - Ownership is the account of the token. GitHub has no conditional write, so changes send
 *   only what differs and are compared with a fresh read afterwards.
 */

const MAX_ISSUE_PAGES = 100;
const MAX_RELATION_PAGES = 5;
const MAX_COMMENT_PAGES = 50;
const MAX_CYCLE_WALK = 200;
const PARALLEL_READS = 5;
/** GitHub updates the blocker count of an issue a moment after the relation itself. */
const COUNT_RECHECKS = 3;
const COUNT_RECHECK_MS = 500;

const CAPABILITIES: ProviderCapabilities = {
  dates: "fallback",
  labels: "native",
  links: "fallback",
  parents: "native",
  dependencies: "native",
  checkpoints: "fallback",
  assignment: "native",
  conflictCheck: "timestamp",
  assignmentGuarantee: "best-effort",
};

interface GUser {
  readonly login: string;
}

interface GIssue {
  readonly id: number;
  readonly number: number;
  readonly title: string;
  readonly body: string | null;
  readonly state: "open" | "closed";
  readonly state_reason: string | null;
  readonly labels: readonly (string | { readonly name: string })[];
  readonly assignees: readonly GUser[] | null;
  readonly repository_url: string;
  readonly parent_issue_url?: string | null;
  readonly issue_dependencies_summary?: { readonly total_blocked_by: number };
  readonly created_at: string;
  readonly updated_at: string;
  /** Present on pull requests, which GitHub numbers and lists together with issues. */
  readonly pull_request?: unknown;
}

interface GComment {
  readonly id: number;
  readonly body: string | null;
  readonly user: GUser | null;
  readonly created_at: string;
}

interface Blockers {
  readonly issues: readonly GIssue[];
  /** Blockers GitHub counts but the token cannot read. */
  readonly hidden: number;
}

interface StageInfo {
  readonly stage: CanonicalStage | null;
  readonly column: string;
  /** An open issue with an in_progress label is active work, even next to other stage labels. */
  readonly active: boolean;
  readonly warnings: readonly BoardWarning[];
}

export interface GitHubProviderOptions {
  /** Board profile behind this connection, named in suggested commands. */
  readonly profileName?: string;
  readonly loadToken: () => Promise<string>;
  /** `owner/name` and the ID that must still belong to it. */
  readonly repository: string;
  readonly repositoryId: number;
  readonly projectKey: string;
  /** Login of the account that owns the token. */
  readonly identity: string;
  readonly readOnly?: boolean;
  readonly timeoutMs?: number;
  readonly backoffMs?: number;
}

const labelNames = (issue: GIssue): string[] => issue.labels.map((label) => (typeof label === "string" ? label : label.name));
const logins = (issue: GIssue): string[] => (issue.assignees ?? []).map((user) => user.login);
const sameLogin = (a: string, b: string): boolean => a.toLowerCase() === b.toLowerCase();
const versionOf = (issue: GIssue): number => Date.parse(issue.updated_at) || 1;
/** A closed issue without a reason was closed before GitHub had reasons, which meant completed. */
const isCompleted = (issue: GIssue): boolean => issue.state === "closed" && issue.state_reason !== "not_planned" && issue.state_reason !== "duplicate";

function stageOf(issue: GIssue, labels: LabelSet = splitLabels(labelNames(issue))): StageInfo {
  if (issue.state === "closed") {
    return isCompleted(issue)
      ? { stage: "done", column: "closed as completed", active: false, warnings: [] }
      : { stage: "cancelled", column: `closed as ${issue.state_reason === "duplicate" ? "duplicate" : "not planned"}`, active: false, warnings: [] };
  }
  const { stages } = labels;
  const stage = stageOfLabels(stages);
  return {
    stage,
    column: stages.length === 0 ? "open without a stage label" : stages.join(", "),
    active: hasLabel(stages, stageLabel("in_progress")),
    warnings: stages.length > 1
      ? [{ code: "STAGE_CONFLICT", message: `The issue has several stage labels (${stages.join(", ")}), so it has no stage. Move the card to choose one.` }]
      : [],
  };
}

function withWarnings(record: CardRecord, warnings: readonly BoardWarning[]): CardRecord {
  return warnings.length === 0 ? record : { ...record, providerWarnings: [...(record.providerWarnings ?? []), ...warnings] };
}

function conflict(message: string, details?: Record<string, unknown>): BoardError {
  return new BoardError({ code: "CONFLICT", message, ...(details !== undefined ? { details } : {}) });
}

/** Run `work` for every entry with a few requests at a time, keeping the order. */
async function mapLimited<T, R>(entries: readonly T[], work: (entry: T) => Promise<R>): Promise<R[]> {
  const results: R[] = [];
  for (let start = 0; start < entries.length; start += PARALLEL_READS) {
    results.push(...await Promise.all(entries.slice(start, start + PARALLEL_READS).map(work)));
  }
  return results;
}

export class GitHubProvider implements BoardProvider {
  public readonly kind = "github" as const;
  public readonly displayName = "GitHub Issues";

  private readonly options: GitHubProviderOptions;
  private http: GitHubHttp | null = null;
  private self: string | null = null;

  public constructor(options: GitHubProviderOptions) {
    this.options = options;
  }

  public getCapabilities(): ProviderCapabilities {
    return CAPABILITIES;
  }

  public async getEffectiveAccess(): Promise<AccessMode> {
    if (this.options.readOnly === true) return "read";
    if (!sameLogin(await this.currentUser(), this.options.identity)) {
      throw new BoardError({ code: "ACCESS_DENIED", message: "The GitHub token does not belong to the configured account. Reconnect the profile before writing." });
    }
    return "write";
  }

  public async ensureStarterProject(): Promise<StarterProjectResult> {
    throw new BoardError({ code: "UNSUPPORTED_OPERATION", message: "Board connects to an existing GitHub repository and never creates one." });
  }

  public async getProject(projectKey: string): Promise<ProjectSummary | null> {
    if (projectKey !== this.options.projectKey) return null;
    const { repository } = await this.openForRead();
    return {
      key: projectKey,
      name: repository.full_name,
      description: repository.description ?? "",
      cardCount: (await this.loadIssues("state=all")).length,
      createdAt: repository.created_at,
    };
  }

  public async listProjects(): Promise<readonly ProjectSummary[]> {
    const project = await this.getProject(this.options.projectKey);
    return project === null ? [] : [project];
  }

  // ---------------------------------------------------------------- reads

  public async listCards(filter: ListCardsFilter): Promise<CardPage> {
    const limit = validateLimit(filter.limit);
    const offset = validateOffset(filter.offset);
    if (filter.projectKey !== this.options.projectKey) return { cards: [], total: 0 };
    const stage = filter.stage !== undefined ? validateStageFilter(filter.stage) : undefined;
    const parentKey = filter.parentKey !== undefined ? this.keyFor(this.parseKey(filter.parentKey)) : undefined;
    const since = filter.updatedSince !== undefined ? Date.parse(validateIsoDateOrTimestamp(filter.updatedSince, "updatedSince")) : undefined;
    const priority = filter.priority !== undefined ? validatePriority(filter.priority) : undefined;
    const label = filter.label?.trim() ?? "";

    const { warnings } = await this.openForRead();
    // GitHub narrows only what it can decide by itself; the rest is filtered here.
    const closedOnly = stage === "done" || stage === "cancelled";
    const openOnly = filter.active === true || (stage !== undefined && !closedOnly);
    const query = new URLSearchParams({ state: openOnly ? "open" : closedOnly ? "closed" : "all" });
    if (since !== undefined) query.set("since", new Date(since).toISOString());
    const issues = await this.loadIssues(query.toString());
    const matches = issues
      .map((issue) => ({ issue, card: this.toRecord(issue, null) }))
      .filter(({ issue, card }) => {
        if (stage !== undefined && card.stage !== (stage === "unmapped" ? null : stage)) return false;
        if (filter.active === true && (card.stage === null || !ACTIVE_STAGES.includes(card.stage))) return false;
        if (parentKey !== undefined && card.parentKey !== parentKey) return false;
        if (filter.assignee !== undefined && !logins(issue).some((login) => sameLogin(login, filter.assignee!.trim()))) return false;
        if (priority !== undefined && card.priority !== priority) return false;
        if (label !== "" && !card.labels.includes(label)) return false;
        return since === undefined || Date.parse(card.updatedAt) >= since;
      })
      .sort((a, b) => Date.parse(b.card.updatedAt) - Date.parse(a.card.updatedAt) || a.issue.number - b.issue.number);
    const cards = await mapLimited(matches.slice(offset, offset + limit), async ({ issue, card }) =>
      (issue.issue_dependencies_summary?.total_blocked_by ?? 0) === 0 ? card : this.toRecord(issue, await this.loadBlockers(issue, 0)));
    return { cards, total: matches.length, ...(warnings.length > 0 ? { warnings } : {}) };
  }

  public async showCard(cardKey: string): Promise<CardDetail | null> {
    const number = this.parseKey(cardKey);
    const { warnings: boardWarnings } = await this.openForRead();
    let issue: GIssue;
    try {
      issue = await this.getIssue(number);
    } catch (err: unknown) {
      if (isBoardError(err) && err.code === "NOT_FOUND") return null;
      throw err;
    }
    const parsed = parseBody(issue.body);
    const metadata = parsed.status === "valid" ? parsed.metadata : EMPTY_ISSUE_METADATA;
    const [blockers, rawComments, parentPlan, progress] = await Promise.all([
      this.loadBlockers(issue),
      this.issuePages<GComment>(number, "comments", MAX_COMMENT_PAGES),
      this.loadParentPlan(issue),
      this.loadProgress(number, metadata.type),
    ]);
    const base = withWarnings(this.toRecord(issue, blockers), [...boardWarnings, ...progress.warnings]);
    const comments = rawComments.sort((a, b) => a.id - b.id).map((comment) => this.toStored(comment));
    return {
      ...base,
      comments: comments.map((comment) => toCardComment(base.key, comment)),
      links: this.toLinks(base.key, metadata),
      handoff: buildHandoff(base.key, comments),
      parentPlan,
      epicProgress: progress.progress,
    };
  }

  // ---------------------------------------------------------------- writes

  public async addCard(input: CreateCardInput): Promise<CardRecord> {
    this.assertWritable("addCard");
    if (input.projectKey !== this.options.projectKey) {
      throw new BoardError({ code: "NOT_FOUND", message: `Project "${input.projectKey}" is not the connected project "${this.options.projectKey}".` });
    }
    const title = validateTitle(input.title);
    const stage = input.stage !== undefined ? validateStage(input.stage) : "backlog";
    const type: CardType = input.type !== undefined ? validateCardType(input.type) : "task";
    const priority = input.priority !== undefined ? validatePriority(input.priority) : 3;
    const labels = input.labels !== undefined ? uniqueLabels(validateLabels(input.labels)) : [];
    assertUserLabels(labels);
    const prose = normalizeText(input.description ?? "");
    assertProseHasNoBlock(prose);
    const metadata: IssueMetadata = {
      type,
      model: input.modelHint?.trim() || null,
      effort: input.effortHint?.trim() || null,
      links: [],
      createdBy: input.signature ?? null,
      startDate: input.startDate != null ? validateIsoDateOrTimestamp(input.startDate, "startDate") : null,
      dueDate: input.dueDate != null ? validateIsoDateOrTimestamp(input.dueDate, "dueDate") : null,
    };
    const parentNumber = input.parentKey != null ? this.parseKey(validateCardKey(input.parentKey)) : null;

    await this.openForWrite();
    if (parentNumber !== null) await this.assertValidParent(parentNumber, null);

    const reason = closeReasonFor(stage);
    const wanted = [...labels, priorityLabel(priority), ...(reason === null ? [stageLabel(stage as OpenStage)] : [])];
    const http = await this.client();
    const created = await http.write<GIssue>("POST", `/repos/${this.options.repository}/issues`, {
      title, body: renderBody(prose, metadata), labels: wanted,
    });
    const key = this.keyFor(created.number);
    // A failure from here on must name the card, or a retry would create it twice.
    let step = "its labels";
    try {
      if (reason !== null) {
        step = `its stage ${stage}`;
        await http.write("PATCH", this.issuePath(created.number), { state: "closed", state_reason: reason });
      }
      if (parentNumber !== null) {
        step = `its parent ${this.keyFor(parentNumber)}`;
        await http.write("POST", `${this.issuePath(parentNumber)}/sub_issues`, { sub_issue_id: created.id });
      }
      step = "the check of the result";
      const issue = await this.getIssue(created.number);
      if (stageOf(issue).stage !== stage || !sameLabels(labelNames(issue), wanted)) {
        throw conflict("GitHub did not keep every label or the stage.");
      }
      return this.toRecord(issue, null);
    } catch (err: unknown) {
      throw new BoardError({
        code: isBoardError(err) ? err.code : "PROVIDER_ERROR",
        message: `Created ${key}, but ${step} is missing or unconfirmed: ${getErrorMessage(err)} Read ${key} before retrying, and do not create it again.`,
        details: { cardKey: key },
        cause: err,
      });
    }
  }

  public async editCard(input: EditCardInput): Promise<CardRecord> {
    this.assertWritable("editCard");
    const number = this.parseKey(validateCardKey(input.cardKey));
    const title = input.title !== undefined ? validateTitle(input.title) : undefined;
    const priority = input.priority !== undefined ? validatePriority(input.priority) : undefined;
    if (input.description !== undefined) assertProseHasNoBlock(input.description);
    const setLabels = input.labels !== undefined ? uniqueLabels(validateLabels(input.labels)) : undefined;
    const addLabels = input.addLabels !== undefined ? uniqueLabels(validateLabels(input.addLabels)) : [];
    const removeLabels = input.removeLabels !== undefined ? validateLabels(input.removeLabels) : [];
    assertUserLabels([...(setLabels ?? []), ...addLabels, ...removeLabels]);
    const fields: Partial<IssueMetadata> = {
      ...(input.modelHint !== undefined ? { model: input.modelHint?.trim() || null } : {}),
      ...(input.effortHint !== undefined ? { effort: input.effortHint?.trim() || null } : {}),
      ...(input.startDate !== undefined ? { startDate: input.startDate === null ? null : validateIsoDateOrTimestamp(input.startDate, "startDate") } : {}),
      ...(input.dueDate !== undefined ? { dueDate: input.dueDate === null ? null : validateIsoDateOrTimestamp(input.dueDate, "dueDate") } : {}),
    };
    const parentNumber = input.parentKey == null ? input.parentKey : this.parseKey(validateCardKey(input.parentKey));

    await this.openForWrite();
    // This check may read many cards, so the card itself is read after it and not edited from old data.
    if (parentNumber != null) await this.assertValidParent(parentNumber, number);
    const issue = await this.getIssue(number);
    this.assertVersion(issue, input.expectedVersion);
    this.assertOwner(issue, input.actorIdentity);

    const names = labelNames(issue);
    const current = splitLabels(names);
    const own = setLabels ?? [...current.own.filter((name) => !hasLabel(removeLabels, name)), ...addLabels.filter((name) => !hasLabel(current.own, name))];
    const labels = [...own, ...current.stages, ...(priority !== undefined ? [priorityLabel(priority)] : current.priorities)];
    const body = input.description === undefined && Object.keys(fields).length === 0
      ? undefined
      : updateBody(issue.body, {
          ...(input.description !== undefined ? { prose: input.description } : {}),
          ...(Object.keys(fields).length > 0 ? { metadata: (previous) => ({ ...previous, ...fields }) } : {}),
        });
    const oldParent = this.parentOf(issue);
    if (parentNumber === null && oldParent !== null && oldParent.number === null) {
      throw conflict(`The parent of ${this.keyFor(number)} is ${oldParent.name}, in another repository. Remove it on GitHub.`);
    }

    const changes = {
      ...(title !== undefined && title !== issue.title ? { title } : {}),
      ...(body !== undefined && body !== normalizeText(issue.body) ? { body } : {}),
      ...(sameLabels(labels, names) ? {} : { labels }),
    };
    const http = await this.client();
    const changed = Object.keys(changes).length > 0;
    if (changed) await http.write("PATCH", this.issuePath(number), changes);
    try {
      if (parentNumber != null && oldParent?.number !== parentNumber) {
        await http.write("POST", `${this.issuePath(parentNumber)}/sub_issues`, { sub_issue_id: issue.id, replace_parent: true });
      } else if (parentNumber === null && oldParent?.number != null) {
        await http.write("DELETE", `${this.issuePath(oldParent.number)}/sub_issue`, { sub_issue_id: issue.id });
      }
    } catch (err: unknown) {
      if (!changed) throw err;
      throw new BoardError({
        code: isBoardError(err) ? err.code : "PROVIDER_ERROR",
        message: `The other changes to ${this.keyFor(number)} were saved, but its parent was not: ${getErrorMessage(err)} Read the card before retrying.`,
        details: { cardKey: this.keyFor(number) },
        cause: err,
      });
    }

    const after = await this.readBack(number, () => this.getIssue(number));
    const differs = [
      ...("title" in changes && after.title !== title ? ["title"] : []),
      ...("body" in changes && normalizeText(after.body) !== body ? ["description or fields"] : []),
      ...("labels" in changes && !sameLabels(labelNames(after), labels) ? ["labels or priority"] : []),
      ...(parentNumber !== undefined && (this.parentOf(after)?.number ?? null) !== parentNumber ? ["parent"] : []),
    ];
    if (differs.length > 0) throw this.unsettled(number, `its ${differs.join(", ")} differ from the request`);
    return this.toRecord(after, await this.readBack(number, () => this.loadBlockers(after)));
  }

  public async moveCard(input: MoveCardInput): Promise<CardRecord> {
    this.assertWritable("moveCard");
    const number = this.parseKey(validateCardKey(input.cardKey));
    const toStage = validateStage(input.toStage);
    await this.openForWrite();
    const issue = await this.getIssue(number);
    this.assertVersion(issue, input.expectedVersion);
    const me = await this.currentUser();
    const names = labelNames(issue);
    const labels = splitLabels(names);
    const { active } = stageOf(issue, labels);
    const assigned = logins(issue);
    // Work without an owner is taken over by starting it again; everything else needs its owner.
    if (toStage !== "in_progress" || assigned.length !== 0) this.assertOwner(issue, input.actorIdentity);
    if (toStage === "in_progress") {
      const others = assigned.filter((login) => !sameLogin(login, me));
      if (others.length > 0) {
        throw conflict(
          `Cannot start ${this.keyFor(number)}: it is assigned to ${others.join(", ")} on GitHub. The assignment was left unchanged.`,
          { cardKey: this.keyFor(number), currentOwner: others.join(", ") },
        );
      }
    }
    if (toStage === "in_progress" || toStage === "done") {
      const blocked = this.dependencyProblem(issue, await this.loadBlockers(issue), toStage);
      if (blocked !== null) throw blocked;
    }

    const reason = closeReasonFor(toStage);
    const nextLabels = [...labels.own, ...labels.priorities, ...(reason === null ? [stageLabel(toStage as OpenStage)] : [])];
    const nextAssignees = toStage === "in_progress" ? [me] : active ? assigned.filter((login) => !sameLogin(login, me)) : assigned;
    const changes = {
      ...(sameLabels(nextLabels, names) ? {} : { labels: nextLabels }),
      ...(reason === null
        ? issue.state === "open" ? {} : { state: "open" }
        : stageOf(issue).stage === toStage ? {} : { state: "closed", state_reason: reason }),
      ...(nextAssignees.length === assigned.length ? {} : { assignees: nextAssignees }),
    };
    if (Object.keys(changes).length > 0) await (await this.client()).write("PATCH", this.issuePath(number), changes);

    const after = await this.readBack(number, () => this.getIssue(number));
    const settled = stageOf(after);
    if (settled.stage !== toStage) throw this.unsettled(number, `it is now "${settled.column}" instead of ${toStage}`);
    const blockers = await this.readBack(number, () => this.loadBlockers(after));
    const warnings: BoardWarning[] = [];
    const owners = logins(after);
    if (toStage === "in_progress" && (owners.length !== 1 || !sameLogin(owners[0]!, me))) {
      warnings.push({
        code: "ASSIGNMENT_CONFLICT",
        message: `The current account is not the sole verified assignee (${owners.join(", ") || "unassigned"}). Resolve the assignment on GitHub before continuing.`,
      });
    }
    if (toStage === "done") warnings.push(...this.openDependencyWarnings(after, blockers));
    return withWarnings(this.toRecord(after, blockers), warnings);
  }

  public async addComment(input: AddCommentInput): Promise<CardComment> {
    this.assertWritable("addComment");
    const number = this.parseKey(validateCardKey(input.cardKey));
    const body = validateCommentBody(input.body);
    if ((input.kind ?? "comment") !== "comment") {
      throw new BoardError({ code: "INVALID_ARGUMENT", message: "Checkpoints must be recorded with the explicit checkpoint option, not as ordinary comments." });
    }
    assertNoReservedMarkers(body, "comment");
    return toCardComment(this.keyFor(number), await this.postComment(number, input.actorIdentity, signedText(input.signature, body)));
  }

  public async addCheckpoint(input: AddCheckpointInput): Promise<CheckpointRecord> {
    this.assertWritable("addCheckpoint");
    const number = this.parseKey(validateCardKey(input.cardKey));
    const { text: _text, ...stored } = await this.postComment(
      number, input.actorIdentity, signedText(input.signature, checkpointText(input.content)),
    );
    return { ...input.content, ...stored, cardKey: this.keyFor(number) };
  }

  public async changeDependency(input: ChangeDependencyInput): Promise<DependencyChange> {
    this.assertWritable("changeDependency");
    const number = this.parseKey(validateCardKey(input.cardKey));
    const blockerNumber = this.parseKey(validateCardKey(input.dependsOnKey));
    if (number === blockerNumber) {
      throw new BoardError({ code: "INVALID_ARGUMENT", message: `Card "${input.cardKey}" cannot depend on itself.` });
    }
    await this.openForWrite();
    const issue = await this.getIssue(number);
    this.assertOwner(issue, input.actorIdentity);
    const path = `${this.issuePath(number)}/dependencies/blocked_by`;
    const before = await this.loadBlockers(issue);
    const existing = before.issues.find((entry) => this.localNumber(entry) === blockerNumber);
    const http = await this.client();

    if (input.action === "remove") {
      if (existing === undefined) return { card: this.toRecord(issue, before), changed: false };
      await http.write("DELETE", `${path}/${existing.id}`);
    } else {
      const blocker = await this.getIssue(blockerNumber, "Blocker card");
      if (existing !== undefined) return { card: this.toRecord(issue, before), changed: false };
      await this.assertNoCycle(number, blockerNumber);
      if (stageOf(issue).stage === "done" && !isCompleted(blocker)) {
        throw conflict(openBlockerOnDoneText(this.keyFor(number), this.keyFor(blockerNumber)), {
          cardKey: this.keyFor(number), unresolvedDependencies: [this.keyFor(blockerNumber)],
        });
      }
      await http.write("POST", path, { issue_id: blocker.id });
    }
    const after = await this.readBack(number, () => this.getIssue(number));
    const blockers = await this.readBack(number, () => this.loadBlockers(after));
    if (blockers.issues.some((entry) => this.localNumber(entry) === blockerNumber) !== (input.action === "add")) {
      throw this.unsettled(number, `its dependency on ${this.keyFor(blockerNumber)} was not ${input.action === "add" ? "added" : "removed"}`);
    }
    const warnings = stageOf(after).stage === "done" ? this.openDependencyWarnings(after, blockers) : [];
    return { card: withWarnings(this.toRecord(after, blockers), warnings), changed: true };
  }

  public async addLink(input: AddLinkInput): Promise<CardLink> {
    this.assertWritable("addLink");
    const number = this.parseKey(validateCardKey(input.cardKey));
    const link = {
      id: crypto.randomUUID(),
      kind: validateLinkKind(input.kind),
      url: validateLinkUrl(input.url),
      label: (input.label ?? "").trim(),
      createdAt: new Date().toISOString(),
    };
    await this.openForWrite();
    const issue = await this.getIssue(number);
    this.assertOwner(issue, input.actorIdentity);
    const body = updateBody(issue.body, { metadata: (previous) => ({ ...previous, links: [...previous.links, link] }) });
    await (await this.client()).write("PATCH", this.issuePath(number), { body });
    if (normalizeText((await this.getIssue(number)).body) !== body) throw this.unsettled(number, "its description differs from the request");
    return { ...link, cardKey: this.keyFor(number) };
  }

  public async transferCard(input: TransferCardInput): Promise<CardRecord> {
    this.assertWritable("transferCard");
    const number = this.parseKey(validateCardKey(input.cardKey));
    await this.openForWrite();
    const issue = await this.getIssue(number);
    this.assertVersion(issue, input.expectedVersion);
    if (stageOf(issue).stage !== "in_progress") throw conflict(`Cannot transfer ${this.keyFor(number)}: it is not in progress.`);
    const assigned = logins(issue);
    // Several assignees are not a change since the read; the owner check says how to correct them.
    if (assigned.length > 1) this.assertOwner(issue, input.expectedCurrentOwner);
    if (assigned.length !== 1 || assigned[0] !== input.expectedCurrentOwner) {
      throw conflict(`Assignment of ${this.keyFor(number)} changed before transfer (expected "${input.expectedCurrentOwner}", found "${assigned.join(", ") || "unassigned"}").`);
    }
    const http = await this.client();
    try {
      await http.get(`/repos/${this.options.repository}/assignees/${encodeURIComponent(input.targetOwner)}`);
    } catch (err: unknown) {
      if (!isBoardError(err) || err.code !== "NOT_FOUND") throw err;
      throw new BoardError({ code: "NOT_FOUND", message: `GitHub does not accept "${input.targetOwner}" as an assignee in ${this.options.repository}. The owner is unchanged.`, cause: err });
    }
    await http.write("PATCH", this.issuePath(number), { assignees: [input.targetOwner] });
    const after = await this.readBack(number, () => this.getIssue(number));
    const owners = logins(after);
    if (owners.length !== 1 || !sameLogin(owners[0]!, input.targetOwner)) {
      throw this.unsettled(number, `it is assigned to ${owners.join(", ") || "nobody"} instead of ${input.targetOwner}`);
    }
    return this.toRecord(after, await this.readBack(number, () => this.loadBlockers(after)));
  }

  public async checkHealth(): Promise<ProviderHealthReport> {
    const failed = (err: unknown, credentialValid: boolean): ProviderHealthReport => ({
      reachable: false, credentialValid, effectiveAccess: "read", message: `GitHub check failed: ${getErrorMessage(err)}`,
    });
    let me: string;
    try {
      me = await this.currentUser();
    } catch (err: unknown) {
      return failed(err, !(isBoardError(err) && err.code === "ACCESS_DENIED"));
    }
    const credentialValid = sameLogin(me, this.options.identity);
    try {
      const { repository, warnings } = await this.openForRead();
      const http = await this.client();
      const [issues, missing] = await Promise.all([this.loadIssues("state=open"), missingLabels(http, this.options.repository)]);
      const columns = new Map<string, number>();
      for (const issue of issues) {
        const { stage, column } = stageOf(issue);
        if (stage === null) columns.set(column, (columns.get(column) ?? 0) + 1);
      }
      return {
        reachable: warnings.length === 0,
        credentialValid,
        effectiveAccess: this.options.readOnly === true ? "read" : "write",
        message: warnings[0]?.message ?? `GitHub is reachable as "${me}"; repository ${repository.full_name} is private.`,
        unmappedColumns: [...columns].map(([name, cardCount]) => ({ name, cardCount })),
        missingLabels: missing,
        storageNote: `GitHub stores the cards. A clone of the repository does not contain them; export the issues as described in ${BACKUP_GUIDE_URL}#github-issues.`,
      };
    } catch (err: unknown) {
      return failed(err, credentialValid);
    }
  }

  public async close(): Promise<void> {
    this.http = null;
  }

  // ---------------------------------------------------------------- repository

  private async client(): Promise<GitHubHttp> {
    this.http ??= new GitHubHttp({
      token: await this.options.loadToken(),
      ...(this.options.timeoutMs !== undefined ? { timeoutMs: this.options.timeoutMs } : {}),
      ...(this.options.backoffMs !== undefined ? { backoffMs: this.options.backoffMs } : {}),
    });
    return this.http;
  }

  private async currentUser(): Promise<string> {
    this.self ??= (await (await this.client()).get<GUser>("/user")).login;
    return this.self;
  }

  private async sameRepository(): Promise<GRepository> {
    const repository = await readRepository(await this.client(), this.options.repository);
    if (repository.id !== this.options.repositoryId) {
      throw conflict(`${this.options.repository} is now a different repository than the connected one. Run faber-board init and update the connection.`);
    }
    return repository;
  }

  private async openForRead(): Promise<{ readonly repository: GRepository; readonly warnings: readonly BoardWarning[] }> {
    const repository = await this.sameRepository();
    return {
      repository,
      warnings: isPrivate(repository) ? [] : [{
        code: "REPOSITORY_NOT_PRIVATE",
        message: `The repository ${this.options.repository} is no longer private, so others can read these cards. Board writes nothing until it is private again.`,
      }],
    };
  }

  /** Called once by every write, right before its first request about the card (FR-02). */
  private async openForWrite(): Promise<void> {
    if (!isPrivate(await this.sameRepository())) {
      throw new BoardError({
        code: "ACCESS_DENIED",
        message: `The repository ${this.options.repository} is not private. Board wrote nothing. Make it private again on GitHub, or connect another repository.`,
      });
    }
  }

  private assertWritable(operation: string): void {
    if (this.options.readOnly === true) {
      throw new BoardError({ code: "PROVIDER_READ_ONLY", message: `Cannot run "${operation}" on a read-only GitHub connection.` });
    }
  }

  // ---------------------------------------------------------------- issues

  private keyFor(number: number): string {
    return `${this.options.projectKey}-${number}`;
  }

  /** Keys resolve only within the configured board; never search elsewhere (feature 01, FR-01). */
  private parseKey(cardKey: string): number {
    const prefix = `${this.options.projectKey}-`;
    const key = cardKey.trim();
    const rest = key.startsWith(prefix) ? key.slice(prefix.length) : "";
    if (!/^[1-9]\d{0,9}$/.test(rest)) {
      throw new BoardError({ code: "NOT_FOUND", message: `Card "${cardKey}" does not belong to the active GitHub board (keys look like ${prefix}<issue number>).` });
    }
    return Number(rest);
  }

  private issuePath(number: number): string {
    return `/repos/${this.options.repository}/issues/${number}`;
  }

  private async getIssue(number: number, label = "Card"): Promise<GIssue> {
    const missing = (cause?: unknown): BoardError => new BoardError({
      code: "NOT_FOUND",
      message: `${label} "${this.keyFor(number)}" is not in the connected repository.`,
      ...(cause !== undefined ? { cause } : {}),
    });
    let issue: GIssue;
    try {
      issue = await (await this.client()).get<GIssue>(this.issuePath(number));
    } catch (err: unknown) {
      // The repository was already confirmed, so a redirect here means this issue moved away.
      const moved = isBoardError(err) && err.code === "CONFLICT";
      if (moved || (isBoardError(err) && err.code === "NOT_FOUND")) throw missing(err);
      throw err;
    }
    if (issue.pull_request !== undefined) throw missing();
    return issue;
  }

  /** Every issue the query matches, oldest first so that new ones cannot shift the pages. */
  private async loadIssues(query: string): Promise<readonly GIssue[]> {
    const http = await this.client();
    const entries = await http.all<GIssue>(`/repos/${this.options.repository}/issues?${query}&per_page=100&sort=created&direction=asc`, MAX_ISSUE_PAGES);
    return entries.filter((issue) => issue.pull_request === undefined);
  }

  private async issuePages<T>(number: number, list: string, maxPages: number): Promise<T[]> {
    return (await this.client()).all<T>(`${this.issuePath(number)}/${list}?per_page=100`, maxPages);
  }

  private async postComment(number: number, actorIdentity: string, body: string): Promise<StoredComment> {
    await this.openForWrite();
    this.assertOwner(await this.getIssue(number), actorIdentity);
    return this.toStored(await (await this.client()).write<GComment>("POST", `${this.issuePath(number)}/comments`, { body }));
  }

  private assertVersion(issue: GIssue, expected: number | undefined): void {
    const current = versionOf(issue);
    if (expected !== undefined && current !== expected) {
      const cardKey = this.keyFor(issue.number);
      throw conflict(`Version conflict on ${cardKey}: expected ${expected}, current ${current}. Re-read the card first.`, {
        cardKey, expectedVersion: expected, currentVersion: current,
      });
    }
  }

  /** Active work has a verified owner only when exactly one account is assigned (FR-06). */
  private assertOwner(issue: GIssue, actorIdentity: string): void {
    const assigned = logins(issue);
    if (!stageOf(issue).active || (assigned.length === 1 && sameLogin(assigned[0]!, actorIdentity))) return;
    const cardKey = this.keyFor(issue.number);
    throw conflict(
      assigned.length === 0
        ? unownedInProgressMessage(cardKey, this.options.profileName)
        : `${cardKey} requires one verified current owner. Assigned: ${assigned.join(", ")}. Correct the assignees on GitHub before continuing.`,
      { cardKey, currentOwner: assigned.join(", "), actorIdentity },
    );
  }

  /** Read after a confirmed write; a failure here must not look like a refused change (FR-07). */
  private async readBack<T>(number: number, read: () => Promise<T>): Promise<T> {
    try {
      return await read();
    } catch (err: unknown) {
      const cardKey = this.keyFor(number);
      throw new BoardError({
        code: "WRITE_UNCERTAIN",
        message: `The change to ${cardKey} was saved, but reading it back failed: ${getErrorMessage(err)} Read ${cardKey} before retrying.`,
        details: { cardKey },
        cause: err,
      });
    }
  }

  private unsettled(number: number, what: string): BoardError {
    const cardKey = this.keyFor(number);
    return conflict(`${cardKey} was changed, but a check afterwards found that ${what}. Someone may have changed it at the same time. Read the card before retrying.`, { cardKey });
  }

  // ---------------------------------------------------------------- relations

  /** The issue number on this board, or null for a pull request or an issue of another repository. */
  private localNumber(issue: GIssue): number | null {
    return issue.pull_request === undefined && this.isLocal(issue.repository_url) ? issue.number : null;
  }

  private isLocal(repositoryUrl: string): boolean {
    return repositoryUrl.toLowerCase().endsWith(`/repos/${this.options.repository.toLowerCase()}`);
  }

  private nameOf(issue: GIssue): string {
    const local = this.localNumber(issue);
    return local !== null ? this.keyFor(local) : `${issue.repository_url.split("/repos/")[1] ?? "another repository"}#${issue.number}`;
  }

  private async loadBlockers(issue: GIssue, rechecks = COUNT_RECHECKS): Promise<Blockers> {
    let current = issue;
    for (let attempt = 0; ; attempt += 1) {
      const issues = await this.issuePages<GIssue>(issue.number, "dependencies/blocked_by", MAX_RELATION_PAGES);
      const hidden = Math.max(0, (current.issue_dependencies_summary?.total_blocked_by ?? 0) - issues.length);
      if (hidden === 0 || attempt >= rechecks) return { issues, hidden };
      // Right after a removal the count is still the old one, which is not a hidden blocker.
      await new Promise((resolve) => setTimeout(resolve, COUNT_RECHECK_MS));
      current = await this.getIssue(issue.number);
    }
  }

  private dependencyProblem(issue: GIssue, blockers: Blockers, gate: DependencyGate): BoardError | null {
    const open = blockers.issues.filter((entry) => !isCompleted(entry)).map((entry) => this.nameOf(entry));
    if (open.length === 0 && blockers.hidden === 0) return null;
    const cardKey = this.keyFor(issue.number);
    const parts = [
      ...(open.length > 0 ? [`unresolved dependencies (${open.join(", ")})`] : []),
      ...(blockers.hidden > 0 ? [`${blockers.hidden} blocker(s) that this token cannot read; resolve or remove them on GitHub`] : []),
    ];
    const { start, hint } = blockedMoveText(cardKey, gate, open);
    return conflict(`${start}: ${parts.join("; ")}. Only "done" satisfies a blocker.${open.length > 0 ? hint : ""}`, {
      cardKey, unresolvedDependencies: open, unreadableBlockers: blockers.hidden,
    });
  }

  /** A dependency can appear between the check and the write (feature 06, PIN-63). */
  private openDependencyWarnings(issue: GIssue, blockers: Blockers): BoardWarning[] {
    const open = blockers.issues.filter((entry) => !isCompleted(entry)).map((entry) => this.nameOf(entry));
    if (open.length === 0) return [];
    const key = this.keyFor(issue.number);
    return [{
      code: "DEPENDENCY_CONFLICT",
      message: `${key} is done, but a check after the write found dependencies that are not (${open.join(", ")}). Finish them, remove a dependency that no longer applies, or move ${key} back.`,
    }];
  }

  /** Walk the blocker's own blockers; reaching the card means a cycle (feature 01, AC-71). */
  private async assertNoCycle(cardNumber: number, blockerNumber: number): Promise<void> {
    const seen = new Set([blockerNumber]);
    let level = [blockerNumber];
    while (level.length > 0) {
      const found = await mapLimited(level, (number) => this.issuePages<GIssue>(number, "dependencies/blocked_by", MAX_RELATION_PAGES));
      const next = found.flat().map((entry) => this.localNumber(entry)).filter((entry): entry is number => entry !== null);
      if (next.includes(cardNumber)) {
        throw conflict(`Adding "${this.keyFor(blockerNumber)}" as a blocker of "${this.keyFor(cardNumber)}" would create a dependency cycle.`, {
          cardKey: this.keyFor(cardNumber), dependsOnKey: this.keyFor(blockerNumber),
        });
      }
      level = [...new Set(next)].filter((number) => !seen.has(number));
      for (const number of level) seen.add(number);
      if (seen.size > MAX_CYCLE_WALK) {
        throw conflict(`Cannot verify that "${this.keyFor(blockerNumber)}" adds no cycle: the dependency graph exceeds ${MAX_CYCLE_WALK} cards.`);
      }
    }
  }

  /** The parent named by an issue; `number` is null when it is in another repository. */
  private parentOf(issue: GIssue): { readonly number: number | null; readonly name: string } | null {
    const match = /\/repos\/([^/]+\/[^/]+)\/issues\/(\d+)$/.exec(issue.parent_issue_url ?? "");
    if (match === null) return null;
    const local = match[1]!.toLowerCase() === this.options.repository.toLowerCase();
    return { number: local ? Number(match[2]) : null, name: `${match[1]}#${match[2]}` };
  }

  private async loadParentPlan(issue: GIssue): Promise<ParentPlanView | null> {
    const number = this.parentOf(issue)?.number;
    if (number == null) return null;
    const key = this.keyFor(number);
    try {
      const parent = await this.getIssue(number, "Parent");
      const parsed = parseBody(parent.body);
      return {
        status: "available",
        plan: {
          key,
          title: parent.title,
          plan: parsed.prose,
          stage: stageOf(parent).stage,
          references: parsed.status === "valid" ? this.toLinks(key, parsed.metadata) : [],
          updatedAt: parent.updated_at,
        },
      };
    } catch (err: unknown) {
      return { status: "unavailable", parentKey: key, warning: `Parent "${key}" could not be read: ${getErrorMessage(err)}` };
    }
  }

  /** Progress of the direct children; an epic also shows it while it has none (feature 01, FR-09). */
  private async loadProgress(number: number, type: CardType): Promise<{ readonly progress: EpicProgress | null; readonly warnings: readonly BoardWarning[] }> {
    const issues = await this.issuePages<GIssue>(number, "sub_issues", MAX_RELATION_PAGES);
    const children = issues.filter((child) => this.localNumber(child) !== null);
    const foreign = issues.filter((child) => this.localNumber(child) === null).map((child) => this.nameOf(child));
    return {
      progress: children.length === 0 && type !== "epic" ? null : summarizeEpicProgress(
        children.map((child) => ({ key: this.keyFor(child.number), title: child.title, stage: stageOf(child).stage })),
        true,
      ),
      warnings: foreign.length === 0 ? [] : [{ code: "EXTERNAL_CHILD", message: `Not counted, because they are in another repository: ${foreign.join(", ")}.` }],
    };
  }

  /** Any card of the board can be a parent, as long as no cycle results (feature 01, FR-09). */
  private async assertValidParent(parentNumber: number, childNumber: number | null): Promise<void> {
    const parentKey = this.keyFor(parentNumber);
    if (childNumber === parentNumber) throw ownParentError(parentKey);
    let above = this.parentOf(await this.getIssue(parentNumber, "Parent"));
    if (childNumber === null) return; // A new card has no children, so it cannot close a cycle.

    // An issue has at most one parent on GitHub, so this is a single line upwards.
    const seen = new Set<number>();
    while (above !== null) {
      const { number, name } = above;
      if (number === null) throw uncheckedParentError(parentKey, `${name} above it is in another repository.`);
      if (number === childNumber) throw parentCycleError(this.keyFor(childNumber), parentKey);
      if (number === parentNumber || seen.has(number)) return;
      seen.add(number);
      if (seen.size > MAX_CARDS_ABOVE_PARENT) throw tooManyCardsAboveError(parentKey);
      try {
        above = this.parentOf(await this.getIssue(number));
      } catch (err: unknown) {
        throw uncheckedParentError(parentKey, `"${this.keyFor(number)}" could not be read (${getErrorMessage(err)})`, err);
      }
    }
  }

  // ---------------------------------------------------------------- records

  /** Pass null for `blockers` when GitHub reports none or they were not read. */
  private toRecord(issue: GIssue, blockers: Blockers | null): CardRecord {
    const parsed = parseBody(issue.body);
    const metadata = parsed.status === "valid" ? parsed.metadata : EMPTY_ISSUE_METADATA;
    const labels = splitLabels(labelNames(issue));
    const { stage, column, warnings: stageWarnings } = stageOf(issue, labels);
    const parent = this.parentOf(issue);
    const foreign = (blockers?.issues ?? []).filter((entry) => this.localNumber(entry) === null);
    const openForeign = foreign.filter((entry) => !isCompleted(entry)).map((entry) => this.nameOf(entry));
    const hidden = blockers?.hidden ?? 0;
    const warnings: BoardWarning[] = [
      ...(parsed.status === "damaged"
        ? [{ code: "FALLBACK_METADATA_IGNORED", message: "The faber-board metadata block is damaged; its type, dates, model, effort and link fields were ignored." }]
        : []),
      ...stageWarnings,
      ...(labels.priorities.length > 1
        ? [{ code: "PRIORITY_CONFLICT", message: `The issue has several priority labels (${labels.priorities.join(", ")}), so its priority is unset. Set a priority to choose one.` }]
        : []),
      ...(parent !== null && parent.number === null
        ? [{ code: "EXTERNAL_PARENT", message: `The parent ${parent.name} is in another repository and is not a card of this board.` }]
        : []),
      ...(openForeign.length > 0
        ? [{ code: "EXTERNAL_BLOCKER", message: `Blocked by ${openForeign.join(", ")}, which is not a card of this board.` }]
        : []),
      ...(hidden > 0
        ? [{ code: "BLOCKER_UNREADABLE", message: `GitHub reports ${hidden} blocker(s) that this token cannot read. The card cannot start or finish until they are resolved or removed on GitHub.` }]
        : []),
    ];
    const assigned = logins(issue);
    return {
      key: this.keyFor(issue.number),
      projectKey: this.options.projectKey,
      title: issue.title,
      description: parsed.prose,
      stage,
      nativeColumn: column,
      unmappedStage: stage === null,
      type: metadata.type,
      assignee: assigned.length > 0 ? assigned.join(", ") : null,
      priority: priorityOfLabels(labels.priorities),
      labels: labels.own,
      dependencies: (blockers?.issues ?? []).map((entry) => this.localNumber(entry))
        .filter((entry): entry is number => entry !== null).map((entry) => this.keyFor(entry)).sort(),
      startDate: metadata.startDate,
      dueDate: metadata.dueDate,
      parentKey: parent?.number != null ? this.keyFor(parent.number) : null,
      modelHint: metadata.model,
      effortHint: metadata.effort,
      creatorSignature: metadata.createdBy,
      version: versionOf(issue),
      createdAt: issue.created_at,
      updatedAt: issue.updated_at,
      ...(warnings.length > 0 ? { providerWarnings: warnings } : {}),
    };
  }

  private toStored(comment: GComment): StoredComment {
    return { id: String(comment.id), author: comment.user?.login ?? "unknown", createdAt: comment.created_at, ...readSignedText(comment.body) };
  }

  private toLinks(cardKey: string, metadata: IssueMetadata): CardLink[] {
    return metadata.links.map((link) => ({ ...link, cardKey }));
  }
}
