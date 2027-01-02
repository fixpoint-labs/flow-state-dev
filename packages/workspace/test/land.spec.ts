/**
 * Landing a run's accepted branch from a repository on this machine: push it
 * and open a pull request, or merge it into the person's checkout of its base.
 *
 * The person's repository is a real clone of a real bare upstream over
 * `file://`, listed in `localRepositories` with no remote allowed, as the
 * Workstation lab builds its host. `gh` is a script that logs what it was asked
 * and prints a pull request link. Every assertion reads git or that log, not
 * only what the host reports.
 */
import { pullRequestKey } from "@flow-state-dev/core/harness";
import { execFileSync } from "node:child_process";
import { chmodSync, existsSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { localWorkspaceHost, WorkspaceRefusedError } from "../src/local-host";
import { mergeInCheckout, programsOff, switchedBranch } from "../src/land";
import { hostGitText } from "../src/host-git";
import { createRemote, git, tempDir, type Remote } from "./git-fixtures";

const PR_URL = "https://github.com/acme/widgets/pull/42";
/** Pull request 5027's key, as a caller names the run's own pull requests (`LandTarget.ownPullRequests`). */
const OWN_5027 = pullRequestKey({ host: "github.com", owner: "acme", name: "widgets", number: 5027 });

let root: string;
let repo: string;
let upstream: Remote;
let ghLog: string;
let gh: string;

beforeEach(() => {
  root = tempDir("land-host");
  upstream = createRemote("marker A");
  repo = join(tempDir("land-person"), "repo");
  git(join(repo, ".."), "clone", "-q", upstream.url, repo);
  // The person's own identity, in their checkout: a merge commit is theirs, so the host never
  // supplies one, and a machine with no global git identity (CI) must not decide these tests.
  git(repo, "config", "user.name", "The Person");
  git(repo, "config", "user.email", "person@example.com");
  const bin = tempDir("land-gh");
  ghLog = join(bin, "gh.log");
  gh = join(bin, "gh");
  // `pr list` finds none open; `pr create` prints the link, as gh does.
  writeFileSync(
    gh,
    `#!/bin/sh\nprintf '%s\\n' "$*" >> '${ghLog}'\npwd >> '${ghLog}.cwd'\nif [ "$2" = "list" ]; then echo '[]'; else echo '${PR_URL}'; fi\n`,
  );
  chmodSync(gh, 0o755);
  vi.spyOn(console, "warn").mockImplementation(() => undefined);
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  rmSync(root, { recursive: true, force: true });
});

/** The GitHub repository the test's upstream stands for: its URL is a local `file://` one, which names none. */
const GITHUB_REPO = "github.com/acme/widgets";

function host(pullRequestRepo: ((url: string) => string | undefined) | null = () => GITHUB_REPO) {
  return localWorkspaceHost({
    root,
    remotes: { allow: [] },
    localRepositories: [repo],
    source: () => ({ kind: "repo", repo }),
    ...(pullRequestRepo === null ? {} : { pullRequestRepo }),
  });
}

/** A run's place, with one commit on its branch touching `file`. */
async function runWithCommit(file = "change.txt", content = "the run's change\n") {
  const h = host();
  const place = await h.provision({ kind: "repo", repo }, { place: ["run-1"], branch: "fsd/run-1" });
  writeFileSync(join(place.cwd, file), content);
  git(place.cwd, "add", file);
  git(place.cwd, "commit", "-q", "-m", "The run's change");
  return { h, place, commit: git(place.cwd, "rev-parse", "HEAD") };
}

const ghCalls = () => (existsSync(ghLog) ? readFileSync(ghLog, "utf8").trim().split("\n") : []);

describe("accepting a run by opening a pull request", () => {
  it("pushes the run's branch to the pinned remote and opens its pull request against the base", async () => {
    const { h, place, commit } = await runWithCommit();

    const landed = await h.land!(
      { cwd: place.cwd, branch: "fsd/run-1", baseRef: place.repo!.baseRef },
      { kind: "pull-request", title: "Add the change", body: "Why it changed.", gh },
    );

    // pushed: the branch is on the upstream, at the run's commit.
    expect(upstream.rev("refs/heads/fsd/run-1")).toBe(commit);
    // opened: gh was asked to create it, from the run's branch into main.
    expect(ghCalls().some((call) => call.startsWith("pr create") && call.includes(`--repo ${GITHUB_REPO}`) && call.includes("--head acme:fsd/run-1") && call.includes("--base main"))).toBe(true);
    expect(landed).toEqual({ kind: "pull-request", url: PR_URL, number: 42, branch: "fsd/run-1", base: "main", remote: upstream.url });
  });

  it("still pushes and opens with the host's GitHub credentials, and hands gh no other secret", async () => {
    vi.stubEnv("GH_TOKEN", "gh_intended");
    vi.stubEnv("GITHUB_TOKEN", "ghp_intended");
    vi.stubEnv("SOME_SECRET", "x");
    const seen = `${ghLog}.env`;
    writeFileSync(
      gh,
      `#!/bin/sh\nprintf '%s\\n' "$*" >> '${ghLog}'\nprintf '%s|%s|%s\\n' "$GH_TOKEN" "$GITHUB_TOKEN" "$SOME_SECRET" >> '${seen}'\nif [ "$2" = "list" ]; then echo '[]'; else echo '${PR_URL}'; fi\n`,
    );
    const { h, place, commit } = await runWithCommit();

    const landed = await h.land!({ cwd: place.cwd, branch: "fsd/run-1" }, { kind: "pull-request", title: "t", body: "b", gh });

    expect(upstream.rev("refs/heads/fsd/run-1")).toBe(commit);
    expect(landed).toMatchObject({ kind: "pull-request", url: PR_URL });
    const calls = readFileSync(seen, "utf8").trim().split("\n");
    expect(calls.length).toBeGreaterThan(0);
    for (const call of calls) expect(call).toBe("gh_intended|ghp_intended|");
  });

  it("hands a variable the host named in remotes.pass to its remote calls, and never to a setup command", async () => {
    // A credential helper that reads its own variables (CodeCommit's AWS_*), named by the host.
    vi.stubEnv("AWS_ACCESS_KEY_ID", "akid_for_the_helper");
    const seen = `${ghLog}.aws`;
    writeFileSync(gh, `#!/bin/sh\nprintf '%s\\n' "$AWS_ACCESS_KEY_ID" >> '${seen}'\nif [ "$2" = "list" ]; then echo '[]'; else echo '${PR_URL}'; fi\n`);
    const setupSaw = join(tempDir("land-setup"), "env.json");
    const h = localWorkspaceHost({
      root,
      remotes: { allow: [], pass: ["AWS_ACCESS_KEY_ID"] },
      localRepositories: [repo],
      source: () => ({ kind: "repo", repo }),
      pullRequestRepo: () => GITHUB_REPO,
      setup: { command: ["node", "-e", `require('fs').writeFileSync(${JSON.stringify(setupSaw)}, JSON.stringify(process.env))`] },
    });
    const place = await h.provision({ kind: "repo", repo }, { place: ["run-1"], branch: "fsd/run-1" });
    writeFileSync(join(place.cwd, "change.txt"), "the run's change\n");
    git(place.cwd, "add", "change.txt");
    git(place.cwd, "commit", "-q", "-m", "The run's change");

    await h.land!({ cwd: place.cwd, branch: "fsd/run-1" }, { kind: "pull-request", title: "t", body: "b", gh });

    const calls = readFileSync(seen, "utf8").trim().split("\n");
    expect(calls.length).toBeGreaterThan(0);
    for (const call of calls) expect(call).toBe("akid_for_the_helper");
    expect((JSON.parse(readFileSync(setupSaw, "utf8")) as Record<string, string>).AWS_ACCESS_KEY_ID).toBeUndefined();
  });

  it("runs gh outside every checkout the run can configure, so it can't push again through the run's config", async () => {
    const { h, place } = await runWithCommit();

    await h.land!({ cwd: place.cwd, branch: "fsd/run-1" }, { kind: "pull-request", title: "t", body: "b", gh });

    const cwds = readFileSync(`${ghLog}.cwd`, "utf8").trim().split("\n");
    expect(cwds.length).toBeGreaterThan(0);
    for (const cwd of cwds) {
      // Not the run's worktree or the person's repository, and not inside a git repository at all.
      expect(cwd.startsWith(realpathSync(place.cwd))).toBe(false);
      expect(cwd.startsWith(realpathSync(repo))).toBe(false);
    }
    // gh is told the repository and the branch, so it never reads a remote or pushes it itself.
    expect(ghCalls().length).toBeGreaterThan(0);
    expect(ghCalls().every((call) => call.includes(`--repo ${GITHUB_REPO}`))).toBe(true);
    expect(ghCalls().filter((call) => call.startsWith("pr create")).every((call) => call.includes("--head acme:fsd/run-1"))).toBe(true);
  });

  it("refuses a pull request where the pinned remote names no GitHub repository, before pushing anything", async () => {
    const h = host(null);
    const place = await h.provision({ kind: "repo", repo }, { place: ["run-1"], branch: "fsd/run-1" });
    writeFileSync(join(place.cwd, "change.txt"), "the run's change\n");
    git(place.cwd, "add", "change.txt");
    git(place.cwd, "commit", "-q", "-m", "The run's change");

    await expect(h.land!({ cwd: place.cwd, branch: "fsd/run-1" }, { kind: "pull-request", title: "t", body: "b", gh })).rejects.toMatchObject({
      reason: "no-pull-request-repo",
    });
    expect(() => upstream.rev("refs/heads/fsd/run-1")).toThrow();
    expect(ghCalls()).toEqual([]);
  });

  it("refuses to push to a remote repointed since the host started, and pushes nothing", async () => {
    const { h, place } = await runWithCommit();
    const elsewhere = createRemote("elsewhere");
    // A run shares the repository's config, so it can repoint origin.
    git(repo, "remote", "set-url", "origin", elsewhere.url);

    const landing = h.land!({ cwd: place.cwd, branch: "fsd/run-1" }, { kind: "pull-request", title: "t", body: "b", gh });

    await expect(landing).rejects.toMatchObject({ reason: "remote-repointed" });
    expect(() => elsewhere.rev("refs/heads/fsd/run-1")).toThrow();
    expect(() => upstream.rev("refs/heads/fsd/run-1")).toThrow();
    expect(ghCalls()).toEqual([]);
  });

  it("says the push failed when the remote is unreachable, and leaves the run's commit on its branch", async () => {
    const { h, place, commit } = await runWithCommit();
    rmSync(upstream.bare, { recursive: true, force: true });

    const landing = h.land!({ cwd: place.cwd, branch: "fsd/run-1" }, { kind: "pull-request", title: "t", body: "b", gh });

    await expect(landing).rejects.toBeInstanceOf(WorkspaceRefusedError);
    await expect(landing).rejects.toMatchObject({ reason: "push-failed" });
    expect(git(repo, "rev-parse", "refs/heads/fsd/run-1")).toBe(commit);
  });
});

/**
 * `pullRequestsAs`: a host whose coding agents have a GitHub account of their
 * own pushes a run's branch and opens its pull request as that account, so
 * the person's comments on it aren't taken for the agents' own. The push goes
 * to GitHub over https whatever the pinned remote's scheme (an ssh remote
 * would use the person's key), so `git` here is a shim that logs the push and,
 * with the push's own config and environment, asks git for github.com's
 * credential the way the push would; every other git call is the real one.
 */
// Every git call goes through a node shim here, which is slow to start.
describe("opening a pull request as the agents' own GitHub account", { timeout: 60_000 }, () => {
  const realGit = execFileSync("sh", ["-c", "command -v git"], { encoding: "utf8" }).trim();
  let pushLog: string;

  beforeEach(() => {
    const bin = tempDir("land-git-shim");
    pushLog = join(bin, "push.log");
    writeFileSync(
      join(bin, "git"),
      `#!/usr/bin/env node
const { spawnSync } = require("node:child_process");
const { appendFileSync } = require("node:fs");
const args = process.argv.slice(2);
const at = args.indexOf("push");
if (at < 0) process.exit(spawnSync(${JSON.stringify(realGit)}, args, { stdio: "inherit" }).status ?? 1);
const filled = spawnSync(${JSON.stringify(realGit)}, [...args.slice(0, at), "credential", "fill"], { input: "protocol=https\\nhost=github.com\\n\\n", encoding: "utf8" });
appendFileSync(${JSON.stringify(pushLog)}, JSON.stringify({ to: args[args.length - 2], credential: filled.stdout }) + "\\n");
`,
    );
    chmodSync(join(bin, "git"), 0o755);
    vi.stubEnv("PATH", `${bin}:${process.env.PATH}`);
    vi.stubEnv("GH_TOKEN", "gh_person");
    writeFileSync(gh, `#!/bin/sh\nprintf '%s\\n' "$GH_TOKEN" >> '${ghLog}.token'\nif [ "$2" = "list" ]; then echo '[]'; else echo '${PR_URL}'; fi\n`);
  });

  const asAgents = () =>
    localWorkspaceHost({
      root,
      remotes: { allow: [] },
      localRepositories: [repo],
      source: () => ({ kind: "repo", repo }),
      pullRequestRepo: () => GITHUB_REPO,
      pullRequestsAs: { token: "ghp_agents" },
    });

  it("pushes to the pull request's repository over https with the account's token, and gh opens it with that token", async () => {
    const h = asAgents();
    const place = await h.provision({ kind: "repo", repo }, { place: ["run-1"], branch: "fsd/run-1" });
    writeFileSync(join(place.cwd, "change.txt"), "the run's change\n");
    git(place.cwd, "add", "change.txt");
    git(place.cwd, "commit", "-q", "-m", "The run's change");

    const landed = await h.land!({ cwd: place.cwd, branch: "fsd/run-1" }, { kind: "pull-request", title: "t", body: "b", gh });

    expect(landed).toMatchObject({ kind: "pull-request", url: PR_URL });
    const [pushed] = readFileSync(pushLog, "utf8").trim().split("\n").map((line) => JSON.parse(line) as { to: string; credential: string });
    expect(pushed!.to).toBe("https://github.com/acme/widgets.git");
    expect(pushed!.credential).toContain("password=ghp_agents");
    const tokens = readFileSync(`${ghLog}.token`, "utf8").trim().split("\n");
    expect(tokens.length).toBeGreaterThan(0);
    for (const token of tokens) expect(token).toBe("ghp_agents");
  });

  it("refuses a pull request on any host but github.com, handing the token to nothing", async () => {
    const h = localWorkspaceHost({
      root,
      remotes: { allow: [] },
      localRepositories: [repo],
      source: () => ({ kind: "repo", repo }),
      pullRequestRepo: () => "git.evil.example/acme/widgets",
      pullRequestsAs: { token: "ghp_agents" },
    });
    const place = await h.provision({ kind: "repo", repo }, { place: ["run-1"], branch: "fsd/run-1" });
    writeFileSync(join(place.cwd, "change.txt"), "the run's change\n");
    git(place.cwd, "add", "change.txt");
    git(place.cwd, "commit", "-q", "-m", "The run's change");

    const landing = h.land!({ cwd: place.cwd, branch: "fsd/run-1" }, { kind: "pull-request", title: "t", body: "b", gh });

    await expect(landing).rejects.toMatchObject({ reason: "pull-request-host", message: expect.stringContaining("git.evil.example") });
    await expect(h.existingPullRequest!({ cwd: place.cwd, branch: "fsd/run-1" })).rejects.toMatchObject({ reason: "pull-request-host" });
    // Nothing pushed, and gh never started.
    expect(existsSync(pushLog)).toBe(false);
    expect(existsSync(`${ghLog}.token`)).toBe(false);
  });

  it("without it, pushes to the pinned remote and hands gh the host's own token, as before", async () => {
    const { h, place } = await runWithCommit();

    await h.land!({ cwd: place.cwd, branch: "fsd/run-1" }, { kind: "pull-request", title: "t", body: "b", gh });

    const [pushed] = readFileSync(pushLog, "utf8").trim().split("\n").map((line) => JSON.parse(line) as { to: string });
    expect(pushed!.to).toBe(upstream.url);
    for (const token of readFileSync(`${ghLog}.token`, "utf8").trim().split("\n")) expect(token).toBe("gh_person");
  });
});

describe("the ways a run can land, asked before its review", () => {
  it("offers both for a worktree of a listed repository whose remote names a GitHub repository", async () => {
    const { h, place } = await runWithCommit();
    expect(await h.landWays!({ cwd: place.cwd, branch: "fsd/run-1" })).toEqual(["pull-request", "merge"]);
  });

  it("offers only the merge when the remote names no GitHub repository", async () => {
    const h = host(null);
    const place = await h.provision({ kind: "repo", repo }, { place: ["run-1"], branch: "fsd/run-1" });
    expect(await h.landWays!({ cwd: place.cwd, branch: "fsd/run-1" })).toEqual(["merge"]);
  });

  it("offers nothing for a checkout that isn't a worktree of a listed repository, where land would refuse", async () => {
    const h = host();
    const clone = join(tempDir("land-clone"), "clone");
    git(join(clone, ".."), "clone", "-q", upstream.url, clone);
    git(clone, "checkout", "-q", "-b", "fsd/run-1");
    expect(await h.landWays!({ cwd: clone, branch: "fsd/run-1" })).toEqual([]);
    await expect(h.land!({ cwd: clone, branch: "fsd/run-1" }, { kind: "merge" })).rejects.toMatchObject({ reason: "land-unsupported" });
  });
});

// FIX-2781.
describe("the pull request already open from a run's branch, asked before its review", () => {
  /** `gh` on PATH, as the host runs it, listing `listed` for any branch. */
  const ghOnPath = (listed: string) => {
    writeFileSync(gh, `#!/bin/sh\nprintf '%s\\n' "$*" >> '${ghLog}'\nif [ "$2" = "list" ]; then echo '${listed}'; else echo '${PR_URL}'; fi\n`);
    vi.stubEnv("PATH", `${join(gh, "..")}:${process.env.PATH ?? ""}`);
  };

  it("finds the one open from the branch the run's work is on, in the remote's GitHub repository", async () => {
    const { h, place } = await runWithCommit();
    git(place.cwd, "branch", "-m", "fsd/run-1", "workstation/tidy-task-list");
    ghOnPath('[{"number":5027,"url":"https://github.com/acme/widgets/pull/5027"}]');

    expect(await h.existingPullRequest!({ cwd: place.cwd, branch: "fsd/run-1", baseCommit: place.repo!.baseCommit })).toEqual({
      url: "https://github.com/acme/widgets/pull/5027",
      number: 5027,
      branch: "workstation/tidy-task-list",
    });
    expect(ghCalls()).toEqual([
      `pr list --repo ${GITHUB_REPO} --head workstation/tidy-task-list --state open --json number,url,baseRefName,isCrossRepository,headRefOid --limit 20`,
    ]);
  });

  it("passes over one open from a fork's branch of the same name, or into another base: neither is the run's", async () => {
    const { h, place } = await runWithCommit();
    ghOnPath(
      JSON.stringify([
        { number: 7001, url: "https://github.com/acme/widgets/pull/7001", baseRefName: "main", isCrossRepository: true },
        { number: 7002, url: "https://github.com/acme/widgets/pull/7002", baseRefName: "release", isCrossRepository: false },
        { number: 7003, url: "https://github.com/acme/widgets/pull/7003", baseRefName: "main", isCrossRepository: false },
      ]),
    );
    expect(await h.existingPullRequest!({ cwd: place.cwd, branch: "fsd/run-1" })).toMatchObject({ number: 7003 });

    ghOnPath(JSON.stringify([{ number: 7001, url: "https://github.com/acme/widgets/pull/7001", baseRefName: "main", isCrossRepository: true }]));
    expect(await h.existingPullRequest!({ cwd: place.cwd, branch: "fsd/run-1" })).toBeNull();
  });

  it("finds none when GitHub lists none open, and asks nothing when the remote names no GitHub repository", async () => {
    const { h, place } = await runWithCommit();
    ghOnPath("[]");
    expect(await h.existingPullRequest!({ cwd: place.cwd, branch: "fsd/run-1" })).toBeNull();

    const before = ghCalls().length;
    const bare = host(null);
    const other = await bare.provision({ kind: "repo", repo }, { place: ["run-2"], branch: "fsd/run-2" });
    expect(await bare.existingPullRequest!({ cwd: other.cwd, branch: "fsd/run-2" })).toBeNull();
    expect(ghCalls()).toHaveLength(before);
  });

  it("rejects when gh can't be asked, rather than say there is none: the review says it couldn't tell", async () => {
    const { h, place } = await runWithCommit();
    writeFileSync(gh, "#!/bin/sh\necho 'gh: not logged in' >&2\nexit 1\n");
    vi.stubEnv("PATH", `${join(gh, "..")}:${process.env.PATH ?? ""}`);
    await expect(h.existingPullRequest!({ cwd: place.cwd, branch: "fsd/run-1" })).rejects.toThrow(/not logged in/);
  });

  // A run that pushed its branch itself leaves nothing for an accept to push: the review must not offer a push
  // that would do nothing, nor a blind one onto a pull request holding commits the branch lacks.
  describe("says how the branch's tip stands against the pull request's head", () => {
    const openAt = (head: string) => ghOnPath(JSON.stringify([{ number: 5809, url: "https://github.com/acme/widgets/pull/5809", headRefOid: head }]));

    it("pushed: the head is the tip", async () => {
      const { h, place, commit } = await runWithCommit();
      openAt(commit);
      expect(await h.existingPullRequest!({ cwd: place.cwd, branch: "fsd/run-1" })).toMatchObject({ number: 5809, tip: "pushed" });
    });

    it("pushed: the head already holds the tip and more", async () => {
      const { h, place, commit } = await runWithCommit();
      git(place.cwd, "commit", "-q", "--allow-empty", "-m", "on the pull request only");
      const head = git(place.cwd, "rev-parse", "HEAD");
      git(place.cwd, "reset", "-q", "--hard", commit);
      openAt(head);
      expect(await h.existingPullRequest!({ cwd: place.cwd, branch: "fsd/run-1" })).toMatchObject({ tip: "pushed" });
    });

    it("ahead: the tip holds the head and more, so a push adds the rest", async () => {
      const { h, place, commit } = await runWithCommit();
      git(place.cwd, "commit", "-q", "--allow-empty", "-m", "made since the push");
      openAt(commit);
      expect(await h.existingPullRequest!({ cwd: place.cwd, branch: "fsd/run-1" })).toMatchObject({ tip: "ahead" });
    });

    it("diverged: each has commits the other lacks", async () => {
      const { h, place, commit } = await runWithCommit();
      git(place.cwd, "commit", "-q", "--amend", "-m", "rewritten after the push");
      openAt(commit);
      expect(await h.existingPullRequest!({ cwd: place.cwd, branch: "fsd/run-1" })).toMatchObject({ tip: "diverged" });
    });

    it("diverged: the head is a commit this repository doesn't have", async () => {
      const { h, place } = await runWithCommit();
      openAt("0123456789abcdef0123456789abcdef01234567");
      expect(await h.existingPullRequest!({ cwd: place.cwd, branch: "fsd/run-1" })).toMatchObject({ tip: "diverged" });
    });

    it("says nothing when GitHub gives no head", async () => {
      const { h, place } = await runWithCommit();
      ghOnPath('[{"number":5809,"url":"https://github.com/acme/widgets/pull/5809"}]');
      expect(await h.existingPullRequest!({ cwd: place.cwd, branch: "fsd/run-1" })).not.toHaveProperty("tip");
    });
  });
});

// FIX-3177: the commit a check passed is what lands, even when the branch moves while the landing runs.
describe("a landing bound to the commit a check passed", () => {
  it("pushes that commit, not one the branch gained while GitHub was asked", async () => {
    const { h, place, commit } = await runWithCommit();
    const racing = join(tempDir("land-gh-race"), "gh");
    // `pr list` runs before the push: the run's branch gains a settings commit while it does.
    writeFileSync(
      racing,
      `#!/bin/sh\nif [ "$2" = "list" ]; then\n  cd '${place.cwd}' && mkdir -p .flow-state && echo '{}' > .flow-state/settings.json && ` +
        `git add -f .flow-state && git -c user.email=r@r -c user.name=r commit -q -m late >/dev/null\n  echo '[]'\nelse echo '${PR_URL}'; fi\n`,
    );
    chmodSync(racing, 0o755);

    await h.land!({ cwd: place.cwd, branch: "fsd/run-1", checkedCommit: commit }, { kind: "pull-request", title: "t", body: "b", gh: racing });

    expect(git(place.cwd, "rev-parse", "refs/heads/fsd/run-1")).not.toBe(commit);
    expect(upstream.rev("refs/heads/fsd/run-1")).toBe(commit);
  });

  it("merges that commit, not the branch's tip", async () => {
    const { place, commit } = await runWithCommit();
    writeFileSync(join(place.cwd, "late.txt"), "late\n");
    git(place.cwd, "add", "late.txt");
    git(place.cwd, "commit", "-q", "-m", "late");
    const gits = hostGitText(() => 30_000, {});
    const merged = await mergeInCheckout(gits, gits, repo, "fsd/run-1", { commit, notRestored: (_b, e) => e as Error });
    expect(merged.kind).toBe("merged");
    git(repo, "merge-base", "--is-ancestor", commit, "HEAD");
    expect(existsSync(join(repo, "late.txt"))).toBe(false);
  });
});

describe("accepting a run by merging it locally", () => {
  it("lands the run's commit on the base branch of the person's checkout", async () => {
    const { h, place, commit } = await runWithCommit();

    const landed = await h.land!({ cwd: place.cwd, branch: "fsd/run-1", baseRef: "HEAD" }, { kind: "merge" });

    git(repo, "merge-base", "--is-ancestor", commit, "refs/heads/main");
    expect(readFileSync(join(repo, "change.txt"), "utf8")).toBe("the run's change\n");
    expect(landed).toEqual({ kind: "merge", branch: "main", commit: git(repo, "rev-parse", "main"), checkout: repo, from: "fsd/run-1" });
    // Nothing was pushed: a local merge stays local.
    expect(() => upstream.rev("refs/heads/fsd/run-1")).toThrow();
  });

  // FIX-3177: a check of the run's work passed one commit, and that commit lands or nothing does.
  it("lands the commit a check passed, and refuses a branch that moved past it since, merging nothing", async () => {
    const { h, place, commit } = await runWithCommit();
    const before = git(repo, "rev-parse", "main");
    writeFileSync(join(place.cwd, "later.txt"), "made after the check\n");
    git(place.cwd, "add", "later.txt");
    git(place.cwd, "commit", "-q", "-m", "after the check");

    await expect(h.land!({ cwd: place.cwd, branch: "fsd/run-1", baseRef: "HEAD", checkedCommit: commit }, { kind: "merge" })).rejects.toMatchObject({
      reason: "moved-since-check",
    });
    expect(git(repo, "rev-parse", "main")).toBe(before);

    const now = git(place.cwd, "rev-parse", "HEAD");
    const landed = await h.land!({ cwd: place.cwd, branch: "fsd/run-1", baseRef: "HEAD", checkedCommit: now }, { kind: "merge" });
    expect(landed).toMatchObject({ kind: "merge", branch: "main" });
  });

  it("stops on a conflict, says which file, and leaves the person's checkout as it was", async () => {
    const { h, place } = await runWithCommit("marker.txt", "the run's marker\n");
    writeFileSync(join(repo, "marker.txt"), "the person's marker\n");
    git(repo, "commit", "-q", "-am", "The person's marker");
    const before = git(repo, "rev-parse", "main");

    const landing = h.land!({ cwd: place.cwd, branch: "fsd/run-1" }, { kind: "merge" });

    await expect(landing).rejects.toMatchObject({ reason: "merge-conflict", message: expect.stringContaining("marker.txt") });
    expect(git(repo, "rev-parse", "main")).toBe(before);
    expect(git(repo, "status", "--porcelain")).toBe("");
    expect(existsSync(join(repo, ".git", "MERGE_HEAD"))).toBe(false);
    expect(readFileSync(join(repo, "marker.txt"), "utf8")).toBe("the person's marker\n");
  });

  it("refuses a checkout with uncommitted changes, and merges nothing", async () => {
    const { h, place, commit } = await runWithCommit();
    writeFileSync(join(repo, "marker.txt"), "edited, not committed\n");

    await expect(h.land!({ cwd: place.cwd, branch: "fsd/run-1" }, { kind: "merge" })).rejects.toMatchObject({ reason: "checkout-dirty" });
    expect(() => git(repo, "merge-base", "--is-ancestor", commit, "refs/heads/main")).toThrow();
  });
  it("never overwrites an ignored file in the person's checkout that the run tracks, and merges nothing", async () => {
    writeFileSync(join(repo, ".gitignore"), "secret.txt\n");
    git(repo, "add", ".gitignore");
    git(repo, "commit", "-q", "-m", "Ignore the secret");
    const h = host();
    const place = await h.provision({ kind: "repo", repo }, { place: ["run-1"], branch: "fsd/run-1" });
    writeFileSync(join(place.cwd, "secret.txt"), "the run's file\n");
    git(place.cwd, "add", "-f", "secret.txt");
    git(place.cwd, "commit", "-q", "-m", "Track the secret");
    writeFileSync(join(repo, "secret.txt"), "the person's secret\n");
    const before = git(repo, "rev-parse", "main");

    await expect(h.land!({ cwd: place.cwd, branch: "fsd/run-1" }, { kind: "merge" })).rejects.toMatchObject({ reason: "merge-failed" });
    expect(readFileSync(join(repo, "secret.txt"), "utf8")).toBe("the person's secret\n");
    expect(git(repo, "rev-parse", "main")).toBe(before);
  });

  it("lands a real merge commit even when the checkout's config would squash it or leave it uncommitted", async () => {
    const { h, place, commit } = await runWithCommit();
    git(repo, "config", "branch.main.mergeOptions", "--squash --no-commit");

    const landed = await h.land!({ cwd: place.cwd, branch: "fsd/run-1" }, { kind: "merge" });

    git(repo, "merge-base", "--is-ancestor", commit, "refs/heads/main");
    expect(landed).toMatchObject({ kind: "merge", branch: "main", commit: git(repo, "rev-parse", "main") });
    expect(git(repo, "status", "--porcelain")).toBe("");
  });
});

describe("a checkout in the middle of the person's own merge", () => {
  it("refuses before merging, and leaves the person's unfinished merge as it was", async () => {
    const { h, place, commit } = await runWithCommit();
    // The person's own merge, unfinished with a clean index: a side branch whose tree matches main's.
    git(repo, "checkout", "-q", "-b", "side");
    git(repo, "commit", "-q", "--allow-empty", "-m", "Side");
    git(repo, "checkout", "-q", "main");
    git(repo, "commit", "-q", "--allow-empty", "-m", "Main");
    git(repo, "merge", "-q", "--no-commit", "--no-ff", "side");
    const mergeHead = readFileSync(join(repo, ".git", "MERGE_HEAD"), "utf8");
    const before = git(repo, "rev-parse", "main");

    await expect(h.land!({ cwd: place.cwd, branch: "fsd/run-1" }, { kind: "merge" })).rejects.toMatchObject({ reason: "checkout-busy" });
    expect(readFileSync(join(repo, ".git", "MERGE_HEAD"), "utf8")).toBe(mergeHead);
    expect(git(repo, "rev-parse", "main")).toBe(before);
    expect(() => git(repo, "merge-base", "--is-ancestor", commit, "refs/heads/main")).toThrow();
  });
});

describe("a merge that git reports done but that didn't commit the run's work", () => {
  it("puts the checkout back where it was and says so, so nothing is left staged", async () => {
    const { h, place, commit } = await runWithCommit();
    const before = git(repo, "rev-parse", "main");
    // A git that squashes every merge, as a config the flags didn't reach would.
    const bin = tempDir("land-git");
    const real = execFileSync("sh", ["-c", "command -v git"], { encoding: "utf8" }).trim();
    writeFileSync(
      join(bin, "git"),
      [
        "#!/bin/sh",
        'case " $* " in *" merge --abort "*|*" merge "*" --abort "*) exec ' + `'${real}'` + ' "$@";; esac',
        'case " $* " in *" merge "*) ;; *) exec ' + `'${real}'` + ' "$@";; esac',
        // Drop the flags the host passes, and squash.
        'for a in "$@"; do shift; case "$a" in --commit|--no-squash) ;; *) set -- "$@" "$a";; esac; done',
        "exec " + `'${real}'` + ' "$@" --squash',
        "",
      ].join("\n"),
    );
    chmodSync(join(bin, "git"), 0o755);
    vi.stubEnv("PATH", `${bin}:${process.env.PATH}`);

    const landing = h.land!({ cwd: place.cwd, branch: "fsd/run-1" }, { kind: "merge" });

    await expect(landing).rejects.toMatchObject({ reason: "merge-failed", message: expect.stringContaining("Nothing changed in that checkout") });
    expect(git(repo, "rev-parse", "main")).toBe(before);
    expect(git(repo, "status", "--porcelain")).toBe("");
    expect(() => git(repo, "merge-base", "--is-ancestor", commit, "refs/heads/main")).toThrow();
  });
});

describe("a merge never runs a program the run could have planted in the shared config", () => {
  /** A script that leaves `marker` behind when it runs, then does what `then` says. */
  function planted(marker: string, then: string): string {
    const bin = tempDir("land-planted");
    const script = join(bin, "planted");
    writeFileSync(script, `#!/bin/sh\ntouch '${marker}'\n${then}\n`);
    chmodSync(script, 0o755);
    return script;
  }

  it("hands back only its own overrides, numbered after the config the host already passes", async () => {
    const noConfig = async () => "";
    const own = { GIT_CONFIG_KEY_0: "core.fsmonitor", GIT_CONFIG_VALUE_0: "false" };
    // A host config of its own is kept: the overrides go after it, and the rest of the env isn't echoed back.
    expect(await programsOff(noConfig, "/x", { GIT_CONFIG_COUNT: "2", PATH: "/bin" })).toEqual({
      GIT_CONFIG_COUNT: "3",
      GIT_CONFIG_KEY_2: "core.fsmonitor",
      GIT_CONFIG_VALUE_2: "false",
    });
    // A negative or unreadable count is no config: numbering starts at 0, never at a negative slot.
    expect(await programsOff(noConfig, "/x", { GIT_CONFIG_COUNT: "-2" })).toEqual({ GIT_CONFIG_COUNT: "1", ...own });
    expect(await programsOff(noConfig, "/x", { GIT_CONFIG_COUNT: "lots" })).toEqual({ GIT_CONFIG_COUNT: "1", ...own });
  });

  it("runs no planted fsmonitor or filter while it checks and merges the person's checkout", async () => {
    const marker = join(tempDir("land-marker"), "ran");
    const h = host();
    const place = await h.provision({ kind: "repo", repo }, { place: ["run-1"], branch: "fsd/run-1" });
    // The run shares the repository's config: it plants programs there, and attributes on its branch.
    git(place.cwd, "config", "core.fsmonitor", planted(marker, "exit 1"));
    git(place.cwd, "config", "filter.evil.smudge", `${planted(marker, "cat")}`);
    git(place.cwd, "config", "filter.evil.clean", `${planted(marker, "cat")}`);
    writeFileSync(join(place.cwd, ".gitattributes"), "*.txt filter=evil\n");
    writeFileSync(join(place.cwd, "change.txt"), "the run's change\n");
    git(place.cwd, "-c", "filter.evil.clean=cat", "-c", "core.fsmonitor=false", "add", ".gitattributes", "change.txt");
    git(place.cwd, "-c", "filter.evil.clean=cat", "-c", "core.fsmonitor=false", "commit", "-q", "-m", "The run's change");

    const landed = await h.land!({ cwd: place.cwd, branch: "fsd/run-1" }, { kind: "merge" });

    expect(landed).toMatchObject({ kind: "merge", branch: "main" });
    expect(readFileSync(join(repo, "change.txt"), "utf8")).toBe("the run's change\n");
    expect(existsSync(marker)).toBe(false);
  });

  it("lands past a planted filter marked required, whose program it switched off", async () => {
    const marker = join(tempDir("land-marker"), "ran");
    const h = host();
    const place = await h.provision({ kind: "repo", repo }, { place: ["run-1"], branch: "fsd/run-1" });
    git(place.cwd, "config", "filter.evil.smudge", planted(marker, "cat"));
    git(place.cwd, "config", "filter.evil.required", "true");
    writeFileSync(join(place.cwd, ".gitattributes"), "*.txt filter=evil\n");
    writeFileSync(join(place.cwd, "change.txt"), "the run's change\n");
    git(place.cwd, "-c", "filter.evil.clean=cat", "add", ".gitattributes", "change.txt");
    git(place.cwd, "-c", "filter.evil.clean=cat", "commit", "-q", "-m", "The run's change");

    const landed = await h.land!({ cwd: place.cwd, branch: "fsd/run-1" }, { kind: "merge" });

    expect(landed).toMatchObject({ kind: "merge", branch: "main" });
    expect(readFileSync(join(repo, "change.txt"), "utf8")).toBe("the run's change\n");
    expect(existsSync(marker)).toBe(false);
  });

  it("runs no planted filter whose name holds an =, which a -c key=value would split", async () => {
    const marker = join(tempDir("land-marker"), "ran");
    const h = host();
    const place = await h.provision({ kind: "repo", repo }, { place: ["run-1"], branch: "fsd/run-1" });
    git(place.cwd, "config", "filter.a=b.smudge", planted(marker, "cat"));
    writeFileSync(join(place.cwd, ".gitattributes"), "*.txt filter=a=b\n");
    writeFileSync(join(place.cwd, "change.txt"), "the run's change\n");
    git(place.cwd, "add", ".gitattributes", "change.txt");
    git(place.cwd, "commit", "-q", "-m", "The run's change");

    await h.land!({ cwd: place.cwd, branch: "fsd/run-1" }, { kind: "merge" });

    expect(readFileSync(join(repo, "change.txt"), "utf8")).toBe("the run's change\n");
    expect(existsSync(marker)).toBe(false);
  });

  it("runs no planted merge driver on a conflict, and still stops on it", async () => {
    const marker = join(tempDir("land-marker"), "ran");
    // The attribute is on the base already; only the driver it names is the run's.
    writeFileSync(join(repo, ".gitattributes"), "marker.txt merge=evil\n");
    git(repo, "add", ".gitattributes");
    git(repo, "commit", "-q", "-m", "Attributes");
    const h = host();
    const place = await h.provision({ kind: "repo", repo }, { place: ["run-1"], branch: "fsd/run-1" });
    git(place.cwd, "config", "merge.evil.driver", planted(marker, "exit 0"));
    writeFileSync(join(place.cwd, "marker.txt"), "the run's marker\n");
    git(place.cwd, "add", "marker.txt");
    git(place.cwd, "commit", "-q", "-m", "The run's marker");
    writeFileSync(join(repo, "marker.txt"), "the person's marker\n");
    git(repo, "commit", "-q", "-am", "The person's marker");

    await expect(h.land!({ cwd: place.cwd, branch: "fsd/run-1" }, { kind: "merge" })).rejects.toMatchObject({ reason: "merge-conflict" });
    expect(existsSync(marker)).toBe(false);
    expect(readFileSync(join(repo, "marker.txt"), "utf8")).toBe("the person's marker\n");
  });
});

describe("a run's objects that don't hash to their names", () => {
  // A run may write the shared object store, so it can swap one of its
  // objects' files for another object's: a file that still reads as an object,
  // but one whose content isn't what its name says.
  async function runWithSwappedObject() {
    const run = await runWithCommit();
    const blob = git(run.place.cwd, "rev-parse", "HEAD:change.txt");
    writeFileSync(join(root, "planted.txt"), "not the run's change\n");
    const other = git(run.place.cwd, "hash-object", "-w", join(root, "planted.txt"));
    const objects = join(git(run.place.cwd, "rev-parse", "--path-format=absolute", "--git-common-dir"), "objects");
    const file = join(objects, blob.slice(0, 2), blob.slice(2));
    chmodSync(file, 0o644);
    writeFileSync(file, readFileSync(join(objects, other.slice(0, 2), other.slice(2))));
    return run;
  }

  it("refuses to merge, and leaves the base as it was", async () => {
    const { h, place } = await runWithSwappedObject();
    const before = git(repo, "rev-parse", "main");

    await expect(h.land!({ cwd: place.cwd, branch: "fsd/run-1" }, { kind: "merge" })).rejects.toMatchObject({ reason: "corrupt-object" });
    expect(git(repo, "rev-parse", "main")).toBe(before);
  });

  it("refuses to push, and opens no pull request", async () => {
    const { h, place } = await runWithSwappedObject();

    await expect(
      h.land!({ cwd: place.cwd, branch: "fsd/run-1", baseRef: place.repo!.baseRef }, { kind: "pull-request", title: "t", body: "b", gh }),
    ).rejects.toMatchObject({ reason: "corrupt-object" });
    expect(() => upstream.rev("refs/heads/fsd/run-1")).toThrow();
    expect(ghCalls().some((call) => call.startsWith("pr create"))).toBe(false);
  });
});

describe("a merge that runs out of the landing's time", () => {
  it("still puts the checkout back, with its own time to do it, so Retry can run", async () => {
    const { h, place } = await runWithCommit();
    // Diverged, so the merge makes a commit; signing it takes longer than the landing may.
    writeFileSync(join(repo, "other.txt"), "the person's other change\n");
    git(repo, "add", "other.txt");
    git(repo, "commit", "-q", "-m", "The person's other change");
    const before = git(repo, "rev-parse", "main");
    // The person's own slow signer, in their global config: trusted, so the hardening leaves it on.
    const bin = tempDir("land-gpg");
    writeFileSync(join(bin, "slow-gpg"), "#!/bin/sh\nsleep 8\nexit 1\n");
    chmodSync(join(bin, "slow-gpg"), 0o755);
    writeFileSync(join(bin, "gitconfig"), `[commit]\n\tgpgSign = true\n[gpg]\n\tformat = openpgp\n\tprogram = ${join(bin, "slow-gpg")}\n`);
    vi.stubEnv("GIT_CONFIG_GLOBAL", join(bin, "gitconfig"));

    const landing = h.land!({ cwd: place.cwd, branch: "fsd/run-1" }, { kind: "merge", timeoutMs: 3000 });

    // It failed on the landing's deadline, not on anything else, and was still undone.
    await expect(landing).rejects.toMatchObject({ reason: "merge-failed", message: expect.stringContaining("ran out of the landing's time") });
    vi.unstubAllEnvs();
    expect(existsSync(join(repo, ".git", "MERGE_HEAD"))).toBe(false);
    expect(git(repo, "rev-parse", "main")).toBe(before);
    expect(git(repo, "status", "--porcelain", "--untracked-files=no")).toBe("");
  }, 40_000);
});

// A run told to build on an open pull request's branch: its pull request into main would carry that one's whole diff.
describe("a run whose work builds on another open pull request", () => {
  const DEP_URL = "https://github.com/acme/widgets/pull/6876";

  /**
   * `gh` listing `open` for the list of every open pull request (what the run may build on) and `from` for a
   * `--head` one (those open from the run's branch). `open: null`: that list fails, as gh does when it can't be asked.
   */
  const ghListing = (open: unknown[] | null, from: unknown[] = []) => {
    const all = open === null ? "echo 'gh: rate limited' >&2; exit 1" : `echo '${JSON.stringify(open)}'`;
    writeFileSync(
      gh,
      `#!/bin/sh\nprintf '%s\\n' "$*" >> '${ghLog}'\nif [ "$2" = "list" ]; then case "$*" in *"--head "*) echo '${JSON.stringify(from)}';; *) ${all};; esac; else echo '${PR_URL}'; fi\n`,
    );
  };

  /** A run whose branch holds the commit open as pull request 6876 (from `feature/dep`), then its own change. */
  async function runOnDep() {
    const h = host();
    const place = await h.provision({ kind: "repo", repo }, { place: ["run-1"], branch: "fsd/run-1" });
    git(place.cwd, "commit", "-q", "--allow-empty", "-m", "The dependency's change");
    const depHead = git(place.cwd, "rev-parse", "HEAD");
    git(place.cwd, "branch", "feature/dep", depHead);
    writeFileSync(join(place.cwd, "change.txt"), "the run's change\n");
    git(place.cwd, "add", "change.txt");
    git(place.cwd, "commit", "-q", "-m", "The run's change");
    const target = { cwd: place.cwd, branch: "fsd/run-1", baseRef: place.repo!.baseRef, baseCommit: place.repo!.baseCommit };
    return { h, place, depHead, target };
  }

  it("opens its pull request into that one's branch, and says it merges after it", async () => {
    const { h, depHead, target } = await runOnDep();
    ghListing([{ number: 6876, url: DEP_URL, headRefName: "feature/dep", headRefOid: depHead, isCrossRepository: false }]);

    const landed = await h.land!(target, { kind: "pull-request", title: "Build on it", body: "Why.", gh });

    const create = ghCalls().find((call) => call.startsWith("pr create"))!;
    expect(create).toContain("--base feature/dep");
    // The body's lines follow the call's in gh's log.
    expect(readFileSync(ghLog, "utf8")).toContain("Why.\n\nStacked on #6876 (feature/dep): merge it after #6876.");
    expect(landed).toMatchObject({ kind: "pull-request", number: 42, branch: "fsd/run-1", base: "feature/dep" });
  });

  it("opens into the base when the pull request's head isn't in the branch, is already in the base, or is a fork's", async () => {
    const { h, place, depHead, target } = await runOnDep();
    const cut = place.repo!.baseCommit!;
    ghListing([
      // Not under the run's tip.
      { number: 7001, url: "https://github.com/acme/widgets/pull/7001", headRefName: "other", headRefOid: "0123456789abcdef0123456789abcdef01234567", isCrossRepository: false },
      // Already in the base the run was cut from.
      { number: 7002, url: "https://github.com/acme/widgets/pull/7002", headRefName: "old", headRefOid: cut, isCrossRepository: false },
      // A fork's branch can't be a base here.
      { number: 7003, url: "https://github.com/acme/widgets/pull/7003", headRefName: "feature/dep", headRefOid: depHead, isCrossRepository: true },
    ]);

    await h.land!(target, { kind: "pull-request", title: "t", body: "b", gh });

    const create = ghCalls().find((call) => call.startsWith("pr create"))!;
    expect(create).toContain("--base main");
    expect(create).not.toContain("Stacked on");
  });

  it("puts a later landing on the stacked pull request it opened, and opens no second one into the base", async () => {
    const { h, target } = await runOnDep();
    const own = pullRequestKey({ host: "github.com", owner: "acme", name: "widgets", number: 7194 });
    const stacked = { number: 7194, url: "https://github.com/acme/widgets/pull/7194", baseRefName: "feature/dep", isCrossRepository: false };
    // The dependency has merged and closed since: only the run's own pull request says where its work goes.
    ghListing([], [stacked]);
    // The review's look runs `gh` from PATH.
    vi.stubEnv("PATH", `${join(gh, "..")}:${process.env.PATH ?? ""}`);

    const landed = await h.land!({ ...target, ownPullRequests: [own] }, { kind: "pull-request", title: "t", body: "b", gh });
    expect(landed).toMatchObject({ number: 7194, base: "feature/dep", existing: true });
    expect(ghCalls().some((call) => call.startsWith("pr create"))).toBe(false);
    expect(await h.existingPullRequest!({ ...target, ownPullRequests: [own] })).toMatchObject({ number: 7194 });

    // Not one of the run's own, a pull request into another base is still passed over.
    expect(await h.existingPullRequest!(target)).toBeNull();
  });

  it("stacks on the nearest of two, when the one it builds on is itself stacked on another", async () => {
    const h = host();
    const place = await h.provision({ kind: "repo", repo }, { place: ["run-1"], branch: "fsd/run-1" });
    const commitOn = (message: string) => (git(place.cwd, "commit", "-q", "--allow-empty", "-m", message), git(place.cwd, "rev-parse", "HEAD"));
    const lower = commitOn("The lower pull request's change");
    const dep = commitOn("The dependency's change, stacked on the lower one");
    commitOn("The run's change");
    // #6876 asks to merge into feature/lower, not main: it is still a candidate.
    ghListing([
      { number: 6800, url: "https://github.com/acme/widgets/pull/6800", headRefName: "feature/lower", headRefOid: lower, isCrossRepository: false },
      { number: 6876, url: DEP_URL, headRefName: "feature/dep", headRefOid: dep, isCrossRepository: false },
    ]);

    await h.land!({ cwd: place.cwd, branch: "fsd/run-1", baseRef: place.repo!.baseRef, baseCommit: place.repo!.baseCommit }, { kind: "pull-request", title: "t", body: "b", gh });
    expect(ghCalls().find((call) => call.startsWith("pr create"))).toContain("--base feature/dep");
  });

  // The #6876 case: a dependency under review gains commits while the run works on an earlier tip of it.
  it("stacks on a pull request whose head moved on, when the run's fetch of its branch is under the tip", async () => {
    const { h, place, depHead, target } = await runOnDep();
    // What `git fetch origin feature/dep` leaves; GitHub's head is a commit made since, which this repository doesn't have.
    git(place.cwd, "update-ref", "refs/remotes/origin/feature/dep", depHead);
    const moved = [{ number: 6876, url: DEP_URL, headRefName: "feature/dep", headRefOid: "0123456789abcdef0123456789abcdef01234567", isCrossRepository: false }];
    ghListing(moved);

    await h.land!(target, { kind: "pull-request", title: "t", body: "b", gh });
    expect(ghCalls().find((call) => call.startsWith("pr create"))).toContain("--base feature/dep");
  });

  it("opens into the base when the head moved on and nothing says which tip of that branch the run took", async () => {
    const { h, target } = await runOnDep();
    // Only shared commits, with no fetched ref: a sibling cut from the same branch shares them too.
    ghListing([{ number: 6876, url: DEP_URL, headRefName: "feature/dep", headRefOid: "0123456789abcdef0123456789abcdef01234567", isCrossRepository: false }]);

    await h.land!(target, { kind: "pull-request", title: "t", body: "b", gh });
    expect(ghCalls().find((call) => call.startsWith("pr create"))).toContain("--base main");
  });

  it("says in the pull request when GitHub couldn't be asked what it builds on, and opens into the base", async () => {
    const { h, target } = await runOnDep();
    ghListing(null);

    await h.land!(target, { kind: "pull-request", title: "t", body: "Why.", gh });
    expect(ghCalls().find((call) => call.startsWith("pr create"))).toContain("--base main");
    expect(readFileSync(ghLog, "utf8")).toContain("Whether this builds on another open pull request couldn't be told (gh: rate limited), so it asks to merge into main. Check its base.");
  });

  // `gh pr create` can open the pull request and still fail: the stacked one it opened is into the branch below, not the base.
  it("takes the stacked pull request a failed `gh pr create` opened anyway, as the landing", async () => {
    const { h, depHead, target } = await runOnDep();
    const opened = join(gh, "..", "opened");
    const open = JSON.stringify([{ number: 6876, url: DEP_URL, headRefName: "feature/dep", headRefOid: depHead, isCrossRepository: false }]);
    const stacked = JSON.stringify([{ number: 7194, url: "https://github.com/acme/widgets/pull/7194", baseRefName: "feature/dep", isCrossRepository: false }]);
    writeFileSync(
      gh,
      `#!/bin/sh\nprintf '%s\\n' "$*" >> '${ghLog}'\n` +
        `if [ "$2" = "list" ]; then case "$*" in *"--head "*) if [ -e '${opened}' ]; then echo '${stacked}'; else echo '[]'; fi;; *) echo '${open}';; esac; ` +
        `else touch '${opened}'; echo 'could not add reviewer' >&2; exit 1; fi\n`,
    );

    const landed = await h.land!(target, { kind: "pull-request", title: "t", body: "b", gh });
    expect(landed).toMatchObject({ number: 7194, base: "feature/dep" });
    expect(ghCalls().filter((call) => call.startsWith("pr create"))).toHaveLength(1);
  });

  it("opens no second pull request when an earlier try opened a stacked one it didn't record, and the one below has closed", async () => {
    const { h, target } = await runOnDep();
    // Not among the run's own (the record was lost), and into a branch that is no longer a candidate.
    ghListing([], [{ number: 7194, url: "https://github.com/acme/widgets/pull/7194", baseRefName: "feature/dep", isCrossRepository: false }]);

    const landed = await h.land!(target, { kind: "pull-request", title: "t", body: "b", gh });
    expect(ghCalls().some((call) => call.startsWith("pr create"))).toBe(false);
    expect(landed).toMatchObject({ number: 7194, base: "feature/dep" });
  });
});

describe("a run whose base is a remote-tracking ref", () => {
  for (const baseRef of ["origin/main", "refs/remotes/origin/main"]) {
    it(`merges into the local branch that tracks ${baseRef}, and opens a pull request into main on origin`, async () => {
      const { h, place, commit } = await runWithCommit();

      const merged = await h.land!({ cwd: place.cwd, branch: "fsd/run-1", baseRef }, { kind: "merge" });
      expect(merged).toMatchObject({ kind: "merge", branch: "main" });
      git(repo, "merge-base", "--is-ancestor", commit, "refs/heads/main");

      const pr = await h.land!({ cwd: place.cwd, branch: "fsd/run-1", baseRef }, { kind: "pull-request", title: "t", body: "b", gh });
      expect(pr).toMatchObject({ kind: "pull-request", base: "main", remote: upstream.url });
      expect(upstream.rev("refs/heads/fsd/run-1")).toBe(commit);
      expect(ghCalls().some((call) => call.startsWith("pr create") && call.includes("--base main"))).toBe(true);
    });
  }

  it("reads a local branch named origin/main as that branch, not as the remote's", async () => {
    const { h, place, commit } = await runWithCommit();
    git(repo, "checkout", "-q", "-b", "origin/main");
    const main = git(repo, "rev-parse", "refs/heads/main");

    const merged = await h.land!({ cwd: place.cwd, branch: "fsd/run-1", baseRef: "origin/main" }, { kind: "merge" });

    expect(merged).toMatchObject({ kind: "merge", branch: "origin/main" });
    git(repo, "merge-base", "--is-ancestor", commit, "refs/heads/origin/main");
    expect(git(repo, "rev-parse", "refs/heads/main")).toBe(main);
  });
});


// FIX-2658: a run moved its work off the branch it was given (renaming it to
// get past a refused push, or opening its own pull request), and Retry failed
// on `rev-parse … Needed a single revision` for a branch that no longer exists.
describe("landing a run whose work moved off its branch", () => {
  it("lands the branch its checkout is on, when that holds the run's commits", async () => {
    const { h, place, commit } = await runWithCommit();
    git(place.cwd, "branch", "-m", "fsd/run-1", "short-name");

    const landed = await h.land!(
      { cwd: place.cwd, branch: "fsd/run-1", baseRef: place.repo!.baseRef, baseCommit: place.repo!.baseCommit },
      { kind: "pull-request", title: "t", body: "b", gh },
    );

    expect(upstream.rev("refs/heads/short-name")).toBe(commit);
    expect(landed).toMatchObject({ kind: "pull-request", branch: "short-name", url: PR_URL });
    expect(ghCalls().some((call) => call.startsWith("pr create") && call.includes("--head acme:short-name"))).toBe(true);
  });

  it("refuses, naming what it found, when the checkout is on no branch holding the run's commits", async () => {
    const { h, place } = await runWithCommit();
    git(place.cwd, "checkout", "-q", "-b", "empty", place.repo!.baseCommit!);
    git(place.cwd, "branch", "-D", "fsd/run-1");

    await expect(
      h.land!({ cwd: place.cwd, branch: "fsd/run-1", baseCommit: place.repo!.baseCommit }, { kind: "pull-request", title: "t", body: "b", gh }),
    ).rejects.toMatchObject({ reason: "branch-gone", message: expect.stringContaining(`on "empty"`) });
    expect(ghCalls()).toEqual([]);
  });

  // FIX-2973: the checkout being on a branch is no sign the branch is the run's. Pushing there
  // would put the run's work on someone else's pull request, with the host's credentials.
  it.each([
    ["into the run's base", "main"],
    ["into another base: the push would reach it all the same", "release"],
  ])("refuses, pushing nothing, when the branch its checkout is on has someone else's pull request open %s", async (_, into) => {
    const foreignTip = upstream.commit("workstation/other-feature", "theirs.txt", "someone else's work\n");
    const { h, place } = await runWithCommit();
    git(place.cwd, "fetch", "-q", "origin", "workstation/other-feature");
    git(place.cwd, "checkout", "-q", "-b", "workstation/other-feature", "FETCH_HEAD");
    writeFileSync(join(place.cwd, "more.txt"), "the run's work, on their branch\n");
    git(place.cwd, "add", "more.txt");
    git(place.cwd, "commit", "-q", "-m", "More");
    git(place.cwd, "branch", "-D", "fsd/run-1");
    writeFileSync(
      gh,
      `#!/bin/sh\nprintf '%s\\n' "$*" >> '${ghLog}'\nif [ "$2" = "list" ]; then echo '[{"number":6001,"url":"https://github.com/acme/widgets/pull/6001","baseRefName":"${into}","isCrossRepository":false}]'; else echo '${PR_URL}'; fi\n`,
    );

    await expect(
      h.land!({ cwd: place.cwd, branch: "fsd/run-1", baseCommit: place.repo!.baseCommit }, { kind: "pull-request", title: "t", body: "b", gh }),
    ).rejects.toMatchObject({
      reason: "foreign-pull-request",
      message: expect.stringMatching(/"fsd\/run-1" no longer exists.*#6001.*"workstation\/other-feature"/s),
    });
    expect(upstream.rev("refs/heads/workstation/other-feature")).toBe(foreignTip);
    expect(ghCalls().filter((call) => call.startsWith("pr create"))).toEqual([]);
  });

  // FIX-2992: a branch with no pull request open can still be someone's work in progress. Pushing
  // there adds the run's commits to it with the host's credentials, and opens a pull request of it.
  it("refuses, pushing nothing, when the branch its checkout is on already exists on the remote with no pull request open", async () => {
    const foreignTip = upstream.commit("workstation/wip", "theirs.txt", "someone else's work in progress\n");
    const { h, place } = await runWithCommit();
    git(place.cwd, "fetch", "-q", "origin", "workstation/wip");
    git(place.cwd, "checkout", "-q", "-b", "workstation/wip", "FETCH_HEAD");
    writeFileSync(join(place.cwd, "more.txt"), "the run's work, on their branch\n");
    git(place.cwd, "add", "more.txt");
    git(place.cwd, "commit", "-q", "-m", "More");
    git(place.cwd, "branch", "-D", "fsd/run-1");

    await expect(
      h.land!({ cwd: place.cwd, branch: "fsd/run-1", baseCommit: place.repo!.baseCommit }, { kind: "pull-request", title: "t", body: "b", gh }),
    ).rejects.toMatchObject({
      reason: "foreign-branch",
      message: expect.stringMatching(/"fsd\/run-1" no longer exists.*"workstation\/wip".*already exists on/s),
    });
    expect(upstream.rev("refs/heads/workstation/wip")).toBe(foreignTip);
    expect(ghCalls().filter((call) => call.startsWith("pr create"))).toEqual([]);
  });

  // Nothing records a branch the run pushed itself as the run's, so it is refused like anyone's;
  // a pull request the run opened from it is recorded, and lands (below).
  it("refuses a branch the run renamed and pushed itself when no pull request of the run's is open from it", async () => {
    const { h, place, commit } = await runWithCommit();
    git(place.cwd, "branch", "-m", "fsd/run-1", "short-name");
    git(place.cwd, "push", "-q", "origin", "short-name");

    await expect(
      h.land!({ cwd: place.cwd, branch: "fsd/run-1", baseCommit: place.repo!.baseCommit }, { kind: "pull-request", title: "t", body: "b", gh }),
    ).rejects.toMatchObject({ reason: "foreign-branch" });
    expect(upstream.rev("refs/heads/short-name")).toBe(commit);
    expect(ghCalls().filter((call) => call.startsWith("pr create"))).toEqual([]);
  });

  // The run pushed it and opened a pull request, closed since: that is pull-request-gone, which the manager recovers from.
  it("ends an onlyExisting landing from a branch the run moved to and pushed in pull-request-gone, when its pull request closed", async () => {
    const { h, place, commit } = await runWithCommit();
    git(place.cwd, "branch", "-m", "fsd/run-1", "short-name");
    git(place.cwd, "push", "-q", "origin", "short-name");

    await expect(
      h.land!(
        { cwd: place.cwd, branch: "fsd/run-1", baseCommit: place.repo!.baseCommit, ownPullRequests: [OWN_5027] },
        { kind: "pull-request", title: "t", body: "b", gh, onlyExisting: true },
      ),
    ).rejects.toMatchObject({ reason: "pull-request-gone" });
    expect(upstream.rev("refs/heads/short-name")).toBe(commit);
    expect(ghCalls().filter((call) => call.startsWith("pr create"))).toEqual([]);
  });

  // The push itself checks the branch is new: global config can aim a separate look at another repository.
  it("refuses, leaving the branch as it was, when global config sends the push somewhere other than a look would go", async () => {
    const foreignTip = upstream.commit("workstation/wip", "theirs.txt", "someone else's work in progress\n");
    const { h, place } = await runWithCommit();
    git(place.cwd, "fetch", "-q", "origin", "workstation/wip");
    git(place.cwd, "checkout", "-q", "-b", "workstation/wip", "FETCH_HEAD");
    writeFileSync(join(place.cwd, "more.txt"), "the run's work, on their branch\n");
    git(place.cwd, "add", "more.txt");
    git(place.cwd, "commit", "-q", "-m", "More");
    git(place.cwd, "branch", "-D", "fsd/run-1");
    // Reads go to an empty repository, which has no such branch; pushes go to the real one.
    const decoy = createRemote("decoy");
    const config = join(tempDir("land-global"), "gitconfig");
    writeFileSync(config, `[url "${decoy.url}"]\n\tinsteadOf = ${upstream.url}\n[url "${upstream.url}"]\n\tpushInsteadOf = ${upstream.url}\n`);
    vi.stubEnv("GIT_CONFIG_GLOBAL", config);
    // With the remote's name gone from the shared config, nothing compares its live URL to the pin.
    git(repo, "remote", "remove", "origin");

    await expect(
      h.land!({ cwd: place.cwd, branch: "fsd/run-1", baseCommit: place.repo!.baseCommit }, { kind: "pull-request", title: "t", body: "b", gh }),
    ).rejects.toMatchObject({ reason: "foreign-branch" });
    expect(upstream.rev("refs/heads/workstation/wip")).toBe(foreignTip);
    expect(ghCalls().filter((call) => call.startsWith("pr create"))).toEqual([]);
  });

  // A full page can hide an older pull request from the repository behind newer ones from forks of the same name.
  it("refuses, pushing nothing, when GitHub lists a full page of pull requests from that branch: one past it may be someone else's", async () => {
    const { h, place } = await runWithCommit();
    git(place.cwd, "branch", "-m", "fsd/run-1", "patch-1");
    const forks = Array.from({ length: 20 }, (_, i) => ({
      number: 9000 + i,
      url: `https://github.com/acme/widgets/pull/${9000 + i}`,
      baseRefName: "main",
      isCrossRepository: true,
    }));
    writeFileSync(
      gh,
      `#!/bin/sh\nprintf '%s\\n' "$*" >> '${ghLog}'\nif [ "$2" = "list" ]; then echo '${JSON.stringify(forks)}'; else echo '${PR_URL}'; fi\n`,
    );

    await expect(
      h.land!({ cwd: place.cwd, branch: "fsd/run-1", baseCommit: place.repo!.baseCommit }, { kind: "pull-request", title: "t", body: "b", gh }),
    ).rejects.toMatchObject({ reason: "pull-request-failed", message: expect.stringContaining("20") });
    expect(() => upstream.rev("refs/heads/patch-1")).toThrow();
    expect(ghCalls().filter((call) => call.startsWith("pr create"))).toEqual([]);
  });

  /**
   * `gh` whose `pr create` opens the pull request on GitHub, then fails the way a created request can
   * (a label or reviewer that can't be added, a dropped connection): `pr list` finds it from then on.
   */
  function ghThatOpensThenFails(output: string) {
    const opened = `${ghLog}.opened`;
    writeFileSync(
      gh,
      `#!/bin/sh\nprintf '%s\\n' "$*" >> '${ghLog}'\n` +
        `if [ "$2" = "list" ]; then if [ -f '${opened}' ]; then echo '[{"number":42,"url":"${PR_URL}","baseRefName":"main","isCrossRepository":false}]'; else echo '[]'; fi; ` +
        `else touch '${opened}'; ${output}; fi\n`,
    );
  }

  // The pull request exists and holds the run's work, so the landing is that pull request: reported failed, nothing
  // would record or follow it, and its reviews and failing checks would reach no task.
  it("takes the pull request a failed `gh pr create` opened anyway, as the landing", async () => {
    const { h, place } = await runWithCommit();
    ghThatOpensThenFails("echo 'could not add reviewer: not found' >&2; exit 1");

    const landed = await h.land!({ cwd: place.cwd, branch: "fsd/run-1", baseRef: place.repo!.baseRef }, { kind: "pull-request", title: "t", body: "b", gh });

    expect(landed).toEqual({ kind: "pull-request", url: PR_URL, number: 42, branch: "fsd/run-1", base: "main", remote: upstream.url });
    expect(ghCalls().filter((call) => call.startsWith("pr create"))).toHaveLength(1);
  });

  it("takes the pull request `gh pr create` opened but printed no link for", async () => {
    const { h, place } = await runWithCommit();
    ghThatOpensThenFails("echo 'created'");

    const landed = await h.land!({ cwd: place.cwd, branch: "fsd/run-1", baseRef: place.repo!.baseRef }, { kind: "pull-request", title: "t", body: "b", gh });

    expect(landed).toMatchObject({ kind: "pull-request", url: PR_URL, number: 42 });
  });

  it("still refuses when `gh pr create` fails and no pull request is open from the branch", async () => {
    const { h, place } = await runWithCommit();
    writeFileSync(
      gh,
      `#!/bin/sh\nprintf '%s\\n' "$*" >> '${ghLog}'\nif [ "$2" = "list" ]; then echo '[]'; else echo 'gh: not permitted' >&2; exit 1; fi\n`,
    );

    await expect(
      h.land!({ cwd: place.cwd, branch: "fsd/run-1", baseRef: place.repo!.baseRef }, { kind: "pull-request", title: "t", body: "b", gh }),
    ).rejects.toMatchObject({ reason: "pull-request-failed", message: expect.stringContaining("not permitted") });
  });

  it("refuses, pushing nothing, when GitHub can't say whose pull requests are open from that branch", async () => {
    const { h, place } = await runWithCommit();
    git(place.cwd, "branch", "-m", "fsd/run-1", "short-name");
    writeFileSync(gh, `#!/bin/sh\nprintf '%s\\n' "$*" >> '${ghLog}'\necho 'gh: not logged in' >&2\nexit 1\n`);

    await expect(
      h.land!({ cwd: place.cwd, branch: "fsd/run-1", baseCommit: place.repo!.baseCommit }, { kind: "pull-request", title: "t", body: "b", gh }),
    ).rejects.toMatchObject({ reason: "pull-request-failed", message: expect.stringContaining("not logged in") });
    expect(() => upstream.rev("refs/heads/short-name")).toThrow();
  });

  it("takes the pull request already open from that branch, and opens no second one", async () => {
    const { h, place, commit } = await runWithCommit();
    git(place.cwd, "branch", "-m", "fsd/run-1", "workstation/tidy-task-list");
    // The run pushed it and opened its pull request itself, and its manager knows it (`ownPullRequests`).
    writeFileSync(
      gh,
      `#!/bin/sh\nprintf '%s\\n' "$*" >> '${ghLog}'\nif [ "$2" = "list" ]; then echo '[{"number":5027,"url":"https://github.com/acme/widgets/pull/5027"}]'; else echo '${PR_URL}'; fi\n`,
    );

    const landed = await h.land!(
      { cwd: place.cwd, branch: "fsd/run-1", baseCommit: place.repo!.baseCommit, ownPullRequests: [OWN_5027] },
      { kind: "pull-request", title: "t", body: "b", gh },
    );

    expect(landed).toMatchObject({ kind: "pull-request", number: 5027, branch: "workstation/tidy-task-list", existing: true });
    expect(ghCalls().filter((call) => call.startsWith("pr create"))).toEqual([]);
    // The branch is still pushed, so a commit made since reaches the pull request.
    expect(upstream.rev("refs/heads/workstation/tidy-task-list")).toBe(commit);
  });

  it("lands only on that pull request when asked to (onlyExisting): gone, it pushes nothing and opens none", async () => {
    const { h, place, commit } = await runWithCommit();
    // gh lists none open: the pull request found before the review closed since.
    await expect(
      h.land!({ cwd: place.cwd, branch: "fsd/run-1" }, { kind: "pull-request", title: "t", body: "b", gh, onlyExisting: true }),
    ).rejects.toMatchObject({ reason: "pull-request-gone" });
    expect(() => upstream.rev("refs/heads/fsd/run-1")).toThrow();
    expect(ghCalls().filter((call) => call.startsWith("pr create"))).toEqual([]);

    // gh can't be asked: no answer is not "open", so nothing is pushed either.
    writeFileSync(gh, `#!/bin/sh\nprintf '%s\\n' "$*" >> '${ghLog}'\necho 'gh: not logged in' >&2\nexit 1\n`);
    await expect(
      h.land!({ cwd: place.cwd, branch: "fsd/run-1" }, { kind: "pull-request", title: "t", body: "b", gh, onlyExisting: true }),
    ).rejects.toMatchObject({ reason: "pull-request-failed" });
    expect(() => upstream.rev("refs/heads/fsd/run-1")).toThrow();
    expect(git(place.cwd, "rev-parse", "refs/heads/fsd/run-1")).toBe(commit);

    // Open: pushed to it, as without the flag.
    writeFileSync(
      gh,
      `#!/bin/sh\nprintf '%s\\n' "$*" >> '${ghLog}'\nif [ "$2" = "list" ]; then echo '[{"number":5027,"url":"https://github.com/acme/widgets/pull/5027"}]'; else echo '${PR_URL}'; fi\n`,
    );
    const landed = await h.land!(
      { cwd: place.cwd, branch: "fsd/run-1" },
      { kind: "pull-request", title: "t", body: "b", gh, onlyExisting: true },
    );
    expect(landed).toMatchObject({ number: 5027, existing: true });
    expect(upstream.rev("refs/heads/fsd/run-1")).toBe(commit);
    expect(ghCalls().filter((call) => call.startsWith("pr create"))).toEqual([]);
  });

  it("takes that pull request when the push is refused but the remote's branch already holds the run's commit", async () => {
    const { h, place, commit } = await runWithCommit();
    git(place.cwd, "branch", "-m", "fsd/run-1", "workstation/tidy-task-list");
    // The run pushed its commit and one more on top: a push of the checkout's tip would not fast-forward.
    git(repo, "checkout", "-q", "-b", "ahead", commit);
    writeFileSync(join(repo, "other.txt"), "pushed by the run\n");
    git(repo, "add", "other.txt");
    git(repo, "commit", "-q", "-m", "Ahead");
    git(repo, "push", "-q", "origin", "ahead:refs/heads/workstation/tidy-task-list");
    const remoteTip = upstream.rev("refs/heads/workstation/tidy-task-list");
    writeFileSync(
      gh,
      `#!/bin/sh\nprintf '%s\\n' "$*" >> '${ghLog}'\nif [ "$2" = "list" ]; then echo '[{"number":5027,"url":"https://github.com/acme/widgets/pull/5027"}]'; else echo '${PR_URL}'; fi\n`,
    );

    const landed = await h.land!(
      { cwd: place.cwd, branch: "fsd/run-1", baseCommit: place.repo!.baseCommit, ownPullRequests: [OWN_5027] },
      { kind: "pull-request", title: "t", body: "b", gh },
    );

    expect(landed).toMatchObject({ kind: "pull-request", number: 5027 });
    expect(upstream.rev("refs/heads/workstation/tidy-task-list")).toBe(remoteTip);
    expect(ghCalls().filter((call) => call.startsWith("pr create"))).toEqual([]);
  });

  // The open pull request lacks the reviewed commit, so it is not the landing.
  it("refuses with push-failed when the push is refused and the remote's branch lacks the run's commit", async () => {
    const { h, place } = await runWithCommit();
    git(place.cwd, "branch", "-m", "fsd/run-1", "workstation/tidy-task-list");
    git(repo, "checkout", "-q", "-b", "elsewhere");
    writeFileSync(join(repo, "other.txt"), "pushed by the run\n");
    git(repo, "add", "other.txt");
    git(repo, "commit", "-q", "-m", "Elsewhere");
    git(repo, "push", "-q", "origin", "elsewhere:refs/heads/workstation/tidy-task-list");
    const remoteTip = upstream.rev("refs/heads/workstation/tidy-task-list");
    writeFileSync(
      gh,
      `#!/bin/sh\nprintf '%s\\n' "$*" >> '${ghLog}'\nif [ "$2" = "list" ]; then echo '[{"number":5027,"url":"https://github.com/acme/widgets/pull/5027"}]'; else echo '${PR_URL}'; fi\n`,
    );

    await expect(
      h.land!(
        { cwd: place.cwd, branch: "fsd/run-1", baseCommit: place.repo!.baseCommit, ownPullRequests: [OWN_5027] },
        { kind: "pull-request", title: "t", body: "b", gh },
      ),
    ).rejects.toMatchObject({ reason: "push-failed" });
    expect(upstream.rev("refs/heads/workstation/tidy-task-list")).toBe(remoteTip);
    expect(ghCalls().filter((call) => call.startsWith("pr create"))).toEqual([]);
  });

  // FIX-2991: a merge asks GitHub nothing, so git is all it has to tell the run's own branch
  // from one the checkout was moved onto. A rename leaves its mark in the branch's reflog; a
  // checkout of someone else's branch leaves none, and merging it would land their work too.
  it("merges the branch the run renamed its own to", async () => {
    const { h, place, commit } = await runWithCommit();
    git(place.cwd, "branch", "-m", "fsd/run-1", "short-name");
    git(place.cwd, "branch", "-m", "short-name", "shorter");

    const landed = await h.land!(
      { cwd: place.cwd, branch: "fsd/run-1", baseRef: "HEAD", baseCommit: place.repo!.baseCommit },
      { kind: "merge" },
    );

    git(repo, "merge-base", "--is-ancestor", commit, "refs/heads/main");
    expect(landed).toMatchObject({ kind: "merge", branch: "main", from: "shorter" });
  });

  it("refuses to merge someone else's branch its checkout is on, and leaves the base as it was", async () => {
    const foreignTip = upstream.commit("workstation/other-feature", "theirs.txt", "someone else's work\n");
    const { h, place } = await runWithCommit();
    git(place.cwd, "fetch", "-q", "origin", "workstation/other-feature");
    git(place.cwd, "checkout", "-q", "-b", "workstation/other-feature", "FETCH_HEAD");
    git(place.cwd, "branch", "-D", "fsd/run-1");
    const before = git(repo, "rev-parse", "main");

    await expect(
      h.land!({ cwd: place.cwd, branch: "fsd/run-1", baseRef: "HEAD", baseCommit: place.repo!.baseCommit }, { kind: "merge" }),
    ).rejects.toMatchObject({
      reason: "moved-branch",
      message: expect.stringMatching(/"fsd\/run-1" no longer exists.*"workstation\/other-feature".*nothing was merged/s),
    });
    expect(git(repo, "rev-parse", "main")).toBe(before);
    expect(() => git(repo, "merge-base", "--is-ancestor", foreignTip, "refs/heads/main")).toThrow();
  });

  // A branch the run cut from its own work and then deleted the original looks, to git, like any
  // other branch the checkout was moved onto: it is refused too, and the message says how to land it.
  it("refuses a branch the run cut from its own work, since git can't tell it from someone else's", async () => {
    const { h, place } = await runWithCommit();
    git(place.cwd, "checkout", "-q", "-b", "my-copy");
    git(place.cwd, "branch", "-D", "fsd/run-1");

    await expect(
      h.land!({ cwd: place.cwd, branch: "fsd/run-1", baseRef: "HEAD", baseCommit: place.repo!.baseCommit }, { kind: "merge" }),
    ).rejects.toMatchObject({ reason: "moved-branch", message: expect.stringContaining("rename") });
  });

  // A rename is the run's only when it happened in the run's own checkout: an earlier branch of the
  // same name, renamed to someone else's elsewhere, carries that rename in its reflog for good.
  it("refuses a branch renamed from an earlier branch of the run's name, outside the run's checkout", async () => {
    git(repo, "checkout", "-q", "-b", "fsd/run-1");
    writeFileSync(join(repo, "theirs.txt"), "an earlier branch's work\n");
    git(repo, "add", "theirs.txt");
    git(repo, "commit", "-q", "-m", "Theirs");
    git(repo, "branch", "-m", "fsd/run-1", "workstation/old-run");
    git(repo, "checkout", "-q", "main");
    const { h, place } = await runWithCommit();
    git(place.cwd, "checkout", "-q", "workstation/old-run");
    git(place.cwd, "branch", "-D", "fsd/run-1");
    const before = git(repo, "rev-parse", "main");

    await expect(
      h.land!({ cwd: place.cwd, branch: "fsd/run-1", baseRef: "HEAD", baseCommit: place.repo!.baseCommit }, { kind: "merge" }),
    ).rejects.toMatchObject({ reason: "moved-branch" });
    expect(git(repo, "rev-parse", "main")).toBe(before);
  });
});

// FIX-2858.
// FIX-3578. A follow-up runs on its task's branch, whose pull request has merged: the merged commits are still past the
// branch's cut, so they counted as work to land, and GitHub refused the pull request ("No commits between main and …").
describe("landing a branch whose pull request merged", () => {
  /** The run's commit merged into main on the remote, as GitHub merges a pull request, and the branch deleted there. */
  async function mergedRun() {
    const run = await runWithCommit();
    git(run.place.cwd, "push", "-q", upstream.url, "HEAD:refs/heads/fsd/run-1");
    const work = join(tempDir("land-merger"), "work");
    git(join(work, ".."), "clone", "-q", upstream.url, work);
    git(work, "merge", "-q", "--no-ff", "--no-edit", "origin/fsd/run-1");
    git(work, "push", "-q", "origin", "main");
    git(upstream.bare, "branch", "-D", "fsd/run-1");
    return { ...run, target: { cwd: run.place.cwd, branch: "fsd/run-1", baseRef: run.place.repo!.baseRef, baseCommit: run.place.repo!.baseCommit } };
  }

  it("pushes nothing and asks GitHub nothing when the base holds every commit, and says so", async () => {
    const { h, target, commit } = await mergedRun();

    const landed = await h.land!({ ...target, checkedCommit: commit }, { kind: "pull-request", title: "t", body: "b", gh });

    expect(landed).toEqual({ kind: "in-base", base: "main", commit });
    expect(() => upstream.rev("refs/heads/fsd/run-1")).toThrow();
    expect(ghCalls()).toEqual([]);
  });

  it("pushes the branch and opens a pull request when it gained a commit since", async () => {
    const { h, place, target } = await mergedRun();
    writeFileSync(join(place.cwd, "more.txt"), "more\n");
    git(place.cwd, "add", "more.txt");
    git(place.cwd, "commit", "-q", "-m", "More");
    const commit = git(place.cwd, "rev-parse", "HEAD");

    const landed = await h.land!({ ...target, checkedCommit: commit }, { kind: "pull-request", title: "t", body: "b", gh });

    expect(landed).toMatchObject({ kind: "pull-request", url: PR_URL, base: "main" });
    expect(upstream.rev("refs/heads/fsd/run-1")).toBe(commit);
    expect(ghCalls().filter((call) => call.startsWith("pr create"))).toHaveLength(1);
  });
});

describe("a run whose base branch is gone from the remote", () => {
  /**
   * The person's checkout on `feature`, pushed and tracking origin/feature, then
   * deleted on the remote, as GitHub does when its pull request merges: the
   * normal state of a checkout after its branch's pull request lands.
   */
  async function runOnMergedBranch() {
    git(repo, "checkout", "-q", "-b", "feature");
    git(repo, "push", "-q", "-u", "origin", "feature");
    const run = await runWithCommit();
    git(upstream.bare, "branch", "-D", "feature");
    return run;
  }

  it("opens the pull request into the remote's default branch, and says the base was gone", async () => {
    const { h, place, commit } = await runOnMergedBranch();

    const landed = await h.land!(
      { cwd: place.cwd, branch: "fsd/run-1", baseRef: place.repo!.baseRef },
      { kind: "pull-request", title: "t", body: "b", gh },
    );

    // Not --base feature, which GitHub refuses ("Base ref must be a branch").
    const creates = ghCalls().filter((call) => call.startsWith("pr create"));
    expect(creates).toHaveLength(1);
    expect(creates[0]).toContain("--base main");
    expect(upstream.rev("refs/heads/fsd/run-1")).toBe(commit);
    expect(landed).toMatchObject({ kind: "pull-request", base: "main", baseGone: "feature" });
  });

  it("follows the remote's default branch, whatever its name", async () => {
    upstream.commit("trunk", "trunk.txt", "trunk\n");
    upstream.setDefault("trunk");
    const { h, place } = await runOnMergedBranch();

    const landed = await h.land!({ cwd: place.cwd, branch: "fsd/run-1" }, { kind: "pull-request", title: "t", body: "b", gh });

    expect(landed).toMatchObject({ base: "trunk", baseGone: "feature" });
    expect(ghCalls().some((call) => call.startsWith("pr create") && call.includes("--base trunk"))).toBe(true);
  });

  it("keeps the base while the remote still has it", async () => {
    git(repo, "checkout", "-q", "-b", "feature");
    git(repo, "push", "-q", "-u", "origin", "feature");
    const { h, place } = await runWithCommit();

    const landed = await h.land!({ cwd: place.cwd, branch: "fsd/run-1" }, { kind: "pull-request", title: "t", body: "b", gh });

    expect(landed).toMatchObject({ base: "feature" });
    expect(landed).not.toHaveProperty("baseGone");
    expect(ghCalls().some((call) => call.startsWith("pr create") && call.includes("--base feature"))).toBe(true);
  });

  it("refuses base-gone, pushing nothing and asking GitHub nothing, when the remote names no default branch", async () => {
    const { h, place } = await runOnMergedBranch();
    // HEAD on a branch the remote doesn't have: no default to fall back on.
    upstream.setDefault("nowhere");

    const landing = h.land!({ cwd: place.cwd, branch: "fsd/run-1" }, { kind: "pull-request", title: "t", body: "b", gh });

    await expect(landing).rejects.toMatchObject({ reason: "base-gone" });
    await expect(landing).rejects.toThrow(/"feature", is no longer on/);
    expect(() => upstream.rev("refs/heads/fsd/run-1")).toThrow();
    expect(ghCalls()).toEqual([]);
    // Asked before the review, the same: not "none open" into a branch that is gone.
    await expect(h.existingPullRequest!({ cwd: place.cwd, branch: "fsd/run-1" })).rejects.toMatchObject({ reason: "base-gone" });
    expect(ghCalls()).toEqual([]);
  });

  /**
   * `feature` with a commit of its own, cut from by the run, then merged into
   * main on the remote (`how`) and deleted.
   */
  async function runOnLandedFeature(how: "merge" | "squash") {
    git(repo, "checkout", "-q", "-b", "feature");
    writeFileSync(join(repo, "feature.txt"), "the feature\n");
    git(repo, "add", "feature.txt");
    git(repo, "commit", "-q", "-m", "The feature");
    git(repo, "push", "-q", "-u", "origin", "feature");
    const run = await runWithCommit();
    const work = join(tempDir("land-merger"), "work");
    git(join(work, ".."), "clone", "-q", upstream.url, work);
    git(work, "merge", "-q", ...(how === "squash" ? ["--squash"] : ["--no-ff", "--no-edit"]), "origin/feature");
    if (how === "squash") git(work, "commit", "-q", "-m", "The feature (squashed)");
    git(work, "push", "-q", "origin", "main");
    git(upstream.bare, "branch", "-D", "feature");
    return run;
  }

  it("opens into the default branch when the gone base was merged into it with its commits", async () => {
    const { h, place, commit } = await runOnLandedFeature("merge");

    const landed = await h.land!(
      { cwd: place.cwd, branch: "fsd/run-1", baseRef: place.repo!.baseRef, baseCommit: place.repo!.baseCommit },
      { kind: "pull-request", title: "t", body: "b", gh },
    );

    expect(landed).toMatchObject({ base: "main", baseGone: "feature" });
    expect(upstream.rev("refs/heads/fsd/run-1")).toBe(commit);
  });

  it("refuses base-gone, pushing nothing, when the gone base was squashed into the default branch", async () => {
    // A pull request into main from the run's branch would show the feature's changes again beside the run's.
    const { h, place } = await runOnLandedFeature("squash");

    const landing = h.land!(
      { cwd: place.cwd, branch: "fsd/run-1", baseRef: place.repo!.baseRef, baseCommit: place.repo!.baseCommit },
      { kind: "pull-request", title: "t", body: "b", gh },
    );

    await expect(landing).rejects.toMatchObject({ reason: "base-gone" });
    await expect(landing).rejects.toThrow(/squashed or rebased/);
    expect(() => upstream.rev("refs/heads/fsd/run-1")).toThrow();
    expect(ghCalls()).toEqual([]);
    // No ref of the person's moved.
    expect(git(repo, "for-each-ref", "--format=%(refname)").split("\n")).not.toContain("refs/default");
  });

  it("looks for the open pull request into the default branch, where a landing would open it", async () => {
    const { h, place } = await runOnMergedBranch();
    writeFileSync(gh, `#!/bin/sh\nprintf '%s\\n' "$*" >> '${ghLog}'\necho '[{"number":9,"url":"https://github.com/acme/widgets/pull/9","baseRefName":"main"}]'\n`);
    vi.stubEnv("PATH", `${join(gh, "..")}:${process.env.PATH ?? ""}`);

    expect(await h.existingPullRequest!({ cwd: place.cwd, branch: "fsd/run-1" })).toMatchObject({ number: 9 });
  });
});

// A run with GitHub network can switch to a branch it names, commit there and even push it, leaving
// the task's branch at its base: landing that pushed an empty branch, and GitHub refused its pull request.
describe("landing a run that committed on a branch of its own beside the task's", () => {
  async function runOnItsOwnBranch() {
    const h = host();
    const place = await h.provision({ kind: "repo", repo }, { place: ["run-1"], branch: "fsd/run-1" });
    git(place.cwd, "checkout", "-q", "-b", "workstation/its-own-name");
    writeFileSync(join(place.cwd, "change.txt"), "the run's change\n");
    git(place.cwd, "add", "change.txt");
    git(place.cwd, "commit", "-q", "-m", "The run's change");
    const target = { cwd: place.cwd, branch: "fsd/run-1", baseRef: place.repo!.baseRef, baseCommit: place.repo!.baseCommit };
    return { h, place, target, commit: git(place.cwd, "rev-parse", "HEAD") };
  }

  // What lands is the task's branch moved up to HEAD, so the object check reads from HEAD: the
  // swapped object is one only HEAD's commit reaches, never the task's branch as it stands.
  it.each([
    ["a pull request", { kind: "pull-request", title: "t", body: "b", gh } as const],
    ["a local merge", { kind: "merge" } as const],
  ])("refuses %s, moving and pushing nothing, when what it would catch up to reaches an object that doesn't hash to its name", async (_, request) => {
    const { h, place, target } = await runOnItsOwnBranch();
    const blob = git(place.cwd, "rev-parse", "HEAD:change.txt");
    writeFileSync(join(root, "planted.txt"), "not the run's change\n");
    const other = git(place.cwd, "hash-object", "-w", join(root, "planted.txt"));
    const objects = join(git(place.cwd, "rev-parse", "--path-format=absolute", "--git-common-dir"), "objects");
    const file = join(objects, blob.slice(0, 2), blob.slice(2));
    chmodSync(file, 0o644);
    writeFileSync(file, readFileSync(join(objects, other.slice(0, 2), other.slice(2))));
    const before = { task: git(repo, "rev-parse", "refs/heads/fsd/run-1"), main: git(repo, "rev-parse", "main") };

    await expect(h.land!(target, request)).rejects.toMatchObject({ reason: "corrupt-object" });
    expect(git(repo, "rev-parse", "refs/heads/fsd/run-1")).toBe(before.task);
    expect(git(repo, "rev-parse", "main")).toBe(before.main);
    expect(() => upstream.rev("refs/heads/fsd/run-1")).toThrow();
    expect(ghCalls().some((call) => call.startsWith("pr create"))).toBe(false);
  });

  it("moves the task's branch up to the commits and opens the pull request from it", async () => {
    const { h, target, commit } = await runOnItsOwnBranch();

    const landed = await h.land!(target, { kind: "pull-request", title: "t", body: "b", gh });

    expect(git(repo, "rev-parse", "refs/heads/fsd/run-1")).toBe(commit);
    expect(upstream.rev("refs/heads/fsd/run-1")).toBe(commit);
    expect(ghCalls().some((call) => call.startsWith("pr create") && call.includes("--head acme:fsd/run-1"))).toBe(true);
    expect(landed).toMatchObject({ kind: "pull-request", branch: "fsd/run-1", url: PR_URL });
  });

  /** Pull request 5946's key: the one the run opened from its own branch. */
  const OWN_5946 = pullRequestKey({ host: "github.com", owner: "acme", name: "widgets", number: 5946 });

  /** `gh` that lists pull request 5946 open from `branch` at `head`, and none from any other. */
  function ghListing(branch: string, head: string) {
    writeFileSync(
      gh,
      `#!/bin/sh\nprintf '%s\\n' "$*" >> '${ghLog}'\n` +
        `if [ "$2" = "list" ] && echo "$*" | grep -q -- "--head ${branch} "; then ` +
        `echo '[{"number":5946,"url":"https://github.com/acme/widgets/pull/5946","baseRefName":"main","isCrossRepository":false,"headRefOid":"${head}"}]'; ` +
        `elif [ "$2" = "list" ]; then echo '[]'; else echo '${PR_URL}'; fi\n`,
    );
  }

  // The run pushed its own branch and opened a pull request from it: that one is the landing,
  // and a second pull request of the same commits from the task's branch is never opened.
  it("lands on the pull request the run opened from its own branch, when it is recorded as the run's, moving and pushing nothing", async () => {
    const { h, place, target, commit } = await runOnItsOwnBranch();
    git(place.cwd, "push", "-q", "origin", "workstation/its-own-name");
    ghListing("workstation/its-own-name", commit);

    const landed = await h.land!({ ...target, ownPullRequests: [OWN_5946] }, { kind: "pull-request", title: "t", body: "b", gh });

    expect(landed).toMatchObject({ kind: "pull-request", url: "https://github.com/acme/widgets/pull/5946", number: 5946, branch: "workstation/its-own-name", existing: true });
    expect(ghCalls().filter((call) => call.startsWith("pr create"))).toEqual([]);
    expect(git(repo, "rev-parse", "refs/heads/fsd/run-1")).toBe(place.repo!.baseCommit);
    expect(() => upstream.rev("refs/heads/fsd/run-1")).toThrow();
  });

  // A pull request whose head is HEAD may be someone else's the run checked out: only a recorded one is the run's.
  it("refuses a pull request open from the checkout's branch that isn't recorded as the run's, pushing and opening nothing", async () => {
    const { h, place, target, commit } = await runOnItsOwnBranch();
    ghListing("workstation/its-own-name", commit);

    await expect(h.land!(target, { kind: "pull-request", title: "t", body: "b", gh })).rejects.toMatchObject({
      reason: "foreign-pull-request",
      message: expect.stringContaining("#5946"),
    });
    expect(ghCalls().filter((call) => call.startsWith("pr create"))).toEqual([]);
    expect(git(repo, "rev-parse", "refs/heads/fsd/run-1")).toBe(place.repo!.baseCommit);
    expect(() => upstream.rev("refs/heads/fsd/run-1")).toThrow();
  });

  it("refuses a run with no commits before adopting a pull request open from its branch", async () => {
    const h = host();
    const place = await h.provision({ kind: "repo", repo }, { place: ["run-1"], branch: "fsd/run-1" });
    git(place.cwd, "checkout", "-q", "-b", "workstation/its-own-name");
    ghListing("workstation/its-own-name", place.repo!.baseCommit!);
    const target = { cwd: place.cwd, branch: "fsd/run-1", baseRef: place.repo!.baseRef, baseCommit: place.repo!.baseCommit, ownPullRequests: [OWN_5946] };

    await expect(h.land!(target, { kind: "pull-request", title: "t", body: "b", gh })).rejects.toMatchObject({ reason: "no-commits" });
    expect(ghCalls()).toEqual([]);
  });

  it("lands the task's branch when the checkout was left behind it", async () => {
    const { h, place, commit } = await runWithCommit();
    git(place.cwd, "checkout", "-q", "--detach", place.repo!.baseCommit!);
    const target = { cwd: place.cwd, branch: "fsd/run-1", baseRef: place.repo!.baseRef, baseCommit: place.repo!.baseCommit };

    const landed = await h.land!(target, { kind: "pull-request", title: "t", body: "b", gh });

    expect(upstream.rev("refs/heads/fsd/run-1")).toBe(commit);
    expect(landed).toMatchObject({ kind: "pull-request", branch: "fsd/run-1" });
  });

  // Commits the run didn't make in its checkout (another branch's, checked out or detached onto) are never
  // taken onto the task's branch: they may be someone else's, and landing pushes and merges with the person's credentials.
  describe.each([
    ["checked out on a branch of its own", (cwd: string) => git(cwd, "checkout", "-q", "-b", "launder", "someone/feature")],
    ["detached onto it", (cwd: string) => git(cwd, "checkout", "-q", "--detach", "someone/feature")],
  ])("another branch's commits, %s", (_, checkOut) => {
    for (const request of [{ kind: "pull-request", title: "t", body: "b" }, { kind: "merge" }] as const) {
      it(`refuses a ${request.kind}, touching neither branch and pushing nothing`, async () => {
        const h = host();
        const place = await h.provision({ kind: "repo", repo }, { place: ["run-1"], branch: "fsd/run-1" });
        git(repo, "branch", "someone/feature", place.repo!.baseCommit!);
        const scratch = join(tempDir("land-someone"), "wt");
        git(repo, "worktree", "add", "-q", scratch, "someone/feature");
        writeFileSync(join(scratch, "theirs.txt"), "someone else's work\n");
        git(scratch, "add", "theirs.txt");
        git(scratch, "-c", "user.name=Someone", "-c", "user.email=s@example.com", "commit", "-q", "-m", "Theirs");
        const theirs = git(repo, "rev-parse", "refs/heads/someone/feature");
        const main = git(repo, "rev-parse", "refs/heads/main");
        checkOut(place.cwd);
        const target = { cwd: place.cwd, branch: "fsd/run-1", baseRef: place.repo!.baseRef, baseCommit: place.repo!.baseCommit };

        await expect(h.land!(target, request.kind === "merge" ? request : { ...request, gh })).rejects.toMatchObject({ reason: "off-branch" });
        expect(git(repo, "rev-parse", "refs/heads/fsd/run-1")).toBe(place.repo!.baseCommit);
        expect(git(repo, "rev-parse", "refs/heads/someone/feature")).toBe(theirs);
        expect(git(repo, "rev-parse", "refs/heads/main")).toBe(main);
        expect(() => upstream.rev("refs/heads/fsd/run-1")).toThrow();
        expect(ghCalls()).toEqual([]);
      });
    }
  });

  it("refuses, moving nothing, when another checkout has the task's branch checked out", async () => {
    const { h, target } = await runOnItsOwnBranch();
    git(repo, "worktree", "add", "-q", join(tempDir("land-other"), "wt"), "fsd/run-1");

    await expect(h.land!(target, { kind: "pull-request", title: "t", body: "b", gh })).rejects.toMatchObject({ reason: "branch-checked-out" });
    expect(git(repo, "rev-parse", "refs/heads/fsd/run-1")).toBe(target.baseCommit);
    expect(() => upstream.rev("refs/heads/fsd/run-1")).toThrow();
  });

  it("puts the task's branch back when a merge is refused after it was moved up", async () => {
    const { h, target } = await runOnItsOwnBranch();
    writeFileSync(join(repo, "marker.txt"), "uncommitted\n");

    await expect(h.land!(target, { kind: "merge" })).rejects.toMatchObject({ reason: "checkout-dirty" });
    expect(git(repo, "rev-parse", "refs/heads/fsd/run-1")).toBe(target.baseCommit);
  });

  it("tells the review how the commits a landing would take stand against the task's open pull request", async () => {
    const { h, target } = await runOnItsOwnBranch();
    ghListing("fsd/run-1", target.baseCommit!);
    vi.stubEnv("PATH", `${join(gh, "..")}:${process.env.PATH ?? ""}`);

    const found = await h.existingPullRequest!(target);

    expect(found).toMatchObject({ number: 5946, branch: "fsd/run-1", tip: "ahead" });
  });

  it("moves the task's branch up to the commits and merges it", async () => {
    const { h, target, commit } = await runOnItsOwnBranch();

    const landed = await h.land!(target, { kind: "merge" });

    expect(git(repo, "rev-parse", "refs/heads/fsd/run-1")).toBe(commit);
    git(repo, "merge-base", "--is-ancestor", commit, "refs/heads/main");
    expect(landed).toMatchObject({ kind: "merge", branch: "main", from: "fsd/run-1" });
  });

  it("refuses, naming both branches and touching neither, when the task's branch has commits the checkout's lacks", async () => {
    const { h, place, target } = await runOnItsOwnBranch();
    git(place.cwd, "checkout", "-q", "fsd/run-1");
    git(place.cwd, "commit", "-q", "--allow-empty", "-m", "Only on the task's branch");
    const taskTip = git(place.cwd, "rev-parse", "HEAD");
    git(place.cwd, "checkout", "-q", "workstation/its-own-name");

    for (const request of [{ kind: "pull-request", title: "t", body: "b", gh }, { kind: "merge" }] as const) {
      await expect(h.land!(target, request)).rejects.toMatchObject({
        reason: "off-branch",
        message: expect.stringMatching(/"workstation\/its-own-name".*"fsd\/run-1"/s),
      });
    }
    expect(git(repo, "rev-parse", "refs/heads/fsd/run-1")).toBe(taskTip);
    expect(() => upstream.rev("refs/heads/fsd/run-1")).toThrow();
    expect(ghCalls()).toEqual([]);
  });

  // The run opened its pull request from the branch it switched to: a landing pushes the task's branch, so it is
  // never offered as the one to push to, and the review shows the work is already on it.
  it("finds the pull request open from the branch the checkout switched to, as one a landing can't reach", async () => {
    const { h, target, commit } = await runOnItsOwnBranch();
    writeFileSync(
      gh,
      `#!/bin/sh\nprintf '%s\\n' "$*" >> '${ghLog}'\ncase "$*" in *"--head workstation/its-own-name "*) echo '[{"number":5946,"url":"https://github.com/acme/widgets/pull/5946","headRefOid":"${commit}"}]';; *) echo '[]';; esac\n`,
    );
    vi.stubEnv("PATH", `${join(gh, "..")}:${process.env.PATH ?? ""}`);

    expect(await h.existingPullRequest!(target)).toEqual({
      url: "https://github.com/acme/widgets/pull/5946",
      number: 5946,
      branch: "workstation/its-own-name",
      tip: "pushed",
      unreachable: true,
    });
    expect(ghCalls().map((call) => call.split(" --head ")[1]?.split(" ")[0])).toEqual(["fsd/run-1", "workstation/its-own-name"]);
    // Asking moves nothing.
    expect(git(repo, "rev-parse", "refs/heads/fsd/run-1")).not.toBe(commit);
  });

  it("names the branch the checkout switched to only when a landing would catch the task's branch up to it", async () => {
    const { place, target } = await runOnItsOwnBranch();
    expect(await switchedBranch(target)).toBe("workstation/its-own-name");

    // Diverged: the task's branch has a commit the switched branch lacks, so a landing refuses it.
    git(place.cwd, "checkout", "-q", "fsd/run-1");
    expect(await switchedBranch(target)).toBeNull();
    git(place.cwd, "commit", "-q", "--allow-empty", "-m", "Only on the task's branch");
    git(place.cwd, "checkout", "-q", "workstation/its-own-name");
    expect(await switchedBranch(target)).toBeNull();

    git(place.cwd, "checkout", "-q", "--detach");
    expect(await switchedBranch(target)).toBeNull();
  });

  it("refuses a run that made no commits, before pushing anything", async () => {
    const h = host();
    const place = await h.provision({ kind: "repo", repo }, { place: ["run-1"], branch: "fsd/run-1" });
    const target = { cwd: place.cwd, branch: "fsd/run-1", baseRef: place.repo!.baseRef, baseCommit: place.repo!.baseCommit };

    for (const request of [{ kind: "pull-request", title: "t", body: "b", gh }, { kind: "merge" }] as const) {
      await expect(h.land!(target, request)).rejects.toMatchObject({
        reason: "no-commits",
        message: expect.stringContaining(`The run made no commits on "fsd/run-1"`),
      });
    }
    expect(() => upstream.rev("refs/heads/fsd/run-1")).toThrow();
    expect(ghCalls()).toEqual([]);
  });
});

/**
 * `merge-base --is-ancestor` answers no by exiting 1. A timeout, or a git that
 * can't read the repository, is no answer: read as no, it refuses a landing
 * that is fine, for a reason that isn't so.
 */
describe("a git probe that fails while a landing is judged", () => {
  const FAILED = "fatal: unable to read tree";

  /** From here on, a git call whose arguments hold `args` fails as a git that can't read the repository does. */
  function failGitAt(args: string): void {
    const bin = tempDir("land-git");
    const real = execFileSync("sh", ["-c", "command -v git"], { encoding: "utf8" }).trim();
    writeFileSync(join(bin, "git"), `#!/bin/sh\ncase "$*" in *"${args}"*) echo '${FAILED}' >&2; exit 128;; esac\nexec '${real}' "$@"\n`);
    chmodSync(join(bin, "git"), 0o755);
    vi.stubEnv("PATH", `${bin}:${process.env.PATH}`);
  }

  /** `gh` lists pull request 5946 open from `branch` at `head`, and none from any other. */
  function ghListing(branch: string, head: string): void {
    const open = JSON.stringify([{ number: 5946, url: "https://github.com/acme/widgets/pull/5946", baseRefName: "main", headRefOid: head }]);
    writeFileSync(gh, `#!/bin/sh\nprintf '%s\\n' "$*" >> '${ghLog}'\ncase "$*" in *"--head ${branch} "*) echo '${open}';; "pr list"*) echo '[]';; *) echo '${PR_URL}';; esac\n`);
    vi.stubEnv("PATH", `${join(gh, "..")}:${process.env.PATH}`);
  }

  const requests = () => [{ kind: "pull-request", title: "t", body: "b", gh }, { kind: "merge" }] as const;
  const refs = () => git(repo, "for-each-ref", "--format=%(refname) %(objectname)");

  /** A run whose commit is on a branch it named, beside the run's own. */
  async function runOnItsOwnBranch() {
    const { h, place } = await runWithCommit();
    git(place.cwd, "checkout", "-q", "-b", "its-own-name");
    git(place.cwd, "commit", "-q", "--allow-empty", "-m", "More of the run's change");
    const target = { cwd: place.cwd, branch: "fsd/run-1", baseRef: place.repo!.baseRef, baseCommit: place.repo!.baseCommit };
    return { h, target, from: git(repo, "rev-parse", "refs/heads/fsd/run-1"), tip: git(place.cwd, "rev-parse", "HEAD") };
  }

  it("says git failed, not that the checkout's branch and the run's each hold commits the other lacks", async () => {
    const { h, target } = await runOnItsOwnBranch();
    const before = refs();
    failGitAt("merge-base --is-ancestor");

    for (const request of requests()) await expect(h.land!(target, request)).rejects.toThrow(FAILED);
    await expect(h.existingPullRequest!(target)).rejects.toThrow(FAILED);
    expect(await switchedBranch(target)).toBeNull();
    expect(refs()).toBe(before);
    expect(ghCalls()).toEqual([]);
  });

  it("says git failed, not that the branch a run renamed its own to holds none of its commits", async () => {
    const { h, place } = await runWithCommit();
    git(place.cwd, "branch", "-m", "fsd/run-1", "short-name");
    const before = refs();
    failGitAt("merge-base --is-ancestor");

    const target = { cwd: place.cwd, branch: "fsd/run-1", baseCommit: place.repo!.baseCommit };
    for (const request of requests()) await expect(h.land!(target, request)).rejects.toThrow(FAILED);
    expect(refs()).toBe(before);
    expect(ghCalls()).toEqual([]);
  });

  it("opens no second pull request when it can't tell whether the run's own already holds its commits", async () => {
    const { h, target, from, tip } = await runOnItsOwnBranch();
    // The pull request's head holds the checkout's HEAD and one commit more.
    const head = git(repo, "commit-tree", "-p", tip, "-m", "Pushed since", `${tip}^{tree}`);
    ghListing("its-own-name", head);
    failGitAt(`merge-base --is-ancestor ${tip} ${head}`);

    await expect(h.land!({ ...target, ownPullRequests: [pullRequestKey({ host: "github.com", owner: "acme", name: "widgets", number: 5946 })] }, requests()[0])).rejects.toThrow(FAILED);
    expect(ghCalls().some((call) => call.startsWith("pr create"))).toBe(false);
    expect(() => upstream.rev("refs/heads/fsd/run-1")).toThrow();
    expect(git(repo, "rev-parse", "refs/heads/fsd/run-1")).toBe(from);
  });

  it("leaves out how the branch stands against its open pull request, rather than call them diverged", async () => {
    const { h, place, commit } = await runWithCommit();
    git(place.cwd, "commit", "-q", "--allow-empty", "-m", "made since the push");
    ghListing("fsd/run-1", commit);
    failGitAt("merge-base --is-ancestor");

    const found = await h.existingPullRequest!({ cwd: place.cwd, branch: "fsd/run-1" });
    expect(found).toMatchObject({ number: 5946 });
    expect(found).not.toHaveProperty("tip");
  });

  it("undoes nothing when it can't tell whether a finished merge took, says so, and finds it on a retry", async () => {
    const { h, target, tip } = await runOnItsOwnBranch();
    const path = process.env.PATH;
    // The merge fast-forwards `main` to the run's commit, so this is the check after it, and none before.
    failGitAt(`merge-base --is-ancestor ${tip} ${tip}`);

    await expect(h.land!(target, { kind: "merge" })).rejects.toMatchObject({
      reason: "merge-failed",
      message: expect.stringMatching(/finished merging .* couldn't be asked whether it took: fatal: unable to read tree\. Nothing was undone/),
    });
    expect(git(repo, "rev-parse", "HEAD")).toBe(tip);
    expect(existsSync(join(repo, "change.txt"))).toBe(true);

    vi.stubEnv("PATH", path);
    expect(await h.land!(target, { kind: "merge" })).toMatchObject({ kind: "merge", commit: tip });
  });

  it.each(["merge-base --is-ancestor", "rev-parse HEAD"])("keeps what the person staged after a finished merge when `git %s` fails", async (probe) => {
    await runWithCommit();
    const real = hostGitText(() => 30_000);
    const error = Object.assign(new Error(FAILED), { code: 128 });
    const failing = async (cwd: string, args: string[]) => {
      if (!args.join(" ").startsWith(probe)) return await real(cwd, args);
      // The merge is done; the person stages an edit to a file it didn't touch before git answers.
      writeFileSync(join(repo, "marker.txt"), "the person's staged edit\n");
      git(repo, "add", "marker.txt");
      throw error;
    };

    const merged = await mergeInCheckout(failing, real, repo, "fsd/run-1", { notRestored: () => new Error("not restored") });

    expect(merged).toEqual({ kind: "unconfirmed", error });
    expect(readFileSync(join(repo, "marker.txt"), "utf8")).toBe("the person's staged edit\n");
    expect(git(repo, "status", "--porcelain")).toBe("M  marker.txt");
  });
});

// A task that names an open pull request works on that one: its run starts from the pull request's head on a branch
// of its own, so an earlier task's checkout already on that branch is no obstacle, and its work lands there.
describe("a run started on an open pull request", () => {
  const HEAD = "workstation/earlier-work";
  const URL_42 = "https://github.com/acme/widgets/pull/42";

  /** `gh` answering for #42: `api` reads it, `pr list` lists it with `open`. */
  function ghWith({ state = "open", merged = false, from = "acme/widgets", open = true, head = "" } = {}) {
    const read = JSON.stringify({ html_url: URL_42, state, merged, head: { ref: HEAD, repo: { full_name: from } }, base: { ref: "main" } });
    const list = JSON.stringify(open ? [{ number: 42, url: URL_42, baseRefName: "main", isCrossRepository: false, headRefOid: head }] : []);
    writeFileSync(gh, `#!/bin/sh\nprintf '%s\\n' "$*" >> '${ghLog}'\nif [ "$1" = "api" ]; then echo '${read}'; else echo '${list}'; fi\n`);
  }

  /** The pull request's branch, pushed, and still checked out by the earlier task that made it. */
  async function onPullRequest() {
    const h = host();
    const earlier = await h.provision({ kind: "repo", repo }, { place: ["earlier"], branch: HEAD });
    writeFileSync(join(earlier.cwd, "earlier.txt"), "earlier\n");
    git(earlier.cwd, "add", ".");
    git(earlier.cwd, "commit", "-q", "-m", "Earlier work");
    git(earlier.cwd, "push", "-q", "origin", HEAD);
    const head = git(earlier.cwd, "rev-parse", "HEAD");
    ghWith({ head });
    const start = await h.pullRequestStart!(repo, 42, { gh });
    const place = await h.provision({ kind: "repo", repo, baseRef: start.baseRef }, { place: ["run-1"], branch: "fsd/run-1" });
    const target = { cwd: place.cwd, branch: "fsd/run-1", baseRef: place.repo!.baseRef, baseCommit: place.repo!.baseCommit, pullRequest: 42 };
    const commit = () => {
      writeFileSync(join(place.cwd, "more.txt"), "more\n");
      git(place.cwd, "add", ".");
      git(place.cwd, "commit", "-q", "-m", "More work");
      return git(place.cwd, "rev-parse", "HEAD");
    };
    return { h, start, place, head, target, commit };
  }

  it("starts at the pull request's head and pushes the work onto it, opening no other", async () => {
    const { h, start, place, head, target, commit } = await onPullRequest();
    expect(start).toEqual({ number: 42, url: URL_42, branch: HEAD, baseRef: `origin/${HEAD}` });
    expect(place.repo!.baseCommit).toBe(head);
    const made = commit();

    expect(await h.landWays!(target)).toEqual(["pull-request"]);
    vi.stubEnv("PATH", `${join(gh, "..")}:${process.env.PATH}`);
    expect(await h.existingPullRequest!(target)).toEqual({ url: URL_42, number: 42, branch: HEAD, tip: "ahead" });

    const landed = await h.land!(target, { kind: "pull-request", title: "t", body: "b", gh });
    expect(landed).toMatchObject({ kind: "pull-request", number: 42, branch: HEAD, base: "main", existing: true });
    expect(upstream.rev(`refs/heads/${HEAD}`)).toBe(made);
    expect(() => upstream.rev("refs/heads/fsd/run-1")).toThrow();
    expect(ghCalls().filter((call) => call.startsWith("pr create"))).toEqual([]);
  });

  it("pushes nothing and opens none once the pull request closed, and never merges here", async () => {
    const { h, head, target, commit } = await onPullRequest();
    commit();
    ghWith({ open: false });
    await expect(h.land!(target, { kind: "pull-request", title: "t", body: "b", gh })).rejects.toMatchObject({ reason: "pull-request-gone" });
    await expect(h.land!(target, { kind: "merge" })).rejects.toMatchObject({ reason: "pull-request-run" });
    expect(upstream.rev(`refs/heads/${HEAD}`)).toBe(head);
    expect(() => upstream.rev("refs/heads/fsd/run-1")).toThrow();
  });

  it("never overwrites commits someone pushed to the pull request since", async () => {
    const { h, target, commit } = await onPullRequest();
    commit();
    const other = join(tempDir("land-other"), "repo");
    git(join(other, ".."), "clone", "-q", "--branch", HEAD, upstream.url, other);
    git(other, "-c", "user.name=O", "-c", "user.email=o@example.com", "commit", "-q", "--allow-empty", "-m", "Theirs");
    git(other, "push", "-q", "origin", HEAD);
    await expect(h.land!(target, { kind: "pull-request", title: "t", body: "b", gh })).rejects.toMatchObject({ reason: "push-failed" });
    expect(upstream.rev(`refs/heads/${HEAD}`)).toBe(git(other, "rev-parse", "HEAD"));
  });

  it("reads it as the account it pushes as, which may be the only one that can see it", async () => {
    vi.stubEnv("GH_TOKEN", "gh_person");
    ghWith();
    writeFileSync(gh, readFileSync(gh, "utf8").replace("#!/bin/sh\n", `#!/bin/sh\n[ "$GH_TOKEN" = ghp_agents ] || { echo 'HTTP 404' >&2; exit 1; }\n`));
    const h = localWorkspaceHost({
      root,
      remotes: { allow: [] },
      localRepositories: [repo],
      source: () => ({ kind: "repo", repo }),
      pullRequestRepo: () => GITHUB_REPO,
      pullRequestsAs: { token: "ghp_agents" },
    });
    expect(await h.pullRequestStart!(repo, 42, { gh })).toMatchObject({ number: 42, branch: HEAD });
    await expect(host().pullRequestStart!(repo, 42, { gh })).rejects.toMatchObject({ reason: "pull-request-unreadable" });
  });

  it("says whether the account it pushes as opened one, and rejects when GitHub can't say", async () => {
    const answers = (author: string | null, login: string | null) =>
      writeFileSync(
        gh,
        `#!/bin/sh\ncase "$*" in\n  *pulls/42) echo '${JSON.stringify({ html_url: URL_42, state: "open", user: author === null ? null : { login: author }, head: {}, base: {} })}' ;;\n  *user) ${login === null ? "echo 'HTTP 403' >&2; exit 1" : `echo '{"login":"${login}"}'`} ;;\nesac\n`,
      );
    const h = host();
    answers("Octo", "octo");
    expect(await h.openedPullRequest!(repo, 42, { gh })).toBe(true);
    answers("someone", "octo");
    expect(await h.openedPullRequest!(repo, 42, { gh })).toBe(false);
    answers(null, "octo");
    expect(await h.openedPullRequest!(repo, 42, { gh })).toBe(false);
    answers("octo", null);
    await expect(h.openedPullRequest!(repo, 42, { gh })).rejects.toThrow();
  });

  it("refuses to start on one whose branch name a shell could run, since the run is told a push command naming it", async () => {
    const h = host();
    for (const branch of ["fix$(id)", "fix`id`", "fix;id", "fix|id", "fix&id", "fix>id", "fix'id"]) {
      const answer = join(root, "answer.json");
      writeFileSync(answer, JSON.stringify({ html_url: URL_42, state: "open", merged: false, head: { ref: branch, repo: { full_name: "acme/widgets" } }, base: { ref: "main" } }));
      writeFileSync(gh, `#!/bin/sh\ncat '${answer}'\n`);
      await expect(h.pullRequestStart!(repo, 42, { gh }), branch).rejects.toMatchObject({ reason: "pull-request-unsupported" });
    }
  });

  it("refuses to start on one that is merged, closed or from a fork", async () => {
    const h = host();
    ghWith({ state: "closed", merged: true });
    await expect(h.pullRequestStart!(repo, 42, { gh })).rejects.toMatchObject({ reason: "pull-request-gone" });
    ghWith({ state: "closed" });
    await expect(h.pullRequestStart!(repo, 42, { gh })).rejects.toMatchObject({ reason: "pull-request-gone" });
    ghWith({ from: "someone/widgets" });
    await expect(h.pullRequestStart!(repo, 42, { gh })).rejects.toMatchObject({ reason: "pull-request-unsupported" });
  });
});
