import type { ProvisioningMethod } from "./types.js";

/**
 * Installation methods shipped in this release. The native executable and Docker
 * Compose methods are added by their own qualification work; until then none are
 * registered and setup offers only SQLite and existing-server connections.
 */
export function getInstallMethods(): readonly ProvisioningMethod[] {
  return [];
}
