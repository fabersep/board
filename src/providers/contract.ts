import type {
  AccessMode,
  ProviderCapabilities,
  ProviderHealthReport,
  ProviderKind,
  ProjectSummary,
  StageMapping,
  StarterProjectResult,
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
   * Run non-mutating connectivity, credential, and readiness checks for `faber-board doctor` (AC-13).
   */
  checkHealth(stageMapping: StageMapping): Promise<ProviderHealthReport>;

  /**
   * Release open database handles or network resources (NODE-06).
   */
  close(): Promise<void>;
}
