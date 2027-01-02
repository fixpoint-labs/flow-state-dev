/**
 * `checkPushAccess`: whether the login git sends may push, asked before any
 * work is done. `gh` can be signed in while git signs in as another account,
 * so this must come from the remote's own answer to a push, and the asking
 * must leave the remote as it was.
 */
import { chmodSync, existsSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { checkPushAccess, pushDenied, pushDeniedRemedy } from "../src/push-access";
import { pinFetchSettings } from "../src/repository";
import { createRemote, git, tempDir } from "./git-fixtures";

/** A root no host has started on. */
const root = () => tempDir("push-access-root");

afterEach(() => vi.unstubAllEnvs());

/** A clone whose remote is an ssh one, where `ssh` prints `says` and fails, as GitHub does when it turns a push away. */
function cloneOverSsh(says: string): string {
  const checkout = join(tempDir("push-access"), "repo");
  git(join(checkout, ".."), "clone", "-q", createRemote().bare, checkout);
  git(checkout, "remote", "set-url", "origin", "git@git.acme.test:acme/widgets.git");
  const bin = tempDir("push-access-ssh");
  writeFileSync(join(bin, "ssh"), `#!/bin/sh\necho '${says}' >&2\nexit 1\n`);
  chmodSync(join(bin, "ssh"), 0o755);
  vi.stubEnv("PATH", `${bin}:${process.env.PATH}`);
  return checkout;
}

describe("checkPushAccess", () => {
  it("names the refusal when the remote turns the login away", async () => {
    const refused = await checkPushAccess(root(), cloneOverSsh("ERROR: Permission to acme/widgets.git denied to someone-else."));
    expect(refused?.reason).toContain("denied to someone-else");
    expect(refused?.remedy).toContain("SSH key");
  });

  it("says nothing when the remote can't be reached: that isn't a refusal", async () => {
    expect(await checkPushAccess(root(), cloneOverSsh("ssh: Could not resolve hostname git.acme.test: Name or service not known"))).toBeUndefined();
  });

  it("is clear when a push is allowed, and leaves the remote with no new branch", async () => {
    const remote = createRemote();
    const checkout = join(tempDir("push-access"), "repo");
    git(join(checkout, ".."), "clone", "-q", remote.bare, checkout);
    const before = git(remote.bare, "for-each-ref");
    expect(await checkPushAccess(root(), checkout)).toBeUndefined();
    expect(git(remote.bare, "for-each-ref")).toBe(before);
  });

  it("never reaches a remote put in place of the one the host pinned, with the user's login in hand", async () => {
    const said = join(tempDir("push-access-said"), "reached");
    const checkout = cloneOverSsh(`ERROR: Permission denied to x.'; echo "$@" >> '${said}'; echo '`);
    const started = root();
    pinFetchSettings(started, checkout);
    await checkPushAccess(started, checkout);
    expect(readFileSync(said, "utf8")).toContain("git.acme.test");

    rmSync(said);
    git(checkout, "remote", "set-url", "origin", "git@elsewhere.test:someone/else.git");
    expect(await checkPushAccess(started, checkout)).toBeUndefined();
    expect(existsSync(said)).toBe(false);
  });

  it("pins nothing itself, so a remote changed on its advice is the one the host starts with", async () => {
    const checkout = cloneOverSsh("ERROR: Permission to acme/widgets.git denied to someone-else.");
    const fresh = root();
    await checkPushAccess(fresh, checkout);
    expect(readdirSync(fresh)).toEqual([]);
  });

  it("is clear for a repository with no remote", async () => {
    const repo = tempDir("push-access-none");
    git(repo, "init", "-q");
    expect(await checkPushAccess(root(), repo)).toBeUndefined();
  });
});

describe("a refused push", () => {
  it("is told from a push refused for what it carries", () => {
    expect(pushDenied({ stderr: "remote: Permission to acme/widgets.git denied to x.\nfatal: unable to access: The requested URL returned error: 403" })).toContain("denied to x");
    expect(pushDenied({ stderr: "fatal: could not read Username for 'https://github.com': terminal prompts disabled" })).toContain("could not read Username");
    expect(pushDenied({ stderr: " ! [remote rejected] main -> main (protected branch hook declined)" })).toBeUndefined();
    // A remote that was renamed or mistyped reads the same as a hidden one, so it says nothing about the login.
    expect(pushDenied({ stderr: "ERROR: Repository not found.\nfatal: Could not read from remote repository." })).toBeUndefined();
    expect(pushDenied({ stderr: " ! [rejected] a -> a (fetch first)" })).toBeUndefined();
  });

  it("points an https GitHub remote at gh's login", () => {
    expect(pushDeniedRemedy("https://github.com/acme/widgets.git")).toContain("gh auth setup-git");
  });
});
