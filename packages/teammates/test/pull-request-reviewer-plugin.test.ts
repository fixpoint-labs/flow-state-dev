// FIX-3353.
/**
 * The first-party `plugins/pull-request-reviewer` plugin, packed and added as someone who installs
 * Teammates adds it.
 *
 * Why it matters: adding the plugin is all a user does, so its committed bundle must be what its source
 * builds, load with nothing but the host's own libraries, and turn the Pull Request workstream on. Its
 * findings name lines, and the coding task edits the line named, so the model must be shown each
 * line's number rather than count it.
 */
import { execFileSync } from "node:child_process";
import { cpSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { addPlugin, checkPlugin, grantTrust, packPlugin, pluginKits, readEnables } from "@flow-state-dev/app/host";
import type { KitInstance } from "@flow-state-dev/core";
import type { PullRequestDiff, PullRequestReviewer } from "@flow-state-dev/workforce";
import { WORKSTREAM_FLOW } from "@flow-state-dev/workstreams";
import { openTeammates } from "../host.mts";

const PLUGIN = resolve(import.meta.dirname, "../../../plugins/pull-request-reviewer");
/** esbuild names each file it bundled by its path from the working folder. */
const withoutPaths = (source: string) => source.replace(/^\/\/ .*\/kit\/[^\n]+$/gm, "// <kit-file>");

const cleanups: Array<() => Promise<void> | void> = [];
afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
});

let root: string;
let copy: string;
let packed: Awaited<ReturnType<typeof packPlugin>>;
beforeEach(async () => {
  root = mkdtempSync(join(tmpdir(), "teammates-reviewer-"));
  const home = process.env.HOME;
  process.env.HOME = join(root, "home");
  cleanups.push(() => {
    process.env.HOME = home;
    rmSync(root, { recursive: true, force: true });
  });
  copy = join(root, "pull-request-reviewer");
  cpSync(PLUGIN, copy, { recursive: true, filter: (path) => !path.endsWith(".fsd-plugin") });
  packed = await packPlugin(copy, join(root, "out"));
});

/** The plugin's kit, added to a folder and loaded from its bundle. */
async function added(): Promise<{ kit: KitInstance; repo: string }> {
  const repo = join(root, "repo");
  execFileSync("git", ["init", "-q", repo]);
  await grantTrust(repo, []);
  expect(await addPlugin(packed.file, { workingRoot: repo, scope: "folder", principals: "single", allow: () => true })).toMatchObject({ added: true, name: "pull-request-reviewer" });
  const scope = join(repo, ".flow-state");
  const [loaded] = await pluginKits({ scopes: [{ path: scope, scope: "folder" }], trusted: (path) => path === scope, enables: readEnables, plugin: checkPlugin });
  return { kit: loaded!.kit({}) as KitInstance, repo };
}

describe("the pull request reviewer plugin", () => {
  it("commits the bundle and manifest its source packs to", () => {
    for (const file of ["package.json", "kit/bundle.mjs"]) expect(withoutPaths(readFileSync(join(PLUGIN, file), "utf8")), file).toBe(withoutPaths(readFileSync(join(copy, file), "utf8")));
    expect(execFileSync("tar", ["tzf", packed.file], { encoding: "utf8" }).trim().split("\n").sort()).toEqual(["README.md", "kit/bundle.mjs", "kit/index.ts", "package.json"]);
  });

  it("turns the Pull Request workstream on once added", async () => {
    const { kit, repo } = await added();
    const state = await openTeammates({ store: join(root, "teammates.sqlite"), model: "test/scripted", userId: "alice", workdir: repo, runsRoot: join(root, "runs"), scriptedHarnessStepMs: 50, kits: [kit] });
    cleanups.push(async () => (state as unknown as { dispose?: () => Promise<void> }).dispose?.());
    expect((await state.getRuntime()).registry.get(WORKSTREAM_FLOW)).toBeDefined();
  });

  it("shows the model each new line's number, and what was left out", async () => {
    const { kit } = await added();
    const contributes = kit.definition.contributes as unknown as (args: { config: object }) => Record<string, PullRequestReviewer[]>;
    const [judge] = contributes({ config: {} })["teammates.pullRequestReviewer"]!;
    const input: PullRequestDiff = {
      title: "Add totals",
      description: "",
      files: [{ path: "src/a.ts", status: "modified", previousPath: null, patch: "@@ -10,2 +10,3 @@ total\n one\n-two\n+TWO\n+three" }],
      omitted: ["huge.bin"],
    };
    const prompt = (judge!.config as unknown as { user: (diff: PullRequestDiff) => string }).user(input);
    expect(prompt).toContain("  10  one\n     -two\n  11 +TWO\n  12 +three");
    expect(prompt).toContain("huge.bin");
  });
});
