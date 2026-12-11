// FIX-3177: epic FIX-3165 ER-1 and ER-4.
/**
 * The folder's names are spelled in one place. No package's own source spells
 * the old folder `.fsdev`, nor builds a `.flow-state` path by hand: each
 * imports the names from `@flow-state-dev/core/flow-state-dir`, and only that
 * module and `@flow-state-dev/app`'s `resolveScopes` and `dataDir` join them.
 * A second spelling is how one app's data ends up in two folders, or how a
 * writer keeps writing the folder `.flow-state/` replaced.
 *
 * Reads the tracked source under `packages/`, tests and fixtures left out
 * (they plant the old folder on purpose). Comments are left out of the
 * `.flow-state` rule, which is about paths built in code; the `.fsdev` rule
 * reads comments too, so no doc points a reader at the old folder.
 */
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { describe, expect, it } from "vitest";

const ROOT = resolve(import.meta.dirname, "../../..");

/** The old folder, as a path segment: not `.fsdev.config`, `.fsdev-keep` or `fsdevConfig`. */
const OLD = /(?<![.\w])\.fsdev(?![\w.-])/;
/** `.flow-state` as a quoted path or the start of one, in code. */
const HAND_BUILT = /["'`/]\.flow-state(?=[/"'`])/;

/** The only files that may spell the old folder: the names module, which refuses it by name. */
const OLD_ALLOWED = new Set(["packages/core/src/flow-state-dir.ts"]);
/**
 * The only files that may join the folder's names: the names module, and
 * `resolveScopes`/`dataDir`. Plus a tool config Node loads itself, which can't
 * import core's source (its relative imports resolve only through a bundler)
 * and names the folder to leave it unwatched, never to write it.
 */
const BUILD_ALLOWED = new Set(["packages/core/src/flow-state-dir.ts", "packages/app/src/scopes.ts", "packages/shift-manager/vite.config.ts"]);

/** Tracked, non-test source files under `packages/`. */
function sources(): string[] {
  const listed = execFileSync("git", ["ls-files", "packages"], { cwd: ROOT, encoding: "utf8" }).split("\n");
  return listed.filter(
    (file) =>
      /\.(ts|tsx|mts|cts|js|mjs)$/.test(file) &&
      !/(^|\/)(test|tests|__tests__|fixtures|e2e|dist)\//.test(file) &&
      !/\.(test|spec)\.[cm]?[jt]sx?$/.test(file),
  );
}

/** `text` with its comments blanked, line numbers kept. Good enough for source this repository writes. */
function withoutComments(text: string): string {
  return text.replace(/\/\*[\s\S]*?\*\//g, (block) => block.replace(/[^\n]/g, " ")).replace(/(^|[^:"'`\\])\/\/.*$/gm, "$1");
}

/** Every line in `files` that breaks a rule, as `path:line: text`. */
export function spellingViolations(files: readonly { path: string; text: string }[]): string[] {
  const found: string[] = [];
  for (const { path, text } of files) {
    const code = withoutComments(text).split("\n");
    text.split("\n").forEach((line, index) => {
      if (!OLD_ALLOWED.has(path) && OLD.test(line)) found.push(`${path}:${index + 1}: old folder: ${line.trim()}`);
      if (!BUILD_ALLOWED.has(path) && HAND_BUILT.test(code[index] ?? "")) found.push(`${path}:${index + 1}: hand-built path: ${line.trim()}`);
    });
  }
  return found;
}

describe("the .flow-state folder's names (ER-1) and the old folder (ER-4)", () => {
  it("are spelled only where the names live", () => {
    const files = sources().map((path) => ({ path, text: readFileSync(join(ROOT, path), "utf8") }));
    expect(files.length).toBeGreaterThan(100);
    expect(spellingViolations(files)).toEqual([]);
  });

  // The check reaches what it covers: each kind of violation, planted, is found.
  it("finds a planted old folder, and a planted hand-built path, but not a name or a comment", () => {
    const planted = [
      { path: "packages/engine/src/x.ts", text: 'const a = path.join(cwd, ".fsdev", "blobs");' },
      { path: "packages/tools/src/y.ts", text: "const b = `${root}/.flow-state/data/app`;" },
      { path: "packages/tools/src/z.ts", text: '// lives in `.flow-state/data/<app>/`\nconst c = join(root, FLOW_STATE_DIR); const d = ".flow-state-keep";\nimport x from "./fsd.fsdev.config.mts";' },
    ];
    expect(spellingViolations(planted)).toEqual([
      'packages/engine/src/x.ts:1: old folder: const a = path.join(cwd, ".fsdev", "blobs");',
      "packages/tools/src/y.ts:1: hand-built path: const b = `${root}/.flow-state/data/app`;",
    ]);
  });
});

describe("oldLayoutProblem", () => {
  it("names each old path a root holds, an app's own included, and a `*` segment matches one entry", async () => {
    const { mkdirSync, mkdtempSync, writeFileSync } = await import("node:fs");
    const { tmpdir } = await import("node:os");
    const { oldLayoutProblem } = await import("../src/flow-state-dir");
    const root = mkdtempSync(join(tmpdir(), "old-layout-"));
    const kits = ["kits", "*", "kit.json"].join("/");
    expect(oldLayoutProblem(root, ["notes.json", kits])).toBeUndefined();
    mkdirSync(join(root, "kits", "a"), { recursive: true });
    expect(oldLayoutProblem(root, [kits])).toBeUndefined();
    writeFileSync(join(root, "kits", "a", "kit.json"), "{}");
    mkdirSync(join(root, ".fsdev"));
    const problem = oldLayoutProblem(root, ["notes.json", kits]);
    expect(problem).toContain(join(root, ".fsdev"));
    expect(problem).toContain(join(root, "kits", "a", "kit.json"));
    expect(problem).not.toContain("notes.json");
  });
});
