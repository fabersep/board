import type { ProviderCatalogEntry, ProviderKind, ProviderModeQualification } from "../domain/types.js";
import { getInstallMethods } from "../provisioning/methods.js";
import { currentPlatform, shippedQualification } from "../provisioning/plans.js";
import type { InstallMode } from "../provisioning/types.js";

/**
 * Qualified provider catalog for `faber-board init` (FR-03, AC-89, AC-91).
 * Only qualified installation or connection modes are offered.
 */

export const BACKUP_GUIDE_URL = "https://github.com/fabersep/board/blob/main/docs/backups.md";

/**
 * An installation mode is offered only when its method ships in this release and is
 * qualified on this platform with automatic first access (AC-108, AC-132).
 */
function installModeQualification(mode: InstallMode, platform = currentPlatform()): ProviderModeQualification {
  const method = getInstallMethods().find((m) => m.mode === mode);
  const q = method?.qualification(platform) ?? shippedQualification(mode, platform);
  const qualified = method !== undefined && q.qualified && q.automaticFirstAccess;
  return qualified
    ? { mode, qualified: true }
    : { mode, qualified: false, reason: q.reason ?? `${mode} is not available in this release.` };
}

export const PROVIDER_CATALOG: readonly ProviderCatalogEntry[] = [
  {
    kind: "sqlite",
    displayName: "Local SQLite",
    description:
      "Built-in private SQLite database using Node.js 24 embedded SQLite. Immediate local use with no server or Docker required.",
    defaultSelected: true,
    licenseName: "Apache-2.0 (@fabersep/board) + Public Domain (SQLite)",
    licenseUrl: "https://www.sqlite.org/copyright.html",
    modes: [
      {
        mode: "embedded",
        qualified: true,
      },
    ],
    prerequisites: ["Node.js 24 or newer (no server, Docker, or account required)"],
    limits: [
      `Single-machine private database; for backups, use the SQLite shell snapshot procedure in ${BACKUP_GUIDE_URL}.`,
      "Ownership follows the configured local profile identity.",
    ],
  },
  {
    kind: "vikunja",
    displayName: "Vikunja",
    description:
      "Self-hosted visual Kanban board. Connect an existing Vikunja project and Kanban view; install a managed local instance on a qualified platform.",
    defaultSelected: false,
    licenseName: "AGPL-3.0 (Vikunja upstream)",
    licenseUrl: "https://vikunja.io/",
    modes: [
      {
        mode: "connect",
        qualified: true,
      },
      installModeQualification("install-native"),
      installModeQualification("install-compose"),
    ],
    prerequisites: [
      "Existing Vikunja server over HTTPS (plain HTTP only on loopback)",
      "An existing project with a Kanban view, and an API token for your account",
    ],
    limits: [
      "Assignment and conflict checks are best-effort (no atomic assignment or conditional updates).",
      "Model, effort, epic type and typed links are kept in a visible faber-board block in the description.",
      "Back up the Vikunja database and attachments with the Vikunja procedure.",
    ],
  },
  {
    kind: "github",
    displayName: "GitHub Issues",
    description: "Issues of one existing private repository on github.com. No server to run; cards can be read in the browser.",
    defaultSelected: false,
    licenseName: "GitHub Terms of Service",
    licenseUrl: "https://docs.github.com/site-policy/github-terms/github-terms-of-service",
    modes: [{ mode: "connect", qualified: true }],
    prerequisites: ["An existing private repository with issues turned on", "A fine-grained token for that repository with the Issues permission"],
    limits: [
      "Assignment and conflict checks are best-effort (no atomic assignment or conditional updates).",
      "Dates, model, effort, epic type and typed links are kept in a visible faber-board block in the description.",
      "Everyone with access to the repository can read the cards.",
    ],
  },
] as const;

export function getQualifiedProviders(): readonly ProviderCatalogEntry[] {
  return PROVIDER_CATALOG.filter((entry) => entry.modes.some((mode) => mode.qualified));
}

export function getProviderCatalogEntry(kind: ProviderKind): ProviderCatalogEntry | undefined {
  return PROVIDER_CATALOG.find((entry) => entry.kind === kind);
}
