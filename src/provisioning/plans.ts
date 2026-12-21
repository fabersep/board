import type { InstallMode, MethodQualification } from "./types.js";

/**
 * Shipped, reviewed installation plan for the pinned Vikunja release (FR-12).
 *
 * Digests come from the bootstrap qualification (docs/research/2026-12-19-vikunja-bootstrap-qualification.md).
 * A method/platform pair is offered only after its own end-to-end Board qualification
 * (AC-132). Until then every pair stays unqualified and is hidden from setup.
 */

export interface NativeArtifact {
  readonly asset: string;
  readonly binary: string;
  readonly url: string;
  readonly sha256: string;
  /** Digest of the extracted executable, checked again before every launch. Required to qualify. */
  readonly binarySha256?: string;
}

export const VIKUNJA_RELEASE = {
  version: "v2.9.1",
  upstream: "https://github.com/go-vikunja/vikunja/releases/tag/v2.9.1",
  licenseName: "AGPL-3.0-or-later",
  licenseUrl: "https://github.com/go-vikunja/vikunja/blob/main/LICENSE",
  native: {
    "darwin-arm64": {
      asset: "vikunja-v2.9.1-darwin-10.15-arm64-full.zip",
      binary: "vikunja-v2.9.1-darwin-10.15-arm64",
      url: "https://dl.vikunja.io/vikunja/v2.9.1/vikunja-v2.9.1-darwin-10.15-arm64-full.zip",
      sha256: "aa302b789287f99466001a611d7280486f5670092920c40ba8f04f4702d0be35",
      binarySha256: "e8e17befed086c419994f8fdf2999bfa401dc7e951f84d14f5e31d8818d83e0f",
    },
    "darwin-x64": {
      asset: "vikunja-v2.9.1-darwin-10.15-amd64-full.zip",
      binary: "vikunja-v2.9.1-darwin-10.15-amd64",
      url: "https://dl.vikunja.io/vikunja/v2.9.1/vikunja-v2.9.1-darwin-10.15-amd64-full.zip",
      sha256: "d949cb5f8b51d0f4173b96f82ee51d0c629752bb99a9338ba31972fa6459d4dd",
    },
    "linux-x64": {
      asset: "vikunja-v2.9.1-linux-amd64-full.zip",
      binary: "vikunja-v2.9.1-linux-amd64",
      url: "https://dl.vikunja.io/vikunja/v2.9.1/vikunja-v2.9.1-linux-amd64-full.zip",
      sha256: "9c937b7dc63fcf2edecd1ca5ef95cfa70655580e98228205e16c17f9f4019186",
    },
    "linux-arm64": {
      asset: "vikunja-v2.9.1-linux-arm64-full.zip",
      binary: "vikunja-v2.9.1-linux-arm64",
      url: "https://dl.vikunja.io/vikunja/v2.9.1/vikunja-v2.9.1-linux-arm64-full.zip",
      sha256: "de992579d02043d9500ea6b1b330fc2b2e63ee73646e683b2785e8bee25c7689",
    },
    "win32-x64": {
      asset: "vikunja-v2.9.1-windows-4.0-amd64.exe-full.zip",
      binary: "vikunja-v2.9.1-windows-4.0-amd64.exe",
      url: "https://dl.vikunja.io/vikunja/v2.9.1/vikunja-v2.9.1-windows-4.0-amd64.exe-full.zip",
      sha256: "900b92461d515d6259e3c9045820088c15be72a9e123bc8e2875551dcd4b22eb",
    },
    "win32-arm64": {
      asset: "vikunja-v2.9.1-windows-4.0-arm64.exe-full.zip",
      binary: "vikunja-v2.9.1-windows-4.0-arm64.exe",
      url: "https://dl.vikunja.io/vikunja/v2.9.1/vikunja-v2.9.1-windows-4.0-arm64.exe-full.zip",
      sha256: "a3cdb9dd6647b9ed0dbe0efd0ac8b1f9b7142b4ee29bae49b50c3589eb270c1b",
    },
  } as Readonly<Record<string, NativeArtifact>>,
  composeImage:
    "vikunja/vikunja:2.9.1@sha256:16a1048ae97df4a591b5f58e7481445c96a1fbc66bf63c0d76533259612f200a",
} as const;

/**
 * Board qualification per method and platform. Empty means nothing is offered yet;
 * a method card adds its platforms only after its disposable end-to-end run passes.
 */
export const QUALIFIED_PLATFORMS: Readonly<Record<InstallMode, readonly string[]>> = {
  // darwin-arm64: full native round trip passed (fresh download, digest check, PTY account,
  // detached service, restart with data, identity checks). Other platforms stay hidden.
  "install-native": ["darwin-arm64"],
  // darwin-arm64 host with a local Linux engine: full Compose round trip passed (pinned
  // image, first access, scoped token, restart with data, interruption, safe refusal).
  "install-compose": ["darwin-arm64"],
};

export function shippedQualification(mode: InstallMode, platform: string): MethodQualification {
  const qualified = QUALIFIED_PLATFORMS[mode].includes(platform);
  return {
    mode,
    qualified,
    // The bootstrap qualification showed first access works unattended for v2.9.1.
    automaticFirstAccess: true,
    ...(qualified ? {} : { reason: `${mode} is not qualified for ${platform} in this release.` }),
  };
}

export function currentPlatform(): string {
  return `${process.platform}-${process.arch}`;
}
