/**
 * Local provisioning contracts (FR-12).
 *
 * The shared orchestrator owns preflight, confirmation, private credentials, the
 * first-account and project bootstrap, readiness, resource tracking and recovery.
 * Each installation method (native executable, Docker Compose) implements only the
 * steps that differ, so methods can land and be qualified independently.
 */

export type InstallMode = "install-native" | "install-compose";

export interface MethodQualification {
  readonly mode: InstallMode;
  /** The shipped plan qualified this method on this platform with a full round trip. */
  readonly qualified: boolean;
  /** First access (account and scoped token) works without manual steps (AC-108). */
  readonly automaticFirstAccess: boolean;
  readonly reason?: string;
}

export interface MethodPreflight {
  readonly available: boolean;
  readonly reason?: string;
}

export interface InstallPlanDetails {
  readonly upstream: string;
  readonly version: string;
  readonly artifact: string;
  readonly licenseName: string;
  readonly licenseUrl: string;
  readonly downloads: readonly string[];
  readonly services: readonly string[];
  readonly storage: readonly string[];
  readonly networkExposure: string;
  readonly stopProcedure: string;
  readonly startProcedure: string;
}

/** What identifies a managed instance beyond a PID or port (FR-12 lifecycle). */
export interface ManagedIdentity {
  readonly kind: "process" | "container";
  /** Executable path or container id. */
  readonly ref: string;
  /** Process start time or container creation time. */
  readonly startedAt: string;
  readonly configPath: string;
  readonly pid?: number;
}

export type IdentityStatus =
  | { readonly state: "absent" }
  | { readonly state: "owned-running"; readonly identity: ManagedIdentity }
  | { readonly state: "owned-stopped" }
  | { readonly state: "ambiguous"; readonly reason: string };

export interface ProvisioningContext {
  readonly profileName: string;
  /** Private directory holding this instance's binary/config/database/attachments. */
  readonly instanceDir: string;
  readonly port: number;
  readonly baseUrl: string;
  readonly platform: string;
}

export interface StorageLocations {
  readonly database: string;
  readonly attachments: string;
}

export interface ProvisioningMethod {
  readonly mode: InstallMode;
  readonly displayName: string;
  qualification(platform: string): MethodQualification;
  /** Read-only runtime checks (engine running, local context, archive available). */
  preflight(ctx: ProvisioningContext): Promise<MethodPreflight>;
  describe(ctx: ProvisioningContext): InstallPlanDetails;
  /** Download, verify and configure into the instance directory. Must be idempotent. */
  prepare(ctx: ProvisioningContext): Promise<void>;
  /** Create the first private account from the 0600 login file; never pass the password in argv. */
  createFirstAccount(ctx: ProvisioningContext, loginFile: string): Promise<void>;
  /** `onStarted` receives the identity as soon as it is known, before readiness is awaited. */
  start(ctx: ProvisioningContext, onStarted?: (identity: ManagedIdentity) => Promise<void>): Promise<ManagedIdentity>;
  identify(ctx: ProvisioningContext, recorded: ManagedIdentity | null): Promise<IdentityStatus>;
  storage(ctx: ProvisioningContext): StorageLocations;
}
