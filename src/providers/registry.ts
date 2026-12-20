import type { ProviderCatalogEntry, ProviderKind } from "../domain/types.js";

/**
 * Qualified provider catalog for `faber-board init` (FR-03, AC-89, AC-91).
 * Only qualified installation or connection modes are offered.
 */

export const BACKUP_GUIDE_DOC_PATH = "docs/backups.md";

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
      "Single-machine private database; use the SQLite shell snapshot procedure in docs/backups.md for backups.",
      "Ownership follows the configured local profile identity.",
    ],
  },
  {
    kind: "vikunja",
    displayName: "Vikunja",
    description:
      "Self-hosted visual Kanban board. Connect an existing Vikunja project and Kanban view; managed local installation follows in a later v0.1 milestone.",
    defaultSelected: false,
    licenseName: "AGPL-3.0 (Vikunja upstream)",
    licenseUrl: "https://vikunja.io/",
    modes: [
      {
        mode: "connect",
        qualified: true,
      },
      {
        mode: "install-native",
        qualified: false,
        reason: "Automatic native Vikunja installation is not qualified in this milestone.",
      },
      {
        mode: "install-compose",
        qualified: false,
        reason: "Automatic Docker Compose Vikunja installation is not qualified in this milestone.",
      },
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
] as const;

export function getQualifiedProviders(): readonly ProviderCatalogEntry[] {
  return PROVIDER_CATALOG.filter((entry) => entry.modes.some((mode) => mode.qualified));
}

export function getProviderCatalogEntry(kind: ProviderKind): ProviderCatalogEntry | undefined {
  return PROVIDER_CATALOG.find((entry) => entry.kind === kind);
}
