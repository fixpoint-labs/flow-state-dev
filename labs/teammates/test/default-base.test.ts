/**
 * The base a run is cut from: the remote's default branch, never whatever the
 * checkout is on. With the person's checkout on a preview branch that merges
 * every run in flight, a run cut from the checked-out branch would carry all of them.
 */
import { execFileSync } from "node:child_process";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { defaultBase } from "../host.mts";

const git = (cwd: string, ...args: string[]) =>
  execFileSync("git", ["-c", "user.email=t@e.st", "-c", "user.name=t", ...args], { cwd, encoding: "utf8" }).trim();

describe("defaultBase", () => {
  it("names the remote's default branch while the checkout is on a preview branch", () => {
    const root = mkdtempSync(join(tmpdir(), "teammates-base-"));
    git(root, "init", "-q", "-b", "main", "origin");
    git(join(root, "origin"), "commit", "-q", "--allow-empty", "-m", "first");
    git(root, "clone", "-q", join(root, "origin"), "checkout");
    const checkout = join(root, "checkout");
    git(checkout, "switch", "-q", "--no-track", "-c", "preview/u");
    expect(defaultBase(checkout)).toBe("main");
  });

  it("is undefined, the checked-out branch, for a repository that names no default", () => {
    const repo = mkdtempSync(join(tmpdir(), "teammates-base-"));
    git(repo, "init", "-q", "-b", "trunk");
    git(repo, "commit", "-q", "--allow-empty", "-m", "first");
    expect(defaultBase(repo)).toBeUndefined();
  });
});
