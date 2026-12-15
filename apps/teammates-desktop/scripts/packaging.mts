/**
 * What packaging needs to know, apart from doing it (`dist.mts`): the Node release the app carries,
 * pinned by version and sha256 per OS and architecture, and electron-builder's configuration.
 */
// FIX-3156 slice 3; Windows and Linux installers are FIX-3228.
import { createHash } from "node:crypto";
import { PLUGIN_PACK_EXTENSION } from "@flow-state-dev/app/host";

/** A pinned Node release: its version, its ABI (`process.versions.modules`), and each archive's sha256 by `<os>-<arch>`. */
export interface NodeRelease {
  readonly version: string;
  readonly modules: string;
  readonly sha256: Readonly<Record<string, string>>;
}

/**
 * The Node the app carries: Teammates' native SQLite is built for this ABI when it is installed,
 * so packaging runs on the same major. The sums are nodejs.org's SHASUMS256.txt for the release.
 */
export const NODE_RELEASE: NodeRelease = {
  version: "v24.23.0",
  modules: "137",
  sha256: {
    "darwin-arm64": "fceeebf57c1f4f18aa6aa92114e60e3a55fa8a31210fffac52a2886b24a957c6",
    "darwin-x64": "fea7684ed898b204119a840a8283e7062eb61c5a185c1965996d2ebfc36ef666",
    "linux-arm64": "bf65da170e4379961830989f2ae8e56cc537797ff836568da955ea66a267a7fd",
    "linux-x64": "87245483164e626bcc267117435d5642609c53df37a26cc51d9545cc9956b49a",
  },
};

/** The release archive's file name for `os` and `arch`, as nodejs.org names it. */
export const nodeArchiveName = (os: string, arch: string, release: NodeRelease = NODE_RELEASE) => `node-${release.version}-${os}-${arch}.tar.gz`;

/** @throws Error unless `bytes` are the pinned archive for `os`-`arch`. */
export function checkNodeArchive(bytes: Uint8Array, os: string, arch: string, release: NodeRelease = NODE_RELEASE): void {
  const pinned = release.sha256[`${os}-${arch}`];
  if (pinned === undefined) throw new Error(`There is no pinned Node for ${os}-${arch}.`);
  const sha = createHash("sha256").update(bytes).digest("hex");
  if (sha !== pinned) throw new Error(`${nodeArchiveName(os, arch, release)} doesn't match the pinned sha256 (${sha}, not ${pinned}).`);
}

/**
 * Whether the installed package `name` is a coding agent's own binary: Codex's and Claude Code's
 * per-platform optional packages (about 400 MB each). The app never carries them; an agent that
 * isn't installed says so on the harness pill.
 */
export const isAgentBinary = (name: string) => /^@openai\/codex-(darwin|linux|win32)-/.test(name) || /^@anthropic-ai\/claude-agent-sdk-(darwin|linux|win32)-/.test(name);

/**
 * electron-builder's configuration. The app's own code and pages go in the app; Teammates and the
 * Node it runs on go in its resources, staged in `build/bundle` (no coding agent binaries: an agent
 * that isn't installed says so on the harness pill). The pack's extension is a document type.
 */
export function builderConfig(options: { readonly version?: string } = {}) {
  return {
    appId: "com.fixpointlabs.teammates",
    productName: "Teammates",
    ...(options.version === undefined ? {} : { extraMetadata: { version: options.version } }),
    directories: { output: "release", buildResources: "build" },
    files: ["dist/**", "pages/**", "package.json"],
    // One entry: electron-builder drops a `node_modules` at the root of an entry's `from`, so
    // `teammates/node_modules` sits a level below it.
    extraResources: [{ from: "build/bundle", to: "." }],
    npmRebuild: false,
    fileAssociations: [{ ext: PLUGIN_PACK_EXTENSION.slice(1), name: "Teammates plugin", description: "A Teammates plugin pack", role: "Viewer", rank: "Owner" }],
    mac: {
      category: "public.app-category.productivity",
      minimumSystemVersion: "12.0",
      // Ad-hoc: no Developer ID, so no notarization, and no hardened runtime, which only
      // notarization asks for. The app opens after the first-open steps in its README.
      identity: "-",
      hardenedRuntime: false,
      notarize: false,
    },
    dmg: { artifactName: "Teammates-${version}-${arch}.${ext}" },
    linux: { executableName: "teammates" },
  };
}
