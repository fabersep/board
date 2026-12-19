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

export type ProviderKind = "sqlite" | "vikunja";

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
  readonly credentialRef?: string;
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
  readonly priority: number;
  readonly labels: readonly string[];
  readonly dependencies: readonly string[];
  readonly startDate: string | null;
  readonly dueDate: string | null;
  readonly parentKey: string | null;
  readonly modelHint: string | null;
  readonly effortHint: string | null;
  readonly version: number;
  readonly createdAt: string;
  readonly updatedAt: string;
}

export interface CardDetail extends CardRecord {
  readonly comments: readonly CardComment[];
  readonly links: readonly CardLink[];
}

export interface ListCardsFilter {
  readonly projectKey: string;
  readonly stage?: CanonicalStage;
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

export interface ListCardsResult {
  readonly board: BoardIdentity;
  readonly ownershipBoundary: string;
  readonly cards: readonly CardRecord[];
  readonly limit: number;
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
