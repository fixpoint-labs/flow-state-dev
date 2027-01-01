// FIX-3551.
/**
 * The repository's own `plugins/`, which every Workstation run from a checkout installs and updates from
 * as committed. What each case guards:
 *
 * - **A change raises the version.** An installed copy is updated only to a higher version, so a
 *   plugin whose shipped files changed at the same version is an update nobody gets. Compared with
 *   the commit CI names for its event (`INVENTORY_BASE`), else the merge base with `origin/main`.
 * - **A kit's bundle is its source's.** `kit/bundle.mjs` is installed as committed, with no build, so
 *   one left behind runs the old code under the new version.
 */
import { execFileSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { gt } from "semver";
import { afterEach, beforeEach, expect, it } from "vitest";
import { offeredPlugins } from "../src/host/plugins/offered";
import { packPlugin, pluginFiles, shippedFiles } from "../src/host/plugins/pack";

const REPO = resolve(import.meta.dirname, "../../..");
// A hook's `GIT_DIR` would point these at another repository.
const ENV = Object.fromEntries(Object.entries(process.env).filter(([name]) => !name.startsWith("GIT_")));
const git = (repo: string, ...args: string[]) => execFileSync("git", ["-C", repo, ...args], { encoding: "utf8", env: ENV, stdio: ["ignore", "pipe", "pipe"] });

function baseOf(repo: string): string {
  if (process.env.INVENTORY_BASE) return process.env.INVENTORY_BASE;
  if (process.env.CI) throw new Error("CI passes INVENTORY_BASE for its event, and none was passed");
  return git(repo, "merge-base", "HEAD", "origin/main").trim();
}

/** Each plugin in `repo`'s `plugins/` whose shipped files differ from `base`'s at a version no higher, with one of them. */
async function notRaised(repo: string, base: string): Promise<string[]> {
  const found: string[] = [];
  for (const { name, dir, manifest } of await offeredPlugins(join(repo, "plugins"))) {
    const path = `plugins/${name}`;
    if (manifest === undefined || git(repo, "ls-tree", base, "--", `${path}/package.json`) === "") continue;
    const changed = git(repo, "diff", "--name-only", "--no-renames", base, "--", path).split("\n").filter(Boolean).map((file) => file.slice(path.length + 1));
    const ships = shippedFiles([...new Set([...(await pluginFiles(dir)), ...changed])], manifest);
    const file = changed.find((each) => ships.includes(each));
    const was = (JSON.parse(git(repo, "show", `${base}:${path}/package.json`)) as { version: string }).version;
    if (file !== undefined && !gt(manifest.version, was)) found.push(`${path} changed (${file}) and is still ${manifest.version}: raise "version" in its package.json, or nobody who installed it gets the change`);
  }
  return found;
}

/** Why the committed bundle of the plugin at `dir` isn't what its source builds, if it isn't. The path comments the bundler writes are left out. */
async function staleBundle(dir: string, work: string): Promise<string | undefined> {
  const bundle = join("kit", "bundle.mjs");
  if (!existsSync(join(dir, "kit"))) return undefined;
  const copy = join(work, "copy");
  rmSync(copy, { recursive: true, force: true });
  cpSync(dir, copy, { recursive: true });
  await packPlugin(copy, join(work, "out"));
  const code = (root: string) => (existsSync(join(root, bundle)) ? readFileSync(join(root, bundle), "utf8").replace(/^\/\/ .*$/gm, "") : "");
  return code(copy) === code(dir) ? undefined : `${dir}: kit/bundle.mjs isn't what its source builds: pack the plugin and commit it`;
}

let work: string;
beforeEach(() => void (work = mkdtempSync(join(tmpdir(), "fsd-plugins-folder-"))));
afterEach(() => rmSync(work, { recursive: true, force: true }));

it("holds no plugin changed without a higher version, and none with a bundle behind its source", async () => {
  expect(await notRaised(REPO, baseOf(REPO))).toEqual([]);
  const stale: string[] = [];
  for (const { dir } of await offeredPlugins(join(REPO, "plugins"))) {
    const why = await staleBundle(dir, work);
    if (why !== undefined) stale.push(why);
  }
  expect(stale).toEqual([]);
}, 120_000);

it("names a shipped file changed, added or deleted at the same or a lower version, and nothing else", async () => {
  const repo = join(work, "repo");
  const write = (file: string, text: string) => (mkdirSync(dirname(join(repo, file)), { recursive: true }), writeFileSync(join(repo, file), text));
  const plugin = (name: string, version: string) => write(`plugins/${name}/package.json`, JSON.stringify({ name, version, files: ["notes", "README.md"], peerDependencies: { "@flow-state-dev/core": ">=0.0.0" }, flowState: {} }));
  const commit = () => (git(repo, "add", "-A"), git(repo, "-c", "user.name=t", "-c", "user.email=t@example.invalid", "commit", "-q", "-m", "x"));
  mkdirSync(repo);
  git(repo, "init", "-q");
  const names = ["changed", "added", "deleted", "lowered", "raised", "test-only", "untouched"];
  for (const name of names) {
    plugin(name, "1.1.0");
    write(`plugins/${name}/notes/a.md`, "a");
    write(`plugins/${name}/test.ts`, "a");
  }
  commit();
  const base = git(repo, "rev-parse", "HEAD").trim();
  write("plugins/changed/notes/a.md", "b");
  write("plugins/added/notes/b.md", "b");
  rmSync(join(repo, "plugins/deleted/notes/a.md"));
  plugin("lowered", "1.0.9");
  plugin("raised", "1.1.1");
  write("plugins/raised/notes/a.md", "b");
  write("plugins/test-only/test.ts", "b");
  plugin("new", "1.0.0");
  commit();
  expect((await notRaised(repo, base)).map((line) => line.split(" ")[0])).toEqual(["plugins/added", "plugins/changed", "plugins/deleted", "plugins/lowered"]);
});

it("names a bundle its source has moved on from", async () => {
  const dir = join(work, "models-gallery");
  cpSync(join(REPO, "plugins/models-gallery"), dir, { recursive: true });
  const entry = join(dir, "kit/index.ts");
  writeFileSync(entry, readFileSync(entry, "utf8").replace('title: "Models Gallery"', 'title: "Renamed"'));
  expect(await staleBundle(dir, work)).toMatch(/isn't what its source builds/);
}, 60_000);
