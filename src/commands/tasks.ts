import { isDeepStrictEqual } from "node:util";
import * as readline from "node:readline/promises";
import { JsonlAuditLogger } from "../audit/logger.js";
import { loadCredential } from "../config/credentials.js";
import { resolveBoardPaths, type BoardPaths, type PathResolverOptions } from "../config/paths.js";
import { loadBoardConfig } from "../config/store.js";
import {
  CODE_AVAILABILITY_NOTE,
  validateCheckpointDraft,
  type CheckpointDraft,
} from "../domain/checkpoint.js";
import { BoardError } from "../domain/errors.js";
import { collectEnvSecrets } from "../domain/redact.js";
import type {
  AccessMode,
  AccessProfile,
  BoardConfig,
  BoardIdentity,
  BoardWarning,
  CardListRow,
  CardRecord,
  ProviderCapabilities,
  CanonicalStage,
  CardHandoff,
  CheckpointRecord,
  EpicProgress,
  ParentPlanView,
  CardMutationResult,
  CardType,
  CheckpointMutationResult,
  CommentMutationResult,
  ConnectionProfile,
  DependencyAction,
  DependencyMutationResult,
  LinkKind,
  LinkMutationResult,
  ListCardsResult,
  ShowCardResult,
  StageFilter,
  TransferMutationResult,
} from "../domain/types.js";
import { validateSignature } from "../domain/signature.js";
import {
  getOwnershipBoundaryText,
  validateCardKey,
  validateLimit,
  validateOffset,
} from "../domain/validation.js";
import { AccessGuard, resolveAccessProfile } from "../guard/access.js";
import type { BoardProvider } from "../providers/contract.js";
import { LocalSqliteProvider } from "../providers/sqlite/provider.js";
import { assertManagedConnection } from "../provisioning/connection.js";
import { GitHubProvider } from "../providers/github/provider.js";
import { VikunjaProvider } from "../providers/vikunja/provider.js";

/**
 * Provider-neutral task commands and human formatters (FR-01, FR-04, FR-05, FR-06, ARCH-01).
 */

export interface BaseTaskCommandOptions {
  readonly profileName?: string;
  readonly access?: AccessMode;
  readonly caller?: string;
  readonly pathOptions?: PathResolverOptions;
  readonly startupBinding?: StartupBinding;
  readonly providerFactory?: (
    profile: ConnectionProfile,
    readOnly: boolean,
    paths: BoardPaths,
  ) => BoardProvider;
}

export interface ListCommandOptions extends BaseTaskCommandOptions {
  readonly projectKey?: string;
  readonly stage?: StageFilter;
  readonly offset?: number;
  readonly active?: boolean;
  readonly parentKey?: string;
  readonly assignee?: string;
  readonly priority?: number;
  readonly label?: string;
  readonly updatedSince?: string;
  readonly limit?: number;
}

export interface ShowCommandOptions extends BaseTaskCommandOptions {
  readonly cardKey: string;
}

export interface AddCommandOptions extends BaseTaskCommandOptions {
  readonly projectKey?: string;
  readonly title: string;
  readonly description?: string;
  readonly stage?: CanonicalStage;
  readonly type?: CardType;
  readonly priority?: number;
  readonly labels?: readonly string[];
  readonly startDate?: string | null;
  readonly dueDate?: string | null;
  readonly parentKey?: string | null;
  readonly modelHint?: string | null;
  readonly effortHint?: string | null;
  /** Agent signature of this text; omitted for a person. */
  readonly signature?: string;
}

export interface EditCommandOptions extends BaseTaskCommandOptions {
  readonly cardKey: string;
  readonly expectedVersion?: number;
  readonly title?: string;
  readonly description?: string;
  readonly priority?: number;
  readonly labels?: readonly string[];
  readonly addLabels?: readonly string[];
  readonly removeLabels?: readonly string[];
  readonly startDate?: string | null;
  readonly dueDate?: string | null;
  readonly modelHint?: string | null;
  readonly effortHint?: string | null;
  readonly parentKey?: string | null;
}

export interface MoveCommandOptions extends BaseTaskCommandOptions {
  readonly cardKey: string;
  readonly toStage: CanonicalStage;
  readonly expectedVersion?: number;
}

export interface CommentCommandOptions extends BaseTaskCommandOptions {
  readonly cardKey: string;
  readonly body: string;
  /** Agent signature of this text; omitted for a person. */
  readonly signature?: string;
}

export interface CheckpointCommandOptions extends BaseTaskCommandOptions {
  readonly cardKey: string;
  readonly draft: CheckpointDraft;
  /** Agent signature of this text; omitted for a person. */
  readonly signature?: string;
}

export interface NeedsCommandOptions extends BaseTaskCommandOptions {
  readonly cardKey: string;
  readonly dependsOnKey: string;
  readonly action: DependencyAction;
}

export interface LinkCommandOptions extends BaseTaskCommandOptions {
  readonly cardKey: string;
  readonly kind: LinkKind;
  readonly url: string;
  readonly label?: string;
}

export interface TransferPromptContext {
  readonly cardKey: string;
  readonly title: string;
  readonly currentOwner: string;
  readonly targetOwner: string;
}

export interface TransferCommandOptions extends BaseTaskCommandOptions {
  readonly cardKey: string;
  readonly toTarget: string;
  readonly isInteractive?: boolean;
  readonly confirmPrompt?: (context: TransferPromptContext) => Promise<boolean>;
}

interface CommandContext {
  readonly config: BoardConfig;
  readonly profile: ConnectionProfile;
  readonly accessProfile: AccessProfile;
  readonly provider: BoardProvider;
  readonly guard: AccessGuard;
  readonly board: BoardIdentity;
  readonly ownershipBoundary: string;
}

export function createDefaultProvider(
  profile: ConnectionProfile,
  readOnly: boolean,
  paths: BoardPaths,
): BoardProvider {
  if (profile.provider === "sqlite" && profile.databasePath !== undefined) {
    return new LocalSqliteProvider({
      databasePath: profile.databasePath,
      readOnly,
      profileName: profile.name,
    });
  }
  if (
    profile.provider === "vikunja" &&
    profile.baseUrl !== undefined &&
    profile.credentialRef !== undefined &&
    profile.remoteProjectId !== undefined &&
    profile.remoteViewId !== undefined
  ) {
    const credentialRef = profile.credentialRef;
    return new VikunjaProvider({
      profileName: profile.name,
      baseUrl: profile.baseUrl,
      ...(profile.insecureHttpConsent !== undefined ? { insecureHttpConsent: profile.insecureHttpConsent } : {}),
      loadToken: async () => {
        await assertManagedConnection(profile, paths.stateDir);
        return loadCredential(paths.credentialsDir, credentialRef);
      },
      stageMapping: profile.stageMapping,
      projectId: profile.remoteProjectId,
      viewId: profile.remoteViewId,
      projectKey: profile.projectKey,
      identity: profile.identity,
      readOnly: readOnly || profile.access === "read",
    });
  }
  if (
    profile.provider === "github" &&
    profile.repository !== undefined &&
    profile.credentialRef !== undefined &&
    profile.remoteProjectId !== undefined
  ) {
    const credentialRef = profile.credentialRef;
    return new GitHubProvider({
      profileName: profile.name,
      loadToken: () => loadCredential(paths.credentialsDir, credentialRef),
      repository: profile.repository,
      repositoryId: profile.remoteProjectId,
      projectKey: profile.projectKey,
      identity: profile.identity,
      readOnly: readOnly || profile.access === "read",
    });
  }
  throw new BoardError({
    code: "UNSUPPORTED_OPERATION",
    message: `Provider "${profile.provider}" is not supported for task operations in this release.`,
  });
}

type CapabilityField = Exclude<keyof ProviderCapabilities, "conflictCheck" | "assignmentGuarantee">;

/** Explain unsupported requests before writing; never drop a requested value (FR-02, AC-103). */
function assertCapabilities(
  capabilities: ProviderCapabilities,
  fields: readonly (CapabilityField | false)[],
): void {
  const unsupported = fields.filter(
    (field): field is CapabilityField => field !== false && capabilities[field] === "unsupported",
  );
  if (unsupported.length > 0) {
    throw new BoardError({
      code: "UNSUPPORTED_OPERATION",
      message: `The active provider does not support: ${unsupported.join(", ")}. Nothing was written.`,
      details: { unsupported },
    });
  }
}

function capabilityWarnings(
  capabilities: ProviderCapabilities,
  kind: "edit" | "start",
): BoardWarning[] {
  if (kind === "edit" && capabilities.conflictCheck !== "conditional") {
    return [
      {
        code: "BEST_EFFORT_CONFLICT_CHECK",
        message:
          "This provider only offers a timestamp precheck: a concurrent change made during the write cannot be ruled out.",
      },
    ];
  }
  if (kind === "start" && capabilities.assignmentGuarantee !== "atomic") {
    return [
      {
        code: "BEST_EFFORT_ASSIGNMENT",
        message:
          "Assignment on this provider is best-effort: Board checked before and after writing but cannot guarantee an exclusive start.",
      },
    ];
  }
  return [];
}

function withCardWarnings(card: CardRecord, warnings: readonly BoardWarning[]): BoardWarning[] {
  return [...warnings, ...(card.providerWarnings ?? [])];
}

export interface StartupBinding {
  readonly configFile: string;
  readonly profile: ConnectionProfile;
  readonly accessProfile: AccessProfile;
}

export async function resolveTaskConnection(options: BaseTaskCommandOptions) {
  const paths = resolveBoardPaths(options.pathOptions);
  const config = await loadBoardConfig(paths.configFile);
  if (config === null) {
    throw new BoardError({
      code: "CONFIG_MISSING",
      message: `No board configuration found at ${paths.configFile}. Run \`faber-board init\` first.`,
    });
  }

  const env = options.pathOptions?.env ?? process.env;
  const accessProfile = resolveAccessProfile(config, {
    ...(options.profileName !== undefined ? { profileName: options.profileName } : {}),
    ...(options.access !== undefined ? { access: options.access } : {}),
    ...(options.caller !== undefined ? { caller: options.caller } : {}),
    env,
  });

  const profile = config.profiles[accessProfile.profileName];
  if (profile === undefined) {
    throw new BoardError({
      code: "CONFIG_INVALID",
      message: `Unknown board profile "${accessProfile.profileName}".`,
    });
  }

  const binding: StartupBinding = { configFile: paths.configFile, profile, accessProfile };
  if (options.startupBinding !== undefined && !isDeepStrictEqual(options.startupBinding, binding)) {
    throw new BoardError({ code: "CONFLICT", message: "The Board profile changed. Restart the MCP session before continuing." });
  }
  return { binding, config, paths, env };
}

async function openCommandContext(
  options: BaseTaskCommandOptions,
  readOnlyProvider: boolean,
): Promise<CommandContext> {
  const { binding: { profile, accessProfile }, config, paths, env } = await resolveTaskConnection(options);
  const factory = options.providerFactory ?? createDefaultProvider;
  const provider = factory(profile, readOnlyProvider, paths);
  const secrets = collectEnvSecrets(env);
  const audit = new JsonlAuditLogger(paths.auditLogFile, secrets);
  const guard = new AccessGuard(accessProfile, provider, audit);
  const capabilities = provider.getCapabilities();

  const board: BoardIdentity = {
    profileName: profile.name,
    provider: profile.provider,
    projectKey: profile.projectKey,
    assignmentGuarantee: capabilities.assignmentGuarantee,
  };

  const ownershipBoundary = getOwnershipBoundaryText(profile.provider, accessProfile.identity);

  return {
    config,
    profile,
    accessProfile,
    provider,
    guard,
    board,
    ownershipBoundary,
  };
}

function resolveTransferTargetIdentity(config: BoardConfig, rawTarget: string): string {
  const target = rawTarget.trim();
  if (target.length === 0) {
    throw new BoardError({
      code: "INVALID_ARGUMENT",
      message: "Transfer target (--to) must not be blank.",
    });
  }

  const profiles = Object.values(config.profiles);
  const byIdentity = profiles.find((p) => p.identity === target);
  if (byIdentity !== undefined) {
    return byIdentity.identity;
  }

  const byName = config.profiles[target];
  if (byName !== undefined) {
    return byName.identity;
  }

  throw new BoardError({
    code: "NOT_FOUND",
    message: `Target owner "${target}" could not be resolved to any configured board profile or identity.`,
  });
}

async function promptTerminalConfirmation(context: TransferPromptContext): Promise<boolean> {
  const rl = readline.createInterface({
    input: process.stdin,
    output: process.stdout,
  });
  try {
    const question =
      `Transfer task ${context.cardKey} ("${context.title}") ` +
      `from "${context.currentOwner}" to "${context.targetOwner}"? [y/N]: `;
    const answer = await rl.question(question);
    const normalized = answer.trim().toLowerCase();
    return normalized === "y" || normalized === "yes";
  } finally {
    rl.close();
  }
}

/** Built field by field, so a new card field stays out of lists until it is added here. */
function toListRow(card: CardRecord): CardListRow {
  const warnings = card.providerWarnings ?? [];
  return {
    key: card.key,
    title: card.title,
    type: card.type,
    stage: card.stage,
    ...(card.stage === null ? { nativeColumn: card.nativeColumn } : {}),
    priority: card.priority,
    ...(card.assignee !== null ? { assignee: card.assignee } : {}),
    ...(card.labels.length > 0 ? { labels: card.labels } : {}),
    ...(card.parentKey !== null ? { parentKey: card.parentKey } : {}),
    ...(card.dependencies.length > 0 ? { dependencies: card.dependencies } : {}),
    ...(card.startDate !== null ? { startDate: card.startDate } : {}),
    ...(card.dueDate !== null ? { dueDate: card.dueDate } : {}),
    updatedAt: card.updatedAt,
    ...(warnings.length > 0 ? { providerWarnings: warnings } : {}),
  };
}

export async function runListCommand(options: ListCommandOptions = {}): Promise<ListCardsResult> {
  const ctx = await openCommandContext(options, true);
  try {
    const limit = validateLimit(options.limit);
    const offset = validateOffset(options.offset);
    const projectKey = options.projectKey ?? ctx.profile.projectKey;
    const { cards, total, warnings } = await ctx.provider.listCards(
      {
        projectKey,
        limit,
        offset,
        ...(options.stage !== undefined ? { stage: options.stage } : {}),
        ...(options.active !== undefined ? { active: options.active } : {}),
        ...(options.parentKey !== undefined ? { parentKey: options.parentKey } : {}),
        ...(options.assignee !== undefined ? { assignee: options.assignee } : {}),
        ...(options.priority !== undefined ? { priority: options.priority } : {}),
        ...(options.label !== undefined ? { label: options.label } : {}),
        ...(options.updatedSince !== undefined ? { updatedSince: options.updatedSince } : {}),
      },
      ctx.profile.stageMapping,
    );

    return {
      board: { ...ctx.board, projectKey },
      ownershipBoundary: ctx.ownershipBoundary,
      cards: cards.map(toListRow),
      limit,
      offset,
      total,
      nextOffset: offset + cards.length < total && cards.length > 0 ? offset + cards.length : null,
      ...(warnings !== undefined && warnings.length > 0 ? { warnings } : {}),
    };
  } finally {
    await ctx.provider.close();
  }
}

export async function runShowCommand(options: ShowCommandOptions): Promise<ShowCardResult> {
  const safeKey = validateCardKey(options.cardKey);
  const ctx = await openCommandContext(options, true);
  try {
    const card = await ctx.provider.showCard(safeKey, ctx.profile.stageMapping);
    if (card === null) {
      throw new BoardError({
        code: "NOT_FOUND",
        message: `Card "${safeKey}" was not found on active board "${ctx.profile.name}".`,
      });
    }

    return {
      board: { ...ctx.board, projectKey: card.projectKey },
      ownershipBoundary: ctx.ownershipBoundary,
      card,
    };
  } finally {
    await ctx.provider.close();
  }
}

function signedFields(signature: string | undefined): { readonly signature?: string } {
  return signature === undefined ? {} : { signature: validateSignature(signature) };
}

export async function runAddCommand(options: AddCommandOptions): Promise<CardMutationResult> {
  const signed = signedFields(options.signature);
  const ctx = await openCommandContext(options, false);
  try {
    const projectKey = options.projectKey ?? ctx.profile.projectKey;
    assertCapabilities(ctx.provider.getCapabilities(), [
      (options.startDate != null || options.dueDate != null) && "dates",
      options.labels !== undefined && options.labels.length > 0 && "labels",
      options.parentKey != null && "parents",
    ]);
    const guarded = await ctx.guard.executeWrite(
      { operation: "add", projectKey, ...signed },
      () => {
        if (options.stage === "in_progress") {
          throw new BoardError({ code: "INVALID_ARGUMENT", message: "Create the card outside In Progress, then move it to In Progress to start work." });
        }
        return ctx.provider.addCard(
          {
            projectKey,
            title: options.title,
            ...(options.description !== undefined ? { description: options.description } : {}),
            ...(options.stage !== undefined ? { stage: options.stage } : {}),
            ...(options.type !== undefined ? { type: options.type } : {}),
            ...(options.priority !== undefined ? { priority: options.priority } : {}),
            ...(options.labels !== undefined ? { labels: options.labels } : {}),
            ...(options.startDate !== undefined ? { startDate: options.startDate } : {}),
            ...(options.dueDate !== undefined ? { dueDate: options.dueDate } : {}),
            ...(options.parentKey !== undefined ? { parentKey: options.parentKey } : {}),
            ...(options.modelHint !== undefined ? { modelHint: options.modelHint } : {}),
            ...(options.effortHint !== undefined ? { effortHint: options.effortHint } : {}),
            ...signed,
          },
          ctx.profile.stageMapping,
        );
      },
    );

    return {
      board: { ...ctx.board, projectKey },
      ownershipBoundary: ctx.ownershipBoundary,
      card: guarded.value,
      warnings: withCardWarnings(guarded.value, guarded.warnings),
    };
  } finally {
    await ctx.provider.close();
  }
}

export async function runEditCommand(options: EditCommandOptions): Promise<CardMutationResult> {
  const safeKey = validateCardKey(options.cardKey);
  const ctx = await openCommandContext(options, false);
  try {
    const capabilities = ctx.provider.getCapabilities();
    assertCapabilities(capabilities, [
      (options.startDate !== undefined || options.dueDate !== undefined) && "dates",
      (options.labels !== undefined || options.addLabels !== undefined || options.removeLabels !== undefined) &&
        "labels",
      options.parentKey !== undefined && "parents",
    ]);
    const guarded = await ctx.guard.executeWrite(
      { operation: "edit", projectKey: ctx.profile.projectKey, cardKey: safeKey },
      () =>
        ctx.provider.editCard(
          {
            cardKey: safeKey,
            actorIdentity: ctx.accessProfile.identity,
            ...(options.expectedVersion !== undefined
              ? { expectedVersion: options.expectedVersion }
              : {}),
            ...(options.title !== undefined ? { title: options.title } : {}),
            ...(options.description !== undefined ? { description: options.description } : {}),
            ...(options.priority !== undefined ? { priority: options.priority } : {}),
            ...(options.labels !== undefined ? { labels: options.labels } : {}),
            ...(options.addLabels !== undefined ? { addLabels: options.addLabels } : {}),
            ...(options.removeLabels !== undefined ? { removeLabels: options.removeLabels } : {}),
            ...(options.startDate !== undefined ? { startDate: options.startDate } : {}),
            ...(options.dueDate !== undefined ? { dueDate: options.dueDate } : {}),
            ...(options.modelHint !== undefined ? { modelHint: options.modelHint } : {}),
            ...(options.effortHint !== undefined ? { effortHint: options.effortHint } : {}),
            ...(options.parentKey !== undefined ? { parentKey: options.parentKey } : {}),
          },
          ctx.profile.stageMapping,
        ),
    );

    return {
      board: { ...ctx.board, projectKey: guarded.value.projectKey },
      ownershipBoundary: ctx.ownershipBoundary,
      card: guarded.value,
      warnings: withCardWarnings(guarded.value, [
        ...guarded.warnings,
        ...capabilityWarnings(capabilities, "edit"),
      ]),
    };
  } finally {
    await ctx.provider.close();
  }
}

export async function runMoveCommand(options: MoveCommandOptions): Promise<CardMutationResult> {
  const safeKey = validateCardKey(options.cardKey);
  const ctx = await openCommandContext(options, false);
  try {
    const guarded = await ctx.guard.executeWrite(
      { operation: "move", projectKey: ctx.profile.projectKey, cardKey: safeKey },
      () =>
        ctx.provider.moveCard({
          cardKey: safeKey,
          toStage: options.toStage,
          stageMapping: ctx.profile.stageMapping,
          actorIdentity: ctx.accessProfile.identity,
          ...(options.expectedVersion !== undefined
            ? { expectedVersion: options.expectedVersion }
            : {}),
        }),
    );

    return {
      board: { ...ctx.board, projectKey: guarded.value.projectKey },
      ownershipBoundary: ctx.ownershipBoundary,
      card: guarded.value,
      warnings: withCardWarnings(guarded.value, [
        ...guarded.warnings,
        ...(options.toStage === "in_progress"
          ? capabilityWarnings(ctx.provider.getCapabilities(), "start")
          : []),
      ]),
    };
  } finally {
    await ctx.provider.close();
  }
}

export async function runCommentCommand(
  options: CommentCommandOptions,
): Promise<CommentMutationResult> {
  const safeKey = validateCardKey(options.cardKey);
  const signed = signedFields(options.signature);
  const ctx = await openCommandContext(options, false);
  try {
    const guarded = await ctx.guard.executeWrite(
      { operation: "comment", projectKey: ctx.profile.projectKey, cardKey: safeKey, ...signed },
      () =>
        ctx.provider.addComment({
          cardKey: safeKey,
          author: ctx.accessProfile.caller,
          actorIdentity: ctx.accessProfile.identity,
          body: options.body,
          kind: "comment",
          ...signed,
        }),
    );

    return {
      board: ctx.board,
      cardKey: safeKey,
      comment: guarded.value,
      warnings: guarded.warnings,
    };
  } finally {
    await ctx.provider.close();
  }
}

/**
 * Record a checkpoint through the explicit checkpoint option of `comment` (FR-10).
 * Validation happens before the audit intent so incomplete submissions never reach storage (AC-61).
 */
export async function runCheckpointCommand(
  options: CheckpointCommandOptions,
): Promise<CheckpointMutationResult> {
  const safeKey = validateCardKey(options.cardKey);
  const content = validateCheckpointDraft(options.draft);
  const signed = signedFields(options.signature);
  const ctx = await openCommandContext(options, false);
  try {
    assertCapabilities(ctx.provider.getCapabilities(), ["checkpoints"]);
    const guarded = await ctx.guard.executeWrite(
      { operation: "checkpoint", projectKey: ctx.profile.projectKey, cardKey: safeKey, ...signed },
      () =>
        ctx.provider.addCheckpoint({
          cardKey: safeKey,
          author: ctx.accessProfile.caller,
          actorIdentity: ctx.accessProfile.identity,
          content,
          ...signed,
        }),
    );

    return {
      board: ctx.board,
      cardKey: safeKey,
      checkpoint: guarded.value,
      note: CODE_AVAILABILITY_NOTE,
      warnings: guarded.warnings,
    };
  } finally {
    await ctx.provider.close();
  }
}

/** Add or remove a same-project dependency (`board_needs`, FR-04, AC-71, AC-82). */
export async function runNeedsCommand(
  options: NeedsCommandOptions,
): Promise<DependencyMutationResult> {
  const safeKey = validateCardKey(options.cardKey);
  const dependsOnKey = validateCardKey(options.dependsOnKey);
  const ctx = await openCommandContext(options, false);
  try {
    assertCapabilities(ctx.provider.getCapabilities(), ["dependencies"]);
    const guarded = await ctx.guard.executeWrite(
      {
        operation: options.action === "add" ? "needs_add" : "needs_remove",
        projectKey: ctx.profile.projectKey,
        cardKey: safeKey,
      },
      () =>
        ctx.provider.changeDependency(
          {
            cardKey: safeKey,
            dependsOnKey,
            action: options.action,
            actorIdentity: ctx.accessProfile.identity,
          },
          ctx.profile.stageMapping,
        ),
    );

    return {
      board: { ...ctx.board, projectKey: guarded.value.card.projectKey },
      ownershipBoundary: ctx.ownershipBoundary,
      action: options.action,
      dependsOnKey,
      changed: guarded.value.changed,
      card: guarded.value.card,
      warnings: withCardWarnings(guarded.value.card, guarded.warnings),
    };
  } finally {
    await ctx.provider.close();
  }
}

export async function runLinkCommand(options: LinkCommandOptions): Promise<LinkMutationResult> {
  const safeKey = validateCardKey(options.cardKey);
  const ctx = await openCommandContext(options, false);
  try {
    assertCapabilities(ctx.provider.getCapabilities(), ["links"]);
    const guarded = await ctx.guard.executeWrite(
      { operation: "link", projectKey: ctx.profile.projectKey, cardKey: safeKey },
      () =>
        ctx.provider.addLink({
          cardKey: safeKey,
          actorIdentity: ctx.accessProfile.identity,
          kind: options.kind,
          url: options.url,
          ...(options.label !== undefined ? { label: options.label } : {}),
        }),
    );

    return {
      board: ctx.board,
      cardKey: safeKey,
      link: guarded.value,
      warnings: guarded.warnings,
    };
  } finally {
    await ctx.provider.close();
  }
}

export async function runTransferCommand(
  options: TransferCommandOptions,
): Promise<TransferMutationResult> {
  const safeKey = validateCardKey(options.cardKey);
  const isInteractive =
    options.isInteractive ?? Boolean(process.stdin.isTTY && process.stdout.isTTY);

  if (!isInteractive) {
    throw new BoardError({
      code: "ACCESS_DENIED",
      message:
        "Interactive terminal confirmation is required for `faber-board transfer`. Noninteractive transfer requests are refused.",
    });
  }

  const ctx = await openCommandContext(options, false);
  try {
    // Enforce write profile before prompting (FR-05).
    if (ctx.accessProfile.access !== "write") {
      return await ctx.guard
        .executeWrite(
          { operation: "transfer", projectKey: ctx.profile.projectKey, cardKey: safeKey },
          async () => {
            throw new BoardError({
              code: "ACCESS_DENIED",
              message: "Write access required for transfer.",
            });
          },
        )
        .then(() => {
          throw new BoardError({
            code: "ACCESS_DENIED",
            message: "Write access required for transfer.",
          });
        });
    }

    // Remote targets are native accounts the provider verifies; SQLite targets are profiles.
    const targetOwner =
      ctx.profile.provider === "sqlite"
        ? resolveTransferTargetIdentity(ctx.config, options.toTarget)
        : options.toTarget.trim();
    const currentCard = await ctx.provider.showCard(safeKey, ctx.profile.stageMapping);
    if (currentCard === null) {
      throw new BoardError({
        code: "NOT_FOUND",
        message: `Card "${safeKey}" was not found on active board "${ctx.profile.name}".`,
      });
    }

    if (currentCard.stage !== "in_progress" || currentCard.assignee === null) {
      throw new BoardError({
        code: "CONFLICT",
        message: `Card "${safeKey}" does not have an active in_progress owner to transfer.`,
      });
    }

    if (currentCard.assignee === targetOwner) {
      throw new BoardError({
        code: "CONFLICT",
        message: `Card "${safeKey}" is already owned by "${targetOwner}".`,
      });
    }

    const confirm = options.confirmPrompt ?? promptTerminalConfirmation;
    const confirmed = await confirm({
      cardKey: currentCard.key,
      title: currentCard.title,
      currentOwner: currentCard.assignee,
      targetOwner,
    });

    if (!confirmed) {
      throw new BoardError({
        code: "ACCESS_DENIED",
        message: `Transfer of "${safeKey}" was cancelled by the operator.`,
      });
    }

    const previousOwner = currentCard.assignee;
    const guarded = await ctx.guard.executeWrite(
      { operation: "transfer", projectKey: currentCard.projectKey, cardKey: safeKey },
      () =>
        ctx.provider.transferCard(
          {
            cardKey: safeKey,
            expectedCurrentOwner: previousOwner,
            targetOwner,
            expectedVersion: currentCard.version,
          },
          ctx.profile.stageMapping,
        ),
    );

    return {
      board: { ...ctx.board, projectKey: guarded.value.projectKey },
      ownershipBoundary: ctx.ownershipBoundary,
      card: guarded.value,
      previousOwner,
      newOwner: targetOwner,
      warnings: guarded.warnings,
    };
  } finally {
    await ctx.provider.close();
  }
}

export function formatListHuman(result: ListCardsResult): string {
  const lines: string[] = [
    `Board: ${result.board.profileName} (${result.board.provider}, project ${result.board.projectKey})`,
    `Ownership: ${result.ownershipBoundary}`,
    ...(result.warnings ?? []).map((warning) => `Warning: ${warning.message}`),
    "",
  ];

  if (result.cards.length === 0) {
    lines.push(result.total === 0 ? "No matching cards." : `No cards at offset ${result.offset}; ${result.total} match.`);
    return lines.join("\n");
  }

  for (const card of result.cards) {
    const stageText = card.stage ?? `unmapped(${card.nativeColumn})`;
    const ownerText = card.assignee !== undefined ? ` owner=${card.assignee}` : "";
    const labelsText = card.labels !== undefined ? ` [${card.labels.join(", ")}]` : "";
    lines.push(
      `${card.key}  [${stageText}]  p${card.priority ?? "-"}  ${card.title}${ownerText}${labelsText}`,
    );
  }

  if (result.offset > 0 || result.nextOffset !== null) {
    const shown = `Showing ${result.offset + 1}–${result.offset + result.cards.length} of ${result.total} cards.`;
    lines.push("", result.nextOffset === null ? shown : `${shown} More: --offset ${result.nextOffset}`);
  } else {
    lines.push("", `${result.total} ${result.total === 1 ? "card" : "cards"}.`);
  }

  return lines.join("\n");
}

export function formatShowHuman(result: ShowCardResult): string {
  const { card } = result;
  const stageText = card.unmappedStage
    ? `unmapped (native column: ${card.nativeColumn})`
    : `${card.stage} (${card.nativeColumn})`;

  const lines: string[] = [
    `Board:       ${result.board.profileName} (${result.board.provider}, project ${result.board.projectKey})`,
    `Key:         ${card.key} (v${card.version})`,
    `Title:       ${card.title}`,
    `Type:        ${card.type}`,
    `Stage:       ${stageText}`,
    `Priority:    ${card.priority ?? "unset"}`,
    `Assignee:    ${card.assignee ?? "unassigned"}`,
    `Labels:      ${card.labels.length > 0 ? card.labels.join(", ") : "none"}`,
    `Depends on:  ${card.dependencies.length > 0 ? card.dependencies.join(", ") : "none"}`,
  ];

  if (card.parentKey !== null) {
    lines.push(`Parent:      ${card.parentKey}`);
  }
  if (card.startDate !== null) {
    lines.push(`Start date:  ${card.startDate}`);
  }
  if (card.dueDate !== null) {
    lines.push(`Due date:    ${card.dueDate}`);
  }
  if (card.modelHint !== null) {
    lines.push(`Model hint:  ${card.modelHint}`);
  }
  if (card.effortHint !== null) {
    lines.push(`Effort hint: ${card.effortHint}`);
  }

  if (card.creatorSignature !== null) {
    lines.push(`Created by:  ${card.creatorSignature}`);
  }

  lines.push(`Updated:     ${card.updatedAt}`);
  lines.push(`Ownership:   ${result.ownershipBoundary}`);
  for (const warning of card.providerWarnings ?? []) {
    lines.push(`Warning [${warning.code}]: ${warning.message}`);
  }

  if (card.description.length > 0) {
    lines.push("", "Description:", card.description);
  }

  if (card.links.length > 0) {
    lines.push("", "Links:");
    for (const link of card.links) {
      const labelPart = link.label.length > 0 ? ` (${link.label})` : "";
      lines.push(`  - [${link.kind}] ${link.url}${labelPart}`);
    }
  }

  if (card.parentPlan !== null) {
    lines.push("", ...formatParentPlanLines(card.parentPlan));
  }

  if (card.epicProgress !== null) {
    lines.push("", ...formatEpicProgressLines(card.epicProgress));
  }

  lines.push("", ...formatHandoffLines(card.handoff));

  if (card.comments.length > 0) {
    lines.push("", "Comments:");
    for (const comment of card.comments) {
      const signed = comment.signature === null ? "" : `, ${comment.signature}`;
      lines.push(`  - [${comment.createdAt}] ${comment.author}${signed} (${comment.kind}): ${comment.body}`);
    }
  }

  return lines.join("\n");
}

function formatParentPlanLines(view: ParentPlanView): string[] {
  if (view.status === "unavailable") {
    return [`Parent plan (${view.parentKey}): unavailable`, `  Warning: ${view.warning}`];
  }
  const { plan } = view;
  const lines = [
    `Parent plan (guidance from ${plan.key}, updated ${plan.updatedAt}):`,
    `  ${plan.title}`,
  ];
  if (plan.plan.length > 0) {
    lines.push(...plan.plan.split("\n").map((line) => `  ${line}`));
  }
  for (const ref of plan.references) {
    const labelPart = ref.label.length > 0 ? ` (${ref.label})` : "";
    lines.push(`  - [${ref.kind}] ${ref.url}${labelPart}`);
  }
  return lines;
}

function formatEpicProgressLines(progress: EpicProgress): string[] {
  const summary =
    progress.summary ??
    (progress.listComplete
      ? "no ratio (no non-cancelled tasks)"
      : "no ratio (child list incomplete or contains unmapped stages)");
  const lines = [`Progress of child cards: ${summary}`];
  if (progress.cancelled > 0 && progress.summary === null) {
    lines.push(`  Cancelled: ${progress.cancelled}`);
  }
  for (const child of progress.children) {
    lines.push(`  - ${child.key} [${child.stage ?? "unmapped"}] ${child.title}`);
  }
  return lines;
}

function formatCheckpointLines(checkpoint: CheckpointRecord): string[] {
  const code = checkpoint.code;
  const codeParts: string[] = [code.availability];
  if (code.branch !== null) codeParts.push(`branch ${code.branch}`);
  if (code.revision !== null) codeParts.push(`revision ${code.revision}`);
  if (code.remoteRef !== null) codeParts.push(`remote ${code.remoteRef}`);

  const lines = [
    `  Author:      ${checkpoint.author} at ${checkpoint.createdAt}`,
  ];
  if (checkpoint.signature !== null) lines.push(`  Signed:      ${checkpoint.signature}`);
  if (checkpoint.phase !== null) lines.push(`  Phase:       ${checkpoint.phase}`);
  lines.push(`  Completed:   ${checkpoint.completed}`);
  lines.push("  Checks:");
  for (const check of checkpoint.checks) {
    const detail = check.detail !== null ? ` — ${check.detail}` : "";
    lines.push(`    - ${check.result}: ${check.name}${detail}`);
  }
  lines.push(`  Remaining:   ${checkpoint.remaining}`);
  lines.push(`  Next action: ${checkpoint.nextAction}`);
  lines.push(`  Code:        ${codeParts.join(", ")} (reported by author)`);
  for (const blocker of checkpoint.blockers) lines.push(`  Blocker:     ${blocker}`);
  for (const decision of checkpoint.decisions) lines.push(`  Decision:    ${decision}`);
  for (const item of checkpoint.evidence) lines.push(`  Evidence:    ${item}`);
  return lines;
}

function formatHandoffLines(handoff: CardHandoff): string[] {
  if (handoff.latest === null) {
    const lines = ["Latest checkpoint: none recorded."];
    if (handoff.invalidCount > 0) {
      lines.push(`  Warning: ignored ${handoff.invalidCount} invalid checkpoint entr${handoff.invalidCount === 1 ? "y" : "ies"}.`);
    }
    return lines;
  }
  const lines = [
    `Latest checkpoint (#${handoff.latest.id}, ${handoff.history.length} in history):`,
    ...formatCheckpointLines(handoff.latest),
  ];
  if (handoff.invalidCount > 0) {
    lines.push(`  Warning: ignored ${handoff.invalidCount} invalid checkpoint entr${handoff.invalidCount === 1 ? "y" : "ies"}.`);
  }
  lines.push(`  Note: ${handoff.note}`);
  return lines;
}

export function formatCheckpointHuman(result: CheckpointMutationResult): string {
  const lines = [
    `Recorded checkpoint #${result.checkpoint.id} on ${result.cardKey} by ${result.checkpoint.author}.`,
    ...formatCheckpointLines(result.checkpoint),
    `Note: ${result.note}`,
  ];
  for (const warning of result.warnings) {
    lines.push(`Warning [${warning.code}]: ${warning.message}`);
  }
  return lines.join("\n");
}

export function formatNeedsHuman(result: DependencyMutationResult): string {
  const verb =
    result.action === "add"
      ? result.changed
        ? `now depends on ${result.dependsOnKey}`
        : `already depends on ${result.dependsOnKey}; nothing changed`
      : result.changed
        ? `no longer depends on ${result.dependsOnKey}`
        : `did not depend on ${result.dependsOnKey}; nothing changed`;
  const deps = result.card.dependencies.length > 0 ? result.card.dependencies.join(", ") : "none";
  const lines = [`${result.card.key} (v${result.card.version}) ${verb}.`, `Depends on: ${deps}`];
  for (const warning of result.warnings) {
    lines.push(`Warning [${warning.code}]: ${warning.message}`);
  }
  return lines.join("\n");
}

export function formatCardMutationHuman(verb: string, result: CardMutationResult): string {
  const { card } = result;
  const stageText = card.unmappedStage
    ? `unmapped(${card.nativeColumn})`
    : `${card.stage}`;
  const lines: string[] = [
    `${verb} ${card.key} (v${card.version}) — ${card.title}`,
    `Stage:      ${stageText}`,
    `Assignee:   ${card.assignee ?? "unassigned"}`,
    `Ownership:  ${result.ownershipBoundary}`,
  ];
  for (const warning of result.warnings) {
    lines.push(`Warning [${warning.code}]: ${warning.message}`);
  }
  return lines.join("\n");
}

export function formatCommentHuman(result: CommentMutationResult): string {
  const lines: string[] = [
    `Added comment #${result.comment.id} on ${result.cardKey} by ${result.comment.author}.`,
  ];
  for (const warning of result.warnings) {
    lines.push(`Warning [${warning.code}]: ${warning.message}`);
  }
  return lines.join("\n");
}

export function formatLinkHuman(result: LinkMutationResult): string {
  const lines: string[] = [
    `Added [${result.link.kind}] link #${result.link.id} on ${result.cardKey}: ${result.link.url}`,
  ];
  for (const warning of result.warnings) {
    lines.push(`Warning [${warning.code}]: ${warning.message}`);
  }
  return lines.join("\n");
}

export function formatTransferHuman(result: TransferMutationResult): string {
  const lines: string[] = [
    `Transferred ${result.card.key} (v${result.card.version}) from "${result.previousOwner}" to "${result.newOwner}".`,
    `Ownership:  ${result.ownershipBoundary}`,
  ];
  for (const warning of result.warnings) {
    lines.push(`Warning [${warning.code}]: ${warning.message}`);
  }
  return lines.join("\n");
}
