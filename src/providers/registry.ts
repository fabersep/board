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
      "Self-hosted visual Kanban board. Connection and managed local installation are delivered in subsequent v0.1 milestones.",
    defaultSelected: false,
    licenseName: "AGPL-3.0 (Vikunja upstream)",
    licenseUrl: "https://vikunja.io/",
    modes: [
      {
        mode: "connect",
        qualified: false,
        reason: "Existing Vikunja connection is not enabled in this bootstrap milestone.",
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
    prerequisites: ["Existing HTTPS Vikunja instance or qualified local installer"],
    limits: [
      "Not available until qualified in subsequent v0.1 implementation cards.",
    ],
  },
] as const;

export function getQualifiedProviders(): readonly ProviderCatalogEntry[] {
  return PROVIDER_CATALOG.filter((entry) => entry.modes.some((mode) => mode.qualified));
}

export function getProviderCatalogEntry(kind: ProviderKind): ProviderCatalogEntry | undefined {
  return PROVIDER_CATALOG.find((entry) => entry.kind === kind);
}
