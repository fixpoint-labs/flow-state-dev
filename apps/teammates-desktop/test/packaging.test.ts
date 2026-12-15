// FIX-3156 slice 3: the packaged app runs its own Node, pinned and checked, never the system's;
// the package declares the plugin pack's extension so the OS opens a pack with it; and without
// signing credentials it is ad-hoc signed.
import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import { builderConfig, checkNodeArchive, isAgentBinary, NODE_RELEASE, nodeArchiveName } from "../scripts/packaging.mts";
import { PLATFORMS } from "../src/platform";
import { serverCommand } from "../src/server-command";

const COMMAND_IN = (root: string) => `${root}/node_modules/@flow-state-dev/teammates/bin/teammates.mjs`;

describe("the Node and command the server runs on", () => {
  const base = { resources: "/Apps/Teammates.app/Contents/Resources", appRoot: "/src/apps/teammates-desktop", control: "", decisions: PLATFORMS.darwin };

  it("is the Node packaged with the app, whatever PATH or the environment says", () => {
    expect(serverCommand({ ...base, packaged: true, env: { TEAMMATES_DESKTOP_NODE: "/usr/bin/node", PATH: "/usr/bin" } })).toEqual({
      node: "/Apps/Teammates.app/Contents/Resources/node/bin/node",
      command: COMMAND_IN("/Apps/Teammates.app/Contents/Resources/teammates"),
    });
  });

  it("is the first node on PATH only in the goal's system-node control build", () => {
    expect(serverCommand({ ...base, packaged: true, control: "system-node", env: {} }).node).toBe("node");
  });

  it("is the checkout's own command run on the developer's Node, outside a package", () => {
    expect(serverCommand({ ...base, packaged: false, env: {} })).toEqual({ node: "node", command: COMMAND_IN("/src/apps/teammates-desktop") });
    expect(serverCommand({ ...base, packaged: false, env: { TEAMMATES_DESKTOP_NODE: "/opt/node24/bin/node" } }).node).toBe("/opt/node24/bin/node");
  });
});

describe("the Node release packaged with the app", () => {
  it("is pinned: one version, and a sha256 for every OS and architecture the app is packaged for", () => {
    expect(NODE_RELEASE.version).toMatch(/^v24\.\d+\.\d+$/);
    for (const target of ["darwin-arm64", "darwin-x64", "linux-x64", "linux-arm64"]) expect(NODE_RELEASE.sha256[target]).toMatch(/^[0-9a-f]{64}$/);
    expect(nodeArchiveName("darwin", "arm64")).toBe(`node-${NODE_RELEASE.version}-darwin-arm64.tar.gz`);
  });

  it("is refused when the download's bytes aren't the pinned ones, and for a target with no pin", () => {
    const bytes = new TextEncoder().encode("not node");
    expect(() => checkNodeArchive(bytes, "darwin", "arm64")).toThrow(/doesn't match the pinned sha256/);
    expect(() => checkNodeArchive(bytes, "linux", "ia32")).toThrow(/no pinned Node for linux-ia32/);
    const sha = createHash("sha256").update(bytes).digest("hex");
    expect(() => checkNodeArchive(bytes, "darwin", "arm64", { version: "v24.0.0", modules: "137", sha256: { "darwin-arm64": sha } })).not.toThrow();
  });
});

describe("what is installed with Teammates", () => {
  // The spec: the app never bundles the coding agents' binaries (about 400 MB each); an agent
  // that isn't installed says so on the harness pill. They arrive as their SDKs' optional,
  // per-platform packages, and only those go: esbuild's own per-platform binary stays.
  it("drops the coding agents' per-platform binaries and keeps everything else", () => {
    for (const name of ["@openai/codex-darwin-arm64", "@openai/codex-linux-x64", "@anthropic-ai/claude-agent-sdk-darwin-x64", "@anthropic-ai/claude-agent-sdk-linux-x64-musl"]) expect(isAgentBinary(name)).toBe(true);
    for (const name of ["@openai/codex", "@openai/codex-sdk", "@anthropic-ai/claude-agent-sdk", "@anthropic-ai/sdk", "@esbuild/darwin-arm64", "@cursor/sdk-linux-x64", "better-sqlite3"]) expect(isAgentBinary(name)).toBe(false);
  });
});

describe("the package", () => {
  it("declares the plugin pack's extension, so a double-click or a Dock drop opens it with Teammates", () => {
    const config = builderConfig();
    expect(config.fileAssociations).toEqual([expect.objectContaining({ ext: "fsd-plugin", role: "Viewer" })]);
  });

  it("carries the bundled Node and Teammates in its resources, and no coding agent binaries", () => {
    const config = builderConfig();
    expect(config.extraResources).toEqual([{ from: "build/bundle", to: "." }]);
    expect(config.files).toEqual(["dist/**", "pages/**", "package.json"]);
  });

  it("is ad-hoc signed: no Developer ID, so nothing to notarize", () => {
    const config = builderConfig();
    expect(config.mac).toMatchObject({ identity: "-", notarize: false });
  });
});
