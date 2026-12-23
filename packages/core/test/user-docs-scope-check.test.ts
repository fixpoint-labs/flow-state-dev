import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  changedFiles as changedFilesUntyped,
  findBlocked as findBlockedUntyped,
  // @ts-expect-error — root check script, plain .mjs with no type declarations.
} from "../../../scripts/validate-user-docs-scope.mjs";
import { checkUpperPr } from "./stacked-pr-repo";

type Context = { branch?: string; labels?: string[] };
const findBlocked = findBlockedUntyped as (files: string[], ctx?: Context) => string[];
const changedFiles = changedFilesUntyped as (base: string, cwd: string) => string[];

const USER_DOCS = [
  "apps/docs/docs/state/overview.md",
  "apps/docs/guides/first-flow.mdx",
  "apps/docs/blog/2026-11-01-launch.md",
  "apps/docs/sidebars.ts",
  "apps/docs/sidebarsGuides.ts",
  "apps/docs/release-docs.json",
  "packages/core/README.md",
];

const NOT_USER_DOCS = [
  "apps/docs/src/components/Hero.tsx",
  "apps/docs/docusaurus.config.ts",
  "apps/docs/scripts/lint-brand.mjs",
  "packages/core/src/index.ts",
  "packages/core/docs/README.md",
  "docs/architecture/streaming.md",
  "docs/contributing/user-docs.md",
  "README.md",
  "labs/knowledge-hub/README.md",
];

describe("a normal PR", () => {
  it("is blocked on every user-doc path", () => {
    expect(findBlocked(USER_DOCS, { branch: "fix-123-thing" })).toEqual(USER_DOCS);
  });

  it("passes on internal docs, site code and source", () => {
    expect(findBlocked(NOT_USER_DOCS, { branch: "fix-123-thing" })).toEqual([]);
  });

  it("reports only the user-doc files in a mixed diff", () => {
    const files = ["packages/core/src/index.ts", "packages/core/README.md"];
    expect(findBlocked(files, { branch: "fix-123-thing" })).toEqual(["packages/core/README.md"]);
  });
});

describe("exemptions", () => {
  it("lets the release docs branch through", () => {
    expect(findBlocked(USER_DOCS, { branch: "release-docs/2026-11-05" })).toEqual([]);
  });

  it("lets a docs-fix PR through", () => {
    expect(findBlocked(USER_DOCS, { branch: "fix-typo", labels: ["docs-fix"] })).toEqual([]);
  });

  it("does not exempt a branch that only mentions release-docs", () => {
    expect(findBlocked(USER_DOCS, { branch: "feat/release-docs-skill" })).toEqual(USER_DOCS);
  });
});

describe("reading what a PR changes", () => {
  function git(cwd: string, ...args: string[]) {
    execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", ...args], { cwd, stdio: "pipe" });
  }

  it("still sees a page moved out of the docs", () => {
    const repo = mkdtempSync(join(tmpdir(), "user-docs-scope-"));
    try {
      git(repo, "init", "-q", "-b", "main");
      mkdirSync(join(repo, "apps/docs/docs"), { recursive: true });
      mkdirSync(join(repo, "docs/contributing"), { recursive: true });
      writeFileSync(join(repo, "apps/docs/docs/example.md"), "# Example\n\nA published page about sessions.\n");
      git(repo, "add", ".");
      git(repo, "commit", "-q", "-m", "base");

      git(repo, "switch", "-q", "-c", "feat/move");
      git(repo, "mv", "apps/docs/docs/example.md", "docs/contributing/example.md");
      git(repo, "commit", "-q", "-m", "move");

      expect(findBlocked(changedFiles("main", repo))).toEqual(["apps/docs/docs/example.md"]);
    } finally {
      rmSync(repo, { recursive: true, force: true });
    }
  });
});

describe("a PR stacked on another", () => {
  const lower = { "apps/docs/docs/lower.md": "# Lower\n" };

  it("does not answer for the pages the lower PR edits", () => {
    const upper = { "packages/core/src/index.ts": "export {};\n" };
    const { status, output } = checkUpperPr("validate-user-docs-scope.mjs", { lower, upper, title: "feat: upper" });
    expect(output).not.toContain("lower.md");
    expect(status).toBe(0);
  });

  it("still fails on a page it edits itself", () => {
    const upper = { "apps/docs/docs/upper.md": "# Upper\n" };
    const { status, output } = checkUpperPr("validate-user-docs-scope.mjs", { lower, upper, title: "feat: upper" });
    expect(status).toBe(1);
    expect(output).toContain("upper.md");
    expect(output).not.toContain("lower.md");
  });
});
