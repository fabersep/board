import { NativeVikunjaMethod } from "./native.js";
import type { ProvisioningMethod } from "./types.js";

/**
 * Installation methods shipped in this release. Each method decides per platform
 * whether it is qualified; unqualified pairs stay hidden from setup (AC-132).
 * The Docker Compose method is added by its own qualification work.
 */
export function getInstallMethods(): readonly ProvisioningMethod[] {
  return [new NativeVikunjaMethod()];
}
