import { ComposeVikunjaMethod } from "./compose.js";
import { NativeVikunjaMethod } from "./native.js";
import type { ProvisioningMethod } from "./types.js";

/**
 * Installation methods shipped in this release. Each method is qualified per
 * platform on its own; unqualified pairs stay hidden from setup (AC-132).
 */
export function getInstallMethods(): readonly ProvisioningMethod[] {
  return [new NativeVikunjaMethod(), new ComposeVikunjaMethod()];
}
