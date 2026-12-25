/**
 * Canonical domain types for @fabersep/board.
 * Kept strictly independent of CLI, MCP, and concrete storage providers (ARCH-01).
 */

export const CANONICAL_STAGES = [
  "ideas",
  "backlog",
  "ready",
  "in_progress",
  "in_review",
  "waiting_human",
  "waiting_release",
  "done",
  "cancelled",
] as const;

export type CanonicalStage = (typeof CANONICAL_STAGES)[number];

export const ACTIVE_STAGES: readonly CanonicalStage[] = [
  "ready",
  "in_progress",
  "in_review",
  "waiting_human",
] as const;

export type ProviderKind = "sqlite" | "vikunja" | "github";

export type SetupMode = "embedded" | "connect" | "install-native" | "install-compose";

export type AccessMode = "read" | "write";

export type CapabilitySupport = "native" | "fallback" | "unsupported";

export type ConflictCheckMode = "conditional" | "timestamp" | "none";

export type AssignmentGuarantee = "atomic" | "best-effort" | "none";

export interface ProviderCapabilities {
  readonly dates: CapabilitySupport;
  readonly labels: CapabilitySupport;
  readonly links: CapabilitySupport;
  readonly parents: CapabilitySupport;
  readonly dependencies: CapabilitySupport;
  readonly checkpoints: CapabilitySupport;
  readonly assignment: CapabilitySupport;
  readonly conflictCheck: ConflictCheckMode;
  readonly assignmentGuarantee: AssignmentGuarantee;
}

export interface ProviderModeQualification {
  readonly mode: SetupMode;
  readonly qualified: boolean;
  readonly reason?: string;
}

export interface ProviderCatalogEntry {
  readonly kind: ProviderKind;
  readonly displayName: string;
  readonly description: string;
  readonly defaultSelected: boolean;
  readonly licenseName: string;
  readonly licenseUrl: string;
  readonly modes: readonly ProviderModeQualification[];
  readonly prerequisites: readonly string[];
  readonly limits: readonly string[];
}

export type StageMapping = Partial<Record<CanonicalStage, string>>;

export interface ConnectionProfile {
  readonly name: string;
  readonly provider: ProviderKind;
  readonly mode: SetupMode;
  readonly access: AccessMode;
  readonly identity: string;
  readonly projectKey: string;
  readonly stageMapping: StageMapping;
  readonly databasePath?: string;
  readonly baseUrl?: string;
  /** Remote plain HTTP address the user accepted; valid only while it equals baseUrl. */
  readonly insecureHttpConsent?: string;
  readonly credentialRef?: string;
  /** GitHub repository as `owner/name`; `remoteProjectId` holds its ID. */
  readonly repository?: string;
  /** Native project and Kanban view bound to this connection (Vikunja). */
  readonly remoteProjectId?: number;
  readonly remoteViewId?: number;
  readonly createdAt: string;
  readonly updatedAt: string;
}

export interface BoardConfig {
  readonly schemaVersion: 1;
  readonly activeProfile: string;
  readonly profiles: Record<string, ConnectionProfile>;
}

export interface AccessProfile {
  readonly profileName: string;
  readonly provider: ProviderKind;
  readonly access: AccessMode;
  readonly caller: string;
  readonly identity: string;
}

export interface ProjectSummary {
  readonly key: string;
  readonly name: string;
  readonly description: string;
  readonly cardCount: number;
  readonly createdAt: string;
}

export interface StarterProjectResult {
  readonly project: ProjectSummary;
  readonly created: boolean;
  readonly databasePath?: string;
}

export type DiagnosticStatus = "pass" | "warn" | "fail";

export interface DiagnosticCheck {
  readonly id: string;
  readonly label: string;
  readonly status: DiagnosticStatus;
  readonly message: string;
  readonly details?: Record<string, unknown>;
}

export interface ProviderHealthReport {
  readonly reachable: boolean;
  readonly credentialValid: boolean;
  readonly effectiveAccess: AccessMode;
  readonly message: string;
  readonly databasePath?: string;
  readonly attachmentPath?: string;
  readonly storageNote?: string;
  /** Native columns that have no stage and hold cards. */
  readonly unmappedColumns?: readonly UnmappedColumn[];
  /** Labels Board needs that the repository does not have (GitHub). */
  readonly missingLabels?: readonly string[];
}

export interface DoctorReport {
  readonly ok: boolean;
  readonly activeProfile: string | null;
  readonly provider: ProviderKind | null;
  readonly access: AccessMode | null;
  readonly databasePath?: string;
  readonly backupGuide: string;
  readonly checks: readonly DiagnosticCheck[];
  readonly capabilities?: ProviderCapabilities;
}

export interface BoardWarning {
  readonly code: string;
  readonly message: string;
}

export interface GuardedWriteResult<T> {
  readonly value: T;
  readonly intentId: string;
  readonly warnings: readonly BoardWarning[];
}

export type CardType = "task" | "epic";

export const LINK_KINDS = [
  "pr",
  "spec",
  "issue",
  "commit",
  "doc",
  "evidence",
  "other",
] as const;

export type LinkKind = (typeof LINK_KINDS)[number];

export type CommentKind = "comment" | "checkpoint";

export interface BoardIdentity {
  readonly profileName: string;
  readonly provider: ProviderKind;
  readonly projectKey: string;
  readonly assignmentGuarantee: AssignmentGuarantee;
}

export interface CardLink {
  readonly id: string;
  readonly cardKey: string;
  readonly kind: LinkKind;
  readonly url: string;
  readonly label: string;
  readonly createdAt: string;
}

export interface CardComment {
  readonly id: string;
  readonly cardKey: string;
  readonly author: string;
  readonly kind: CommentKind;
  readonly body: string;
  /** Agent that wrote the text, apart from the text itself; null when unsigned. */
  readonly signature: string | null;
  readonly createdAt: string;
}

export interface CardRecord {
  readonly key: string;
  readonly projectKey: string;
  readonly title: string;
  readonly description: string;
  readonly stage: CanonicalStage | null;
  readonly nativeColumn: string;
  readonly unmappedStage: boolean;
  readonly type: CardType;
  readonly assignee: string | null;
  /** Null when the native board has no priority set for the card. */
  readonly priority: number | null;
  readonly labels: readonly string[];
  readonly dependencies: readonly string[];
  readonly startDate: string | null;
  readonly dueDate: string | null;
  readonly parentKey: string | null;
  readonly modelHint: string | null;
  readonly effortHint: string | null;
  /** Signature of the agent that created the card; description edits keep it. */
  readonly creatorSignature: string | null;
  readonly version: number;
  readonly createdAt: string;
  readonly updatedAt: string;
  /** Provider-detected issues on read, such as ignored fallback metadata or a completion conflict. */
  readonly providerWarnings?: readonly BoardWarning[];
}

export const CHECK_RESULTS = ["passed", "failed", "skipped"] as const;

export type CheckResult = (typeof CHECK_RESULTS)[number];

export const CODE_AVAILABILITIES = [
  "none",
  "unknown",
  "local_edits",
  "local_commit",
  "remote",
] as const;

export type CodeAvailability = (typeof CODE_AVAILABILITIES)[number];

export interface CheckpointCheck {
  readonly name: string;
  readonly result: CheckResult;
  readonly detail: string | null;
}

export interface CheckpointCode {
  readonly availability: CodeAvailability;
  readonly branch: string | null;
  readonly revision: string | null;
  readonly remoteRef: string | null;
}

export interface CheckpointContent {
  readonly completed: string;
  readonly checks: readonly CheckpointCheck[];
  readonly remaining: string;
  readonly nextAction: string;
  readonly code: CheckpointCode;
  readonly phase: string | null;
  readonly decisions: readonly string[];
  readonly blockers: readonly string[];
  readonly evidence: readonly string[];
}

export interface CheckpointRecord extends CheckpointContent {
  readonly id: string;
  readonly cardKey: string;
  readonly author: string;
  readonly signature: string | null;
  readonly createdAt: string;
}

export interface CardHandoff {
  /** Latest valid checkpoint, or null when none exists. */
  readonly latest: CheckpointRecord | null;
  /** Valid checkpoints in provider order (oldest first). */
  readonly history: readonly CheckpointRecord[];
  /** Stored checkpoint entries that failed validation and were ignored. */
  readonly invalidCount: number;
  readonly note: string;
}

export interface ParentPlan {
  readonly key: string;
  readonly title: string;
  readonly plan: string;
  readonly stage: CanonicalStage | null;
  readonly references: readonly CardLink[];
  readonly updatedAt: string;
}

export type ParentPlanView =
  | { readonly status: "available"; readonly plan: ParentPlan }
  | { readonly status: "unavailable"; readonly parentKey: string; readonly warning: string };

export interface EpicChildSummary {
  readonly key: string;
  readonly title: string;
  readonly stage: CanonicalStage | null;
}

export interface EpicProgress {
  readonly children: readonly EpicChildSummary[];
  readonly completed: number;
  readonly nonCancelled: number;
  readonly cancelled: number;
  readonly listComplete: boolean;
  /** Human progress text, or null for zero non-cancelled tasks or an incomplete list. */
  readonly summary: string | null;
}

export interface CardDetail extends CardRecord {
  readonly comments: readonly CardComment[];
  readonly links: readonly CardLink[];
  readonly handoff: CardHandoff;
  /** Text of the direct parent, shown separately from the task's own instructions. */
  readonly parentPlan: ParentPlanView | null;
  /** Direct-children progress, present on every card with children and on epics. */
  readonly epicProgress: EpicProgress | null;
}

/** A list may also ask for the cards whose native column has no stage. */
export type StageFilter = CanonicalStage | "unmapped";

export interface CardPage {
  readonly cards: readonly CardRecord[];
  /** All matching cards, including those outside this page. */
  readonly total: number;
  /** Problems of the board itself, such as a repository that is no longer private. */
  readonly warnings?: readonly BoardWarning[];
}

export interface UnmappedColumn {
  readonly name: string;
  readonly cardCount: number;
}

export interface ListCardsFilter {
  readonly projectKey: string;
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

export interface CreateCardInput {
  readonly projectKey: string;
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
  /** Already validated agent signature. */
  readonly signature?: string;
}

export interface EditCardInput {
  readonly cardKey: string;
  readonly actorIdentity: string;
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
  /** Attach to (string) or detach from (null) a parent card of the same project. */
  readonly parentKey?: string | null;
}

export interface MoveCardInput {
  readonly cardKey: string;
  readonly toStage: CanonicalStage;
  readonly stageMapping: StageMapping;
  readonly actorIdentity: string;
  readonly expectedVersion?: number;
}

export interface AddCommentInput {
  readonly cardKey: string;
  readonly author: string;
  readonly actorIdentity: string;
  readonly body: string;
  readonly kind?: CommentKind;
  /** Already validated agent signature. */
  readonly signature?: string;
}

export interface AddCheckpointInput {
  readonly cardKey: string;
  readonly author: string;
  readonly actorIdentity: string;
  /** Already validated content (see validateCheckpointDraft). */
  readonly content: CheckpointContent;
  /** Already validated agent signature. */
  readonly signature?: string;
}

export type DependencyAction = "add" | "remove";

export interface ChangeDependencyInput {
  readonly cardKey: string;
  readonly dependsOnKey: string;
  readonly action: DependencyAction;
  readonly actorIdentity: string;
}

export interface AddLinkInput {
  readonly cardKey: string;
  readonly actorIdentity: string;
  readonly kind: LinkKind;
  readonly url: string;
  readonly label?: string;
}

export interface TransferCardInput {
  readonly cardKey: string;
  readonly expectedCurrentOwner: string;
  readonly targetOwner: string;
  readonly expectedVersion?: number;
}

/**
 * One card in a list: what is needed to choose it, not its text (FR-04).
 * Optional fields are left out when the card has no value for them.
 */
export interface CardListRow {
  readonly key: string;
  readonly title: string;
  readonly type: CardType;
  /** Null when the card's column has no stage; nativeColumn then names the column. */
  readonly stage: CanonicalStage | null;
  readonly nativeColumn?: string;
  /** Null when the native board has no priority set for the card. */
  readonly priority: number | null;
  readonly assignee?: string;
  readonly labels?: readonly string[];
  readonly parentKey?: string;
  readonly dependencies?: readonly string[];
  readonly startDate?: string;
  readonly dueDate?: string;
  readonly updatedAt: string;
  readonly providerWarnings?: readonly BoardWarning[];
}

export interface ListCardsResult {
  readonly board: BoardIdentity;
  readonly ownershipBoundary: string;
  readonly cards: readonly CardListRow[];
  readonly limit: number;
  readonly offset: number;
  readonly total: number;
  /** Offset that continues the list, or null when no card was left out. */
  readonly nextOffset: number | null;
  /** Problems of the board itself; left out when there are none. */
  readonly warnings?: readonly BoardWarning[];
}

export interface ShowCardResult {
  readonly board: BoardIdentity;
  readonly ownershipBoundary: string;
  readonly card: CardDetail;
}

export interface CardMutationResult {
  readonly board: BoardIdentity;
  readonly ownershipBoundary: string;
  readonly card: CardRecord;
  readonly warnings: readonly BoardWarning[];
}

export interface CommentMutationResult {
  readonly board: BoardIdentity;
  readonly cardKey: string;
  readonly comment: CardComment;
  readonly warnings: readonly BoardWarning[];
}

export interface CheckpointMutationResult {
  readonly board: BoardIdentity;
  readonly cardKey: string;
  readonly checkpoint: CheckpointRecord;
  readonly note: string;
  readonly warnings: readonly BoardWarning[];
}

export interface DependencyChange {
  readonly card: CardRecord;
  /** False when the request was already satisfied (repeat add or absent removal). */
  readonly changed: boolean;
}

export interface DependencyMutationResult {
  readonly board: BoardIdentity;
  readonly ownershipBoundary: string;
  readonly action: DependencyAction;
  readonly dependsOnKey: string;
  readonly changed: boolean;
  readonly card: CardRecord;
  readonly warnings: readonly BoardWarning[];
}

export interface LinkMutationResult {
  readonly board: BoardIdentity;
  readonly cardKey: string;
  readonly link: CardLink;
  readonly warnings: readonly BoardWarning[];
}

export interface TransferMutationResult {
  readonly board: BoardIdentity;
  readonly ownershipBoundary: string;
  readonly card: CardRecord;
  readonly previousOwner: string;
  readonly newOwner: string;
  readonly warnings: readonly BoardWarning[];
}
