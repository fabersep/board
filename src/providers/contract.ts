import type {
  AccessMode,
  AddCheckpointInput,
  AddCommentInput,
  AddLinkInput,
  ChangeDependencyInput,
  CheckpointRecord,
  DependencyChange,
  CardComment,
  CardDetail,
  CardPage,
  CardLink,
  CardRecord,
  CreateCardInput,
  EditCardInput,
  ListCardsFilter,
  MoveCardInput,
  ProviderCapabilities,
  ProviderHealthReport,
  ProviderKind,
  ProjectSummary,
  StageMapping,
  StarterProjectResult,
  TransferCardInput,
} from "../domain/types.js";

/**
 * Provider boundary for @fabersep/board (FR-02, FR-03, FR-08, ARCH-01).
 *
 * Every board backend (Local SQLite, Vikunja, and future providers) implements
 * this contract. Card operations in subsequent cards extend this boundary
 * without leaking provider-specific payloads into domain or CLI layers (API-05).
 */

export interface BoardProvider {
  readonly kind: ProviderKind;
  readonly displayName: string;

  /**
   * Declare native, preserved fallback, or unsupported capabilities (FR-02).
   */
  getCapabilities(): ProviderCapabilities;

  /**
   * Return the effective access level permitted by the underlying backend or credential (FR-05, AC-109).
   */
  getEffectiveAccess(): Promise<AccessMode>;

  /**
   * Idempotently initialize storage and ensure the starter project exists (FR-03, AC-89, AC-110).
   */
  ensureStarterProject(projectKey: string, projectName?: string): Promise<StarterProjectResult>;

  /**
   * Read a single project summary without mutating backend state (ARCH-03).
   */
  getProject(projectKey: string): Promise<ProjectSummary | null>;

  /**
   * List available projects (bounded by limit, DATA-03).
   */
  listProjects(limit?: number): Promise<readonly ProjectSummary[]>;

  /**
   * List one page of cards matching provider-neutral filters, with the total match count, normalized into canonical stages and fields (FR-01, FR-04, AC-01).
   */
  listCards(filter: ListCardsFilter, stageMapping: StageMapping): Promise<CardPage>;

  /**
   * Read a single card by stable key including comments and typed links (FR-01, FR-04, AC-02).
   */
  showCard(cardKey: string, stageMapping: StageMapping): Promise<CardDetail | null>;

  /**
   * Create a new card and return the normalized record with its assigned stable key (FR-01, FR-04).
   */
  addCard(input: CreateCardInput, stageMapping: StageMapping): Promise<CardRecord>;

  /**
   * Update mutable descriptive/scheduling fields on a card with ownership and version checks (FR-04, FR-06, AC-10).
   */
  editCard(input: EditCardInput, stageMapping: StageMapping): Promise<CardRecord>;

  /**
   * Move a card to a mapped canonical stage, enforcing ownership, dependency, and start rules (FR-01, FR-06, AC-03, AC-04, AC-33).
   */
  moveCard(input: MoveCardInput): Promise<CardRecord>;

  /**
   * Append a comment to a card after verifying active ownership (FR-04, FR-06, AC-69, AC-120).
   */
  addComment(input: AddCommentInput): Promise<CardComment>;

  /**
   * Append a validated checkpoint atomically; never changes stage, access or assignment (FR-10, AC-58, AC-63, AC-64).
   */
  addCheckpoint(input: AddCheckpointInput): Promise<CheckpointRecord>;

  /**
   * Idempotently add or remove a same-project dependency, rejecting missing tasks, self-links and cycles (FR-04, AC-71, AC-82).
   */
  changeDependency(input: ChangeDependencyInput, stageMapping: StageMapping): Promise<DependencyChange>;

  /**
   * Attach a typed link to a card after verifying active ownership (FR-04, FR-06).
   */
  addLink(input: AddLinkInput): Promise<CardLink>;

  /**
   * Transfer active ownership after rechecking current owner and optional version (FR-05, FR-06, AC-69, AC-123).
   */
  transferCard(input: TransferCardInput, stageMapping: StageMapping): Promise<CardRecord>;

  /**
   * Run non-mutating connectivity, credential, and readiness checks for `faber-board doctor` (AC-13).
   */
  checkHealth(stageMapping: StageMapping, projectKey?: string): Promise<ProviderHealthReport>;

  /**
   * Release open database handles or network resources (NODE-06).
   */
  close(): Promise<void>;
}
