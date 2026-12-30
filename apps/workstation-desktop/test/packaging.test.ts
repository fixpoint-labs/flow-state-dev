// FIX-3156 slice 3: the packaged app runs its own Node, pinned and checked, never the system's;
// the package declares the plugin pack's extension so the OS opens a pack with it; and without
// signing credentials it is ad-hoc signed.
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it, onTestFinished } from "vitest";
import { applyPublishConfig, builderConfig, carriesNothingAtRunTime, checkNodeArchive, goalDistArgs, isLeftOut, lockedPackages, NODE_RELEASE, nodeArchiveName, pruneFiles, prunePackages, stagedPackages, unlockedPackages } from "../scripts/packaging.mts";
import { PLATFORMS } from "../src/platform";
import { nodeFirstOnPath, serverCommand } from "../src/server-command";
import { launchEnv } from "../src/server";

const COMMAND_IN = (root: string) => `${root}/node_modules/@flow-state-dev/workstation/bin/flow-state.mjs`;

describe("the Node and command the server runs on", () => {
  const base = { resources: "/Apps/Workstation.app/Contents/Resources", appRoot: "/src/apps/workstation-desktop", control: "", decisions: PLATFORMS.darwin };

  it("is the Node packaged with the app, whatever PATH or the environment says", () => {
    expect(serverCommand({ ...base, packaged: true, env: { WORKSTATION_DESKTOP_NODE: "/usr/bin/node", PATH: "/usr/bin" } })).toEqual({
      node: "/Apps/Workstation.app/Contents/Resources/node/bin/node",
      command: "/Apps/Workstation.app/Contents/Resources/workstation/bin/flow-state.mjs",
    });
  });

  it("is the first node on PATH only in the goal's system-node control build", () => {
    expect(serverCommand({ ...base, packaged: true, control: "system-node", env: {} }).node).toBe("node");
  });

  it("is the checkout's own command run on the developer's Node, outside a package", () => {
    expect(serverCommand({ ...base, packaged: false, env: {} })).toEqual({ node: "node", command: COMMAND_IN("/src/apps/workstation-desktop") });
    expect(serverCommand({ ...base, packaged: false, env: { WORKSTATION_DESKTOP_NODE: "/opt/node24/bin/node" } }).node).toBe("/opt/node24/bin/node");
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

describe("what is installed with Workstation", () => {
  // The spec: the app never bundles the coding agents' binaries (about 400 MB each); an agent
  // that isn't installed says so on the harness pill. They arrive as their SDKs' optional,
  // per-platform packages, and only those go: esbuild's own per-platform binary stays. The test
  // runner goes too: it is an optional peer of packages Workstation runs on, and no user needs it.
  it("drops the coding agents' per-platform binaries and the test runner, and keeps everything else", () => {
    for (const name of ["@openai/codex-darwin-arm64", "@openai/codex-linux-x64", "@anthropic-ai/claude-agent-sdk-darwin-x64", "@anthropic-ai/claude-agent-sdk-linux-x64-musl", "vitest"]) expect(isLeftOut(name)).toBe(true);
    for (const name of ["@openai/codex", "@openai/codex-sdk", "@anthropic-ai/claude-agent-sdk", "@anthropic-ai/sdk", "@esbuild/darwin-arm64", "@cursor/sdk-linux-x64", "better-sqlite3"]) expect(isLeftOut(name)).toBe(false);
  });
});

describe("the package", () => {
  it("declares the plugin pack's extension, so a double-click or a Dock drop opens it with Workstation", () => {
    const config = builderConfig();
    expect(config.fileAssociations).toEqual([expect.objectContaining({ ext: "fsd-plugin", role: "Viewer" })]);
  });

  it("carries the bundled Node and Workstation in its resources, and no coding agent binaries", () => {
    const config = builderConfig();
    expect(config.extraResources).toEqual([{ from: "build/bundle", to: "." }]);
    expect(config.files).toEqual(["dist/**", "pages/**", "package.json"]);
  });

  it("is ad-hoc signed: no Developer ID, so nothing to notarize", () => {
    const config = builderConfig();
    expect(config.mac).toMatchObject({ identity: "-", notarize: false });
  });
});

describe("the server's PATH", () => {
  // macOS adds where Homebrew installs to the server's PATH, and a system Node can live there: the
  // bundled Node's folder goes first, so any `node` the server or its children run is the bundled one.
  it("starts with the bundled Node's folder in the packaged app, then the person's, then the OS's tool folders", () => {
    const first = nodeFirstOnPath({ node: "/Apps/Workstation.app/Contents/Resources/node/bin/node" }, true);
    expect(first).toEqual(["/Apps/Workstation.app/Contents/Resources/node/bin"]);
    expect(launchEnv({ PATH: "/usr/bin:/bin" }, ["/opt/homebrew/bin", "/usr/local/bin"], ":", first).PATH).toBe("/Apps/Workstation.app/Contents/Resources/node/bin:/usr/bin:/bin:/opt/homebrew/bin:/usr/local/bin");
  });

  it("puts nothing first outside a package, or in the system-node control build (whose `node` is the PATH's)", () => {
    expect(nodeFirstOnPath({ node: "/opt/node24/bin/node" }, false)).toEqual([]);
    expect(nodeFirstOnPath({ node: "node" }, true)).toEqual([]);
  });
});

describe("what the goal packages", () => {
  // A plain self-check stages Workstation afresh, so it never passes on a stale copy; only a control
  // build, made after that fresh staging in the same run, reuses it.
  it("stages afresh for the app, and reuses the staging only for a control build", () => {
    expect(goalDistArgs({ control: "", staged: true })).toEqual(["--dir"]);
    expect(goalDistArgs({ control: "leave-host", staged: true })).toEqual(["--dir", "--control", "leave-host", "--reuse-bundle"]);
    expect(goalDistArgs({ control: "leave-host", staged: false })).toEqual(["--dir", "--control", "leave-host"]);
  });
});

/** A package folder at `dir`, named `name` at `version`, with `extra` in its package.json. */
function pkg(dir: string, name: string, version: string, extra: Record<string, unknown> = {}): void {
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, "package.json"), JSON.stringify({ name, version, ...extra }));
}

const LOCK = `lockfileVersion: '9.0'

importers:

  .: {}

packages:

  '@anthropic-ai/claude-agent-sdk@0.3.316':
    resolution: {integrity: sha512-x}

  '@openai/codex@0.164.0-linux-x64':
    resolution: {integrity: sha512-y}

  better-sqlite3@11.10.0:
    resolution: {integrity: sha512-z}

snapshots:

  better-sqlite3@99.0.0: {}
`;

describe("what Workstation is staged from", () => {
  // The DMG carries what the lockfile and allowBuilds checked: every staged package's version is the
  // lockfile's (workspace packages aside), whatever layout the install wrote.
  it("reads the lockfile's packages, not its snapshots", () => {
    expect([...lockedPackages(LOCK)].sort()).toEqual(["@anthropic-ai/claude-agent-sdk@0.3.316", "@openai/codex@0.164.0-linux-x64", "better-sqlite3@11.10.0"]);
  });

  it("finds a staged package at a version the lockfile doesn't hold, in npm's layout and in pnpm's", () => {
    const npm = mkdtempSync(join(tmpdir(), "fsd-stage-npm-"));
    pkg(join(npm, "node_modules", "@anthropic-ai", "claude-agent-sdk"), "@anthropic-ai/claude-agent-sdk", "0.3.320");
    pkg(join(npm, "node_modules", "better-sqlite3"), "better-sqlite3", "11.10.0");
    pkg(join(npm, "node_modules", "@flow-state-dev", "app"), "@flow-state-dev/app", "0.0.0");
    expect(unlockedPackages(stagedPackages(npm), lockedPackages(LOCK), new Set(["@flow-state-dev/app"]))).toEqual(["@anthropic-ai/claude-agent-sdk@0.3.320"]);

    const pnpm = mkdtempSync(join(tmpdir(), "fsd-stage-pnpm-"));
    const store = join(pnpm, "node_modules", ".pnpm");
    pkg(join(store, "@anthropic-ai+claude-agent-sdk@0.3.316", "node_modules", "@anthropic-ai", "claude-agent-sdk"), "@anthropic-ai/claude-agent-sdk", "0.3.316");
    pkg(join(store, "better-sqlite3@11.10.0", "node_modules", "better-sqlite3"), "better-sqlite3", "11.10.0");
    mkdirSync(join(pnpm, "node_modules", "@anthropic-ai"), { recursive: true });
    symlinkSync(join(store, "@anthropic-ai+claude-agent-sdk@0.3.316", "node_modules", "@anthropic-ai", "claude-agent-sdk"), join(pnpm, "node_modules", "@anthropic-ai", "claude-agent-sdk"));
    expect(unlockedPackages(stagedPackages(pnpm), lockedPackages(LOCK), new Set())).toEqual([]);
  });

  /** A pnpm store under a new folder: `needs` names, for each package, the packages it links to; `app` is the root. */
  function pnpmTree(needs: Record<string, string[]>): { root: string; stored: () => string[] } {
    const root = mkdtempSync(join(tmpdir(), "fsd-stage-prune-"));
    onTestFinished(() => rmSync(root, { recursive: true, force: true }));
    const store = join(root, "node_modules", ".pnpm");
    const folder = (name: string) => join(store, `${name.replace("/", "+")}@1.0.0`, "node_modules");
    const link = (modules: string, name: string, to = name) => {
      mkdirSync(join(modules, name, ".."), { recursive: true });
      symlinkSync(join(folder(to), to), join(modules, name));
    };
    for (const name of Object.keys(needs)) if (name !== "app") pkg(join(folder(name), name), name, "1.0.0");
    for (const [name, links] of Object.entries(needs)) {
      for (const to of links) link(name === "app" ? join(root, "node_modules") : folder(name), to);
      // pnpm also links every package in the store's own `node_modules`.
      if (name !== "app") link(join(store, "node_modules"), name);
    }
    return { root, stored: () => stagedPackages(root).map(({ name }) => name).sort() };
  }

  it("drops a coding agent's binary package and every link to it", () => {
    const { root, stored } = pnpmTree({ app: ["@openai/codex-sdk"], "@openai/codex-sdk": ["@openai/codex"], "@openai/codex": ["@openai/codex-linux-x64"], "@openai/codex-linux-x64": [] });
    expect(prunePackages(root)).toEqual(["@openai/codex-linux-x64"]);
    expect(stored()).toEqual(["@openai/codex", "@openai/codex-sdk"]);
  });

  it("drops the test runner with everything only it needs, and keeps what the app needs too", () => {
    const { root, stored } = pnpmTree({ app: ["engine"], engine: ["vitest", "zod"], vitest: ["happy-dom", "debug"], "happy-dom": ["entities"], entities: [], debug: ["ms"], ms: [], zod: ["debug"] });
    expect(prunePackages(root)).toEqual(["vitest"]);
    expect(stored()).toEqual(["debug", "engine", "ms", "zod"]);
    expect(readdirSync(join(root, "node_modules", ".pnpm", "node_modules")).sort()).toEqual(["debug", "engine", "ms", "zod"]);
  });

  // pnpm deploy copies a workspace package with its development exports; packing applies its
  // publishConfig, and so does staging.
  it("gives each workspace package its published fields", () => {
    const root = mkdtempSync(join(tmpdir(), "fsd-stage-publish-"));
    const app = join(root, "node_modules", ".pnpm", "@flow-state-dev+app@file+app", "node_modules", "@flow-state-dev", "app");
    pkg(app, "@flow-state-dev/app", "0.0.0", { exports: { "./host": "./src/host/index.ts" }, publishConfig: { access: "public", exports: { "./host": "./dist/host/index.js" } } });
    pkg(root, "@flow-state-dev/workstation", "0.0.0", { bin: "./src/bin.ts", publishConfig: { bin: "./bin/flow-state.mjs" } });
    expect(applyPublishConfig(root)).toBe(2);
    expect(JSON.parse(readFileSync(join(app, "package.json"), "utf8")).exports).toEqual({ "./host": "./dist/host/index.js" });
    expect(JSON.parse(readFileSync(join(root, "package.json"), "utf8")).bin).toBe("./bin/flow-state.mjs");
  });
});

describe("files staging leaves out", () => {
  // Nothing in the app reads a source map or a type declaration at run time (there is no
  // TypeScript in the staging, and plugins are bundled by esbuild), and every file is one more for
  // the macOS signing pass to open: FIX-3268. Node refuses to run a dependency's own `.ts`.
  it("are source maps, type declarations and dependencies' TypeScript, and nothing that runs", () => {
    for (const file of ["dist/index.js.map", "lib/index.d.ts", "dist/esm/index.d.mts", "dist/cjs/index.d.cts", "x/y.d.ts.map", "node_modules/.pnpm/zod@4.6.7/node_modules/zod/src/index.ts", "node_modules/ui/src/button.tsx"]) expect(carriesNothingAtRunTime(file)).toBe(true);
    for (const file of ["dist/index.js", "src/index.ts", "dist/a.mjs", "lib/d.ts.js", "README.md", "workforce/org/WORKER.md", "node_modules/zod/index.js"]) expect(carriesNothingAtRunTime(file)).toBe(false);
  });

  // A dependency's link can lead anywhere on the machine that packages the app.
  it("are never outside the staging, whatever a dependency's link leads to", () => {
    const base = mkdtempSync(join(tmpdir(), "fsd-stage-files-"));
    onTestFinished(() => rmSync(base, { recursive: true, force: true }));
    const outside = join(base, "outside");
    const staged = join(base, "stage", "node_modules", "dep");
    for (const dir of [outside, staged]) {
      mkdirSync(dir, { recursive: true });
      for (const name of ["code.ts", "code.js"]) writeFileSync(join(dir, name), "");
    }
    symlinkSync(outside, join(staged, "out"));
    pruneFiles(join(base, "stage"));
    expect(readdirSync(staged).sort()).toEqual(["code.js", "out"]);
    expect(readdirSync(outside).sort()).toEqual(["code.js", "code.ts"]);
  });
});

describe("the macOS signing pass", () => {
  // It asks every file in the app whether it is a binary. Unpatched, @electron/osx-sign opens them
  // all at once and follows pnpm's links, so 16,000 files became 70,000 open ones: FIX-3356.
  it("reads one file at a time and doesn't follow links", () => {
    const app = mkdtempSync(join(tmpdir(), "workstation-desktop-sign-"));
    onTestFinished(() => rmSync(app, { recursive: true, force: true }));
    mkdirSync(join(app, "real"));
    for (let i = 0; i < 500; i++) writeFileSync(join(app, "real", `${i}.js`), "module.exports = 1;\n");
    writeFileSync(join(app, "real", "native.node"), new Uint8Array(64));
    symlinkSync(join(app, "real"), join(app, "linked"));
    const builder = createRequire(createRequire(import.meta.url).resolve("electron-builder"));
    const signer = createRequire(builder.resolve("app-builder-lib")).resolve("@electron/osx-sign");
    const walk = `require(process.argv[1]).walkAsync(process.argv[2]).then((found) => console.log(JSON.stringify(found)))`;
    const found = execFileSync("sh", ["-c", 'ulimit -n 64; exec "$0" "$@"', process.execPath, "-e", walk, signer, app], { encoding: "utf8" });
    expect(JSON.parse(found)).toEqual([join(app, "real", "native.node")]);
  });
});
