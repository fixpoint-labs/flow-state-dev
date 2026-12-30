/**
 * The run's checkout — where it is, how it is made, and who holds it.
 */
import { describe, expect, it, afterEach } from "vitest";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { execFileSync } from "node:child_process";
import { tmpdir } from "node:os";
import { basename, dirname, join, resolve } from "node:path";
import {
  acquireCheckout,
  branchFor,
  checkoutPathFor,
  freeRunLocation,
  runIdentityKey,
  harnessTaskId,
  locationFor,
  placeFor,
  provisionCheckout,
  runTaskBoardSegment,
  type RunLocation,
  type RunPrincipal,
  assertBranchPrefix,
  encodeSegment,
  isStrictlyInside,
  releaseCheckout,
  taskIssueSegment,
  runIssueSegment,
  followUpRootId,
} from "../src/workspace";
import { localRepoWorkspaceHost, WorkspaceRefusedError } from "@flow-state-dev/workspace";
import { seedRepo } from "./fixtures";
import { ASK_MARKER_DIR } from "../src/ask";
import { RUN_FILES_EXCLUDE_RULE } from "../src/run-files";
import { REPLY_DIR } from "../src/replies";

/** The one repository a test's runs are cut from, and where their checkouts go. */
interface FixedRepo {
  root: string;
  sourceRepo: string;
  baseRef: string;
  provisionTimeoutMs?: number;
}

/** The workspace host over a test's repository. */
function hostOf(repo: FixedRepo, now?: () => number) {
  return localRepoWorkspaceHost({
    root: repo.root,
    repo: repo.sourceRepo,
    baseRef: repo.baseRef,
    ...(repo.provisionTimeoutMs !== undefined ? { provisionTimeoutMs: repo.provisionTimeoutMs } : {}),
    ...(now !== undefined ? { now } : {}),
  });
}

/** Provision one run's checkout of a test's repository. */
function provision(repo: FixedRepo, location: RunLocation, now?: () => number) {
  return provisionCheckout(hostOf(repo, now), { kind: "repo", repo: resolve(repo.sourceRepo), baseRef: repo.baseRef }, location);
}

/** Where one run's checkout of a test's repository goes. */
const pathOf = (repo: FixedRepo, location: RunLocation): string => checkoutPathFor(repo.root, location);

const dirs: string[] = [];
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

/** The principal every existing behaviour runs as, unless it says otherwise. */
const ALICE: RunPrincipal = { orgId: "org_a", userId: "alice" };
/** The epic every existing behaviour runs under, unless it says otherwise. */
const EPIC = "conductor-tasks-test-epic";

/** One run's location, defaulting to ALICE under EPIC. */
const at = (issue: string, phase: string, over: Partial<RunLocation> = {}): RunLocation => ({
  principal: ALICE,
  epic: EPIC,
  issue,
  phase,
  ...over,
});

function workspace(): FixedRepo {
  const dir = mkdtempSync(join(tmpdir(), "conductor-ws-"));
  dirs.push(dir);
  const sourceRepo = join(dir, "repo");
  execFileSync("mkdir", ["-p", sourceRepo]);
  seedRepo(sourceRepo);
  return { root: join(dir, "checkouts"), sourceRepo, baseRef: "main" };
}

describe("where the checkout is — derived, never read back", () => {
  it("gives one issue-phase the same directory every time it is asked", () => {
    // The property that closes the session-scope gap: a task woken in a NEW
    // coordinator session sees the board row and not the previous run record,
    // so anything that READ the path from that record would silently start the
    // retry from nothing — which is exactly the carry-forward the retry budget
    // is priced on. A pure function of the durable task has nothing to lose.
    const config = workspace();
    expect(pathOf(config, at("FIX-1219", "implement"))).toBe(
      pathOf(config, at("FIX-1219", "implement")),
    );
    expect(pathOf(config, at("FIX-1219", "implement"))).not.toBe(
      pathOf(config, at("FIX-1220", "implement")),
    );
    expect(pathOf(config, at("FIX-1219", "implement"))).not.toBe(
      pathOf(config, at("FIX-1219", "review")),
    );
  });

  it("refuses a segment that could climb out of the root", () => {
    // BP-031's other half. The derivation's inputs ride on the task's typed
    // payload, which the model-facing `updateTask` cannot patch — but a caller
    // that skipped the schema must still not be able to escape, and two
    // distinct issues must never collapse onto one directory (that would be
    // obligation B's harm arriving through the door meant to prevent it).
    const config = workspace();
    for (const bad of ["../escape", "a/b", "..", ".", "", "with space", "/abs"]) {
      // Issue and phase are OURS, so the grammar is legitimate there.
      expect(() => pathOf(config, at(bad, "implement"))).toThrow(/not a usable identity segment/);
      expect(() => branchFor(at("FIX-1", bad))).toThrow(/not a usable identity segment/);
    }
  });
});

describe("provisioning", () => {
  it("is idempotent, and the second call leaves uncommitted work untouched", async () => {
    const config = workspace();
    const first = await provision(config, at("FIX-1219", "implement"));
    expect(first.created).toBe(true);

    writeFileSync(join(first.path, "wip.txt"), "half done");
    const second = await provision(config, at("FIX-1219", "implement"));

    expect(second.path).toBe(first.path);
    expect(second.created).toBe(false);
    // Asserted on the WORK still being there, not on a call count — the promise
    // is that nothing reset, forced, cleaned, or deleted.
    expect(readFileSync(join(first.path, "wip.txt"), "utf8")).toBe("half done");
  });

  it("starts a new run from the source repository's upstream when it is ahead of main", async () => {
    // The fixed `sourceRepo` goes through the same host path as the Lab: a
    // person who hasn't pulled still gets a run cut from the current base.
    const config = workspace();
    const git = (cwd: string, ...args: string[]) =>
      execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", ...args], { cwd, encoding: "utf8" }).trim();
    const upstream = join(config.root, "..", "upstream.git");
    git(config.sourceRepo, "clone", "-q", "--bare", config.sourceRepo, upstream);
    git(config.sourceRepo, "remote", "set-url", "origin", upstream);
    git(config.sourceRepo, "fetch", "-q", "origin");
    git(config.sourceRepo, "branch", "-q", "--set-upstream-to=origin/main", "main");
    const teammate = join(config.root, "..", "teammate");
    git(join(config.root, ".."), "clone", "-q", upstream, teammate);
    git(teammate, "commit", "-q", "--allow-empty", "-m", "merged upstream");
    git(teammate, "push", "-q", "origin", "main");
    const merged = git(teammate, "rev-parse", "HEAD");
    const localMain = git(config.sourceRepo, "rev-parse", "main");

    const checkout = await provision(config, at("FIX-1219", "implement"));

    expect(git(checkout.path, "rev-parse", "HEAD")).toBe(merged);
    expect(git(config.sourceRepo, "rev-parse", "main")).toBe(localMain);
  });

  it("puts the checkout on its own branch", async () => {
    const config = workspace();
    const checkout = await provision(config, at("FIX-1219", "implement"));
    const head = execFileSync("git", ["rev-parse", "--abbrev-ref", "HEAD"], {
      cwd: checkout.path,
      encoding: "utf8",
    }).trim();
    // A run's own short name, the same one its folder carries.
    expect(head).toBe(branchFor(at("FIX-1219", "implement")));
    expect(head).toBe(`fsd/${basename(checkout.path)}`);
  });

  it("fails loudly when the branch was deleted underneath", async () => {
    // Never silently create a divergent branch: the tree may hold uncommitted
    // work, and a fresh branch off the base ref would diverge from whatever the
    // deleted one pointed at.
    const config = workspace();
    const checkout = await provision(config, at("FIX-1219", "implement"));
    writeFileSync(join(checkout.path, "wip.txt"), "half done");
    // `git branch -D` refuses a branch that is checked out in a worktree, which
    // is exactly the state this test needs — so the ref is deleted directly,
    // reproducing "somebody removed the branch from under a live checkout".
    execFileSync("git", ["update-ref", "-d", `refs/heads/${checkout.branch}`], {
      cwd: config.sourceRepo,
      stdio: "pipe",
    });

    await expect(provision(config, at("FIX-1219", "implement"))).rejects.toThrow(
      /no longer exists/,
    );
    expect(existsSync(join(checkout.path, "wip.txt"))).toBe(true);
  });

  it("does not report a deleted branch when the probe itself failed", async () => {
    // The branch check was a blanket `catch { return false }`, so a probe that
    // timed out, could not spawn git, or met an unreadable repository answered
    // the same as a ref that is genuinely gone.
    //
    // Both readings of that `false` are wrong. Here on the reuse path the caller
    // announces a branch someone deleted, sending whoever reads it after a
    // deletion that never happened; on the fresh path it takes `worktree add -b`
    // and collides with the branch that does exist. Either way the attempt is
    // charged for an infrastructure failure — the category error the ownership
    // wait goes out of its way to refuse, arriving through a `catch`.
    //
    // The branch here is NOT deleted. Only the probe is broken: the source repo
    // is pointed at a directory git cannot read as a repository, which is one of
    // the real shapes (exit 128, unkilled) rather than a hand-made error object.
    const config = workspace();
    const checkout = await provision(config, at("FIX-1219", "implement"));
    writeFileSync(join(checkout.path, "wip.txt"), "half done");

    const notARepo = mkdtempSync(join(tmpdir(), "conductor-not-a-repo-"));
    dirs.push(notARepo);
    const broken = { ...config, sourceRepo: notARepo };

    const failure = await provision(broken, at("FIX-1219", "implement")).then(
      () => undefined,
      (err: unknown) => err as Error,
    );

    expect(failure).toBeDefined();
    expect(failure?.message).toMatch(/could not determine whether branch/);
    // The load-bearing half: it must NOT claim a deletion. A wrong cause here is
    // worse than a bare failure, because it reads as actionable.
    expect(failure?.message).not.toMatch(/no longer exists/);
    // The real reason survives rather than being flattened into the verdict.
    expect(failure?.cause).toBeDefined();
    expect(existsSync(join(checkout.path, "wip.txt"))).toBe(true);
  });
});

const bounds = { waitMs: 2_000, pollMs: 10, staleAfterMs: 60_000 };

describe("the containment rule guarding the only recursive removal", () => {
  // `provisionCheckout` clears a half-created tree — a directory git left behind
  // when `worktree add` was killed mid-run. That is a recursive `rmSync`, and the
  // only thing standing between it and the wrong directory is this predicate.
  //
  // It was a `startsWith(`${root}/`)` prefix test. Each case below is a way a
  // prefix test answers wrongly, and the two refusal cases are the ones that
  // matter most: a refusal here leaves the partial tree in place, so every later
  // attempt meets it again and spends a retry on it.

  it("accepts an ordinary checkout under the root", () => {
    expect(isStrictlyInside("/ws/FIX-1--implement", "/ws")).toBe(true);
    expect(isStrictlyInside("/ws/nested/deeper", "/ws")).toBe(true);
  });

  it("refuses the root itself rather than clearing every checkout in it", () => {
    // The prefix test short-circuited on equality and let this through, so a
    // caller arriving with the root as its checkout path would have had
    // `rmSync(root, { recursive: true })` run against the directory holding
    // every other checkout. The guard exists for exactly the caller that does
    // not exist yet, which is the caller it admitted.
    expect(isStrictlyInside("/ws", "/ws")).toBe(false);
  });

  it("accepts a child when the root is the filesystem root", () => {
    // `${root}/` is `//` here, which no resolved absolute path starts with, so
    // the prefix test refused every child of a `/` root.
    expect(isStrictlyInside("/anything", "/")).toBe(true);
  });

  it("refuses a sibling whose name merely starts with the root", () => {
    expect(isStrictlyInside("/ws-elsewhere/tree", "/ws")).toBe(false);
  });

  it("refuses a path that climbs out, and keeps one that only looks like it", () => {
    expect(isStrictlyInside("/elsewhere", "/ws")).toBe(false);
    // `..` is a segment, not a prefix. A directory named `..conductor` is an
    // ordinary child, and comparing the string prefix would have refused it.
    expect(isStrictlyInside("/ws/..conductor", "/ws")).toBe(true);
  });
});

describe("a cancelled attempt stops waiting for the tree", () => {
  it("gives up the wait instead of polling out the whole window", async () => {
    // Shutdown, or a lease renewal reporting the claim lost, propagates through
    // `ctx.signal`. An ordinary sleep ignores it, so a stale attempt polled for
    // the entire ownership window and could still go on to acquire and provision
    // a tree whose result it can no longer record. That window is now the run's
    // deadline plus provisioning plus slack, so ignoring the signal costs a
    // replacement the better part of an hour.
    //
    // The bound here is deliberately long: a test that passed because the wait
    // expired would prove nothing, so the ONLY thing that can end this call in
    // time is the signal.
    const dir = mkdtempSync(join(tmpdir(), "conductor-cancel-"));
    dirs.push(dir);
    const checkout = join(dir, "tree");
    const held = await acquireCheckout(checkout, "the holder", {
      waitMs: 1_000,
      pollMs: 10,
      staleAfterMs: 600_000,
    });

    const controller = new AbortController();
    const waiting = acquireCheckout(
      checkout,
      "the waiter",
      { waitMs: 600_000, pollMs: 10, staleAfterMs: 600_000 },
      Date.now,
      controller.signal,
    );

    setTimeout(() => controller.abort(), 50);
    await expect(waiting).rejects.toThrow(/was cancelled/);

    // The holder still owns the tree: a cancelled waiter must not have taken or
    // cleared anything on its way out.
    expect(existsSync(`${checkout}.lock`)).toBe(true);
    releaseCheckout(held);
  });

  it("does not wait at all when it is already cancelled", async () => {
    // The signal can already be aborted when the step is entered. Checked before
    // the first create, not only in the sleep, or a cancelled attempt still takes
    // the lock on its very first pass — which is the acquisition this exists to
    // prevent.
    const dir = mkdtempSync(join(tmpdir(), "conductor-cancel2-"));
    dirs.push(dir);
    const checkout = join(dir, "tree");

    await expect(
      acquireCheckout(
        checkout,
        "already gone",
        { waitMs: 60_000, pollMs: 10, staleAfterMs: 600_000 },
        Date.now,
        AbortSignal.abort(),
      ),
    ).rejects.toThrow(/was cancelled/);

    expect(existsSync(`${checkout}.lock`)).toBe(false);
  });

  it("honours waitMs even when the poll interval is larger than it", async () => {
    // The bound in the error message, and the one the drain budget is sized
    // from, is `waitMs`. The loop checked the deadline and THEN slept a whole
    // `pollMs`, so a poll interval larger than what remained overshot by the
    // difference — and disposal, which accounts only for `waitMs`, could expire
    // while acquisition was still sleeping.
    //
    // Cancellation is a different exit and is covered above; this is ordinary
    // expiry, which needs the clock rather than the signal.
    const dir = mkdtempSync(join(tmpdir(), "conductor-overshoot-"));
    dirs.push(dir);
    const checkout = join(dir, "tree");
    const held = await acquireCheckout(checkout, "the holder", {
      waitMs: 1_000,
      pollMs: 10,
      staleAfterMs: 600_000,
    });

    const startedAt = Date.now();
    await expect(
      acquireCheckout(checkout, "the waiter", {
        waitMs: 30,
        pollMs: 2_000,
        staleAfterMs: 600_000,
      }),
    ).rejects.toThrow(/waited 30ms/);
    const elapsed = Date.now() - startedAt;

    // Generous against a slow runner, and still far inside the 2s the
    // uncapped sleep would have taken.
    expect(elapsed).toBeLessThan(1_000);

    releaseCheckout(held);
  });

  it("observes the signal without waiting out the poll interval", async () => {
    // The two tests above both run at `pollMs: 10`, so they pass whether or not
    // the sleep itself is abortable — ten milliseconds of lag is invisible. That
    // makes the responsiveness of the wait a function of `pollMs`, which is a
    // caller-set public option: at a large but perfectly valid interval, a
    // cancelled attempt keeps a replacement waiting for the whole interval.
    //
    // So this one sets `pollMs` far past any tolerable delay. The waiter reaches
    // the sleep, and from there the ONLY thing that can end the call inside the
    // assertion is `abort` waking the sleep — the poll interval and the deadline
    // are both ten minutes out.
    const dir = mkdtempSync(join(tmpdir(), "conductor-cancel3-"));
    dirs.push(dir);
    const checkout = join(dir, "tree");
    const held = await acquireCheckout(checkout, "the holder", {
      waitMs: 1_000,
      pollMs: 10,
      staleAfterMs: 600_000,
    });

    const controller = new AbortController();
    const startedAt = Date.now();
    const waiting = acquireCheckout(
      checkout,
      "the waiter",
      { waitMs: 600_000, pollMs: 600_000, staleAfterMs: 600_000 },
      Date.now,
      controller.signal,
    );

    setTimeout(() => controller.abort(), 50);
    await expect(waiting).rejects.toThrow(/was cancelled/);
    expect(Date.now() - startedAt).toBeLessThan(5_000);

    expect(existsSync(`${checkout}.lock`)).toBe(true);
    releaseCheckout(held);
  });
});

describe("a relative workspace root still lands in one place", () => {
  it("provisions where every other consumer looks", async () => {
    // Reproduced before fixing: the derived path is consumed from two different
    // working directories. The lock, the existence check, the recorded path and
    // the agent's `cwd` all resolve it against the DISPATCHER's directory, while
    // `git worktree add` runs with `cwd: config.sourceRepo`. With a relative
    // root the worktree landed under the source repo and everything else looked
    // for it under the dispatcher — so the agent got a directory that does not
    // exist, and no retry recovers because the derivation is stable and stably
    // wrong.
    const dir = mkdtempSync(join(tmpdir(), "conductor-rel-"));
    dirs.push(dir);
    const sourceRepo = join(dir, "repo");
    execFileSync("mkdir", ["-p", sourceRepo]);
    seedRepo(sourceRepo);

    const dispatcher = join(dir, "dispatcher");
    execFileSync("mkdir", ["-p", dispatcher]);
    const previous = process.cwd();
    process.chdir(dispatcher);
    try {
      // Relative, exactly as `CONDUCTOR_CHECKOUTS=checkouts` supplies it.
      const config = { root: "checkouts", sourceRepo, baseRef: "main" };
      const location = at("FIX-1219", "implement");

      const checkout = await provision(config, location);

      // The one property that matters: the path the rest of the system will use
      // is the path git actually created. Asserted through `checkoutPathFor`
      // rather than against a literal, since that is what the lock, the run
      // record and the agent `cwd` all derive from.
      expect(checkout.path).toBe(pathOf(config, location));
      expect(existsSync(join(checkout.path, ".git"))).toBe(true);
      // And NOT under the source repository, which is where it used to go.
      expect(existsSync(join(sourceRepo, "checkouts"))).toBe(false);
    } finally {
      process.chdir(previous);
    }
  });
});

describe("a relative source repository is still the repository on this machine", () => {
  it("provisions from it rather than refusing it as a remote", async () => {
    // A fixed config spelled `{ sourceRepo: "./repo" }` worked before runs went
    // through the workspace host, which takes only an absolute path as a
    // repository on this machine and judges anything else a remote.
    const dir = mkdtempSync(join(tmpdir(), "conductor-relrepo-"));
    dirs.push(dir);
    execFileSync("mkdir", ["-p", join(dir, "repo")]);
    seedRepo(join(dir, "repo"));

    const previous = process.cwd();
    process.chdir(dir);
    try {
      const config = { root: join(dir, "checkouts"), sourceRepo: "./repo", baseRef: "main" };
      const location = at("FIX-1219", "implement");

      const checkout = await provision(config, location);

      expect(checkout.path).toBe(pathOf(config, location));
      expect(existsSync(join(checkout.path, ".git"))).toBe(true);
    } finally {
      process.chdir(previous);
    }
  });
});

describe("a half-created checkout does not brick every retry", () => {
  // Measured with a real `SIGTERM` to `git worktree add`, which is exactly how
  // the provisioning budget ends it: the target is left present, partly
  // populated, and WITHOUT `.git`. The next attempt then took the create arm
  // again and git refused with `fatal: '<path>' already exists` — on both arms,
  // since the killed run also leaves the branch behind — and `worktree prune`
  // did not clear it, because the leftover is a tree rather than bookkeeping.
  // So the whole remaining retry budget went on a leftover no retry could fix.

  it("recreates a checkout whose creation was interrupted", async () => {
    const config = workspace();
    const location = at("FIX-1219", "implement");
    const path = pathOf(config, location);

    // The exact leftover shape: the directory, some content, no `.git`, and the
    // marker the provision wrote before calling `worktree add`. The marker is
    // part of the shape rather than test scaffolding — it is what makes this an
    // interrupted provision rather than a directory of unknown origin.
    mkdirSync(join(path, "src"), { recursive: true });
    writeFileSync(join(path, "src", "partial.ts"), "half written");
    writeFileSync(`${path}.provisioning`, "");
    expect(existsSync(join(path, ".git"))).toBe(false);

    const checkout = await provision(config, location);

    expect(checkout.created).toBe(true);
    expect(existsSync(join(checkout.path, ".git"))).toBe(true);
    // The leftover is gone rather than merged into the new tree.
    expect(existsSync(join(checkout.path, "src", "partial.ts"))).toBe(false);
  });

  it("recreates it even when the interrupted run left the branch behind", () => {
    // The arm the retry actually takes. A killed `worktree add -b` still
    // creates the ref, so the next attempt goes down the "branch exists" path —
    // which failed on the leftover directory in exactly the same way.
    const config = workspace();
    const location = at("FIX-1219", "implement");
    const path = pathOf(config, location);
    const branch = branchFor(location);

    execFileSync("git", ["branch", branch, "main"], { cwd: config.sourceRepo, stdio: "pipe" });
    mkdirSync(path, { recursive: true });
    writeFileSync(join(path, "leftover"), "x");
    writeFileSync(`${path}.provisioning`, "");

    return expect(provision(config, location)).resolves.toMatchObject({
      created: true,
      branch,
    });
  });

  it("recreates a marked checkout whose tree agrees it is half-built", async () => {
    // **This assertion is the inverse of the one it replaces, and the reason is
    // a measurement.** The old rule made `.git` the witness that provisioning
    // finished, so a marked checkout carrying `.git` was reused and the marker
    // cleared on the way past.
    //
    // `git worktree add` killed mid-checkout does not respect that rule. Killing
    // one against a 400-file repository left `.git` present, HEAD on the
    // expected branch, the worktree registered — and 241 files populated with
    // 401 staged deletions in the index. The old rule hands exactly that to the
    // agent, whose first commit then deletes the 159 files the checkout never
    // received.
    //
    // So `.git` alone does not authorise reuse. Neither does the marker alone
    // authorise deletion: it sits in the workspace root, where the coding agent
    // can write it. What authorises deletion is the two of them AGREEING — a
    // marker, and a tree that independently reports tracked files missing. That
    // combination is a provision that did not finish, and recreating it costs a
    // provision and can lose nothing. The case where they disagree is the test
    // below.
    const config = workspace();
    const location = at("FIX-1219", "implement");
    const first = await provision(config, location);

    // The half-finished add, staged as it actually looks: `.git` and the branch
    // are real and a TRACKED FILE IS MISSING from the working tree, which is
    // what a killed `worktree add` leaves behind and what `git ls-files
    // --deleted` reports. The marker alone is no longer enough — it is writable
    // by anything with access to the workspace root, the coding agent included —
    // so the tree has to agree that it is half-built.
    //
    // **Only a deletion.** An earlier version of this fixture also wrote an
    // untracked file, which a killed `worktree add` cannot leave — it writes
    // tracked files and stops. Staging content here made the fixture describe a
    // tree that does not occur, and it now disqualifies itself, which is the
    // point of the second condition.
    rmSync(join(first.path, "tracked.txt"));
    writeFileSync(`${first.path}.provisioning`, "");

    const second = await provision(config, location);
    expect(second.created).toBe(true);
    expect(existsSync(`${first.path}.provisioning`)).toBe(false);
    // The tree was rebuilt rather than handed on with a file missing.
    expect(readFileSync(join(second.path, "tracked.txt"), "utf8")).toBe(
      "content the checkout should carry\n",
    );

    // And what the old test was protecting still holds, by a better route: the
    // marker cannot survive to re-arm a later deletion, because this provision
    // acted on it. A subsequent `.git` removal is refused, not cleared.
    writeFileSync(join(second.path, "uncommitted.txt"), "the last attempt's work");
    rmSync(join(second.path, ".git"), { recursive: true, force: true });
    await expect(provision(config, location)).rejects.toThrow(
      /no record of an interrupted provision/,
    );
    expect(readFileSync(join(second.path, "uncommitted.txt"), "utf8")).toBe(
      "the last attempt's work",
    );
  });

  it("refuses a marked checkout holding work, even with a tracked file deleted", async () => {
    // **The corroborator on its own is not enough, and this is the case that
    // shows it.** `git ls-files --deleted` reports index-present, worktree-absent
    // files — and an agent that deletes or renames a tracked file during ordinary
    // implementation work produces exactly that reading. Pair it with a marker
    // the agent can write and the guard against losing carry-forward work becomes
    // a way to lose it.
    //
    // So a deletion is believed only in a tree that holds nothing else. Here the
    // tree has both: a deleted tracked file AND an agent's uncommitted work, which
    // is a shape a killed `worktree add` cannot produce.
    const config = workspace();
    const location = at("FIX-1219", "implement");
    const first = await provision(config, location);

    rmSync(join(first.path, "tracked.txt"));
    writeFileSync(join(first.path, "uncommitted.txt"), "the last attempt's work");
    writeFileSync(`${first.path}.provisioning`, "");

    await expect(provision(config, location)).rejects.toThrow(
      /says a provision was interrupted, but the checkout/,
    );
    // The load-bearing assertion: the work is still there.
    expect(readFileSync(join(first.path, "uncommitted.txt"), "utf8")).toBe(
      "the last attempt's work",
    );
  });

  it("refuses a marked checkout whose tree is complete", async () => {
    // **The forged marker.** The marker is a file in the workspace root, beside
    // the checkout, and the coding agent has a shell — so it can create one at
    // any point, including in a tree holding a whole attempt's work. Believing it
    // on its own means a recursive delete of exactly what the reuse design exists
    // to protect.
    //
    // Here the two signals disagree: a marker says a provision was interrupted,
    // and the tree says every tracked file is present. Deleting would destroy work
    // that is definitely real to honour a marker that might not be; reusing would
    // ignore a marker that might be. So neither happens — the operator is told,
    // and the tree is left exactly as it was found.
    const config = workspace();
    const location = at("FIX-1219", "implement");
    const first = await provision(config, location);
    writeFileSync(join(first.path, "uncommitted.txt"), "the last attempt's work");

    writeFileSync(`${first.path}.provisioning`, "");

    await expect(provision(config, location)).rejects.toThrow(
      /says a provision was interrupted, but the checkout/,
    );
    // The load-bearing assertions: nothing was deleted, and the marker was not
    // quietly cleared either — a refusal that consumed the evidence would let the
    // next attempt sail past into a reuse this one just declined to make.
    expect(readFileSync(join(first.path, "uncommitted.txt"), "utf8")).toBe(
      "the last attempt's work",
    );
    expect(readFileSync(join(first.path, "tracked.txt"), "utf8")).toBe(
      "content the checkout should carry\n",
    );
    expect(existsSync(`${first.path}.provisioning`)).toBe(true);
  });

  it("keeps a tree whose `.git` went missing without an interrupted provision", async () => {
    // The inference this branch used to make was `no .git` → `nobody ever worked
    // here`. That does not hold: the run holds an agent with shell access, so
    // removing or renaming `.git` inside its own checkout is reachable — a
    // cleanup script, or an agent deciding to start over. The tree then looks
    // exactly like an interrupted provision while holding real uncommitted work,
    // and clearing it destroys the thing the whole reuse design is priced on.
    //
    // Staged on a REAL checkout rather than a hand-made directory, because the
    // point is that a genuine tree can reach this state.
    const config = workspace();
    const location = at("FIX-1219", "implement");
    const first = await provision(config, location);
    writeFileSync(join(first.path, "uncommitted.txt"), "the last attempt's work");

    // The agent removes its own `.git`. Provisioning is long finished, so there
    // is no marker — which is exactly what separates this from the case above.
    rmSync(join(first.path, ".git"), { recursive: true, force: true });
    expect(existsSync(`${first.path}.provisioning`)).toBe(false);

    await expect(provision(config, location)).rejects.toThrow(
      /no record of an interrupted provision/,
    );
    // The load-bearing assertion: the work is still there.
    expect(readFileSync(join(first.path, "uncommitted.txt"), "utf8")).toBe(
      "the last attempt's work",
    );
  });

  it("still refuses to clear a real checkout", async () => {
    // The guard rail on the rule. `.git` is the witness that git finished
    // setup, so a tree that HAS it is a usable checkout holding the last
    // attempt's work — and this module never resets one. Provisioning it again
    // must return it untouched.
    const config = workspace();
    const location = at("FIX-1219", "implement");
    const first = await provision(config, location);
    writeFileSync(join(first.path, "uncommitted.txt"), "the last attempt's work");

    const second = await provision(config, location);

    expect(second.created).toBe(false);
    expect(readFileSync(join(second.path, "uncommitted.txt"), "utf8")).toBe(
      "the last attempt's work",
    );
  });

  it("refuses to clear anything outside the workspace root", async () => {
    // A guard on a destructive call. The path is derived under `config.root`,
    // and this keeps that true for a future caller that arrives another way.
    const config = workspace();
    const outside = mkdtempSync(join(tmpdir(), "conductor-outside-"));
    dirs.push(outside);
    mkdirSync(join(outside, "t0"), { recursive: true });

    await expect(
      provision({ ...config, root: join(config.root, "..", "elsewhere") }, {
        ...at("FIX-1219", "implement"),
      }),
    ).resolves.toBeDefined();
  });
});

describe("provisioning is bounded as ONE operation", () => {
  // The defect: `provisionTimeoutMs` was a PER-CALL timeout while the ownership
  // arithmetic read it as the whole provisioning budget. The fresh-checkout path
  // runs three git commands back to back — `worktree prune`, a `rev-parse` to
  // test the branch, then `worktree add` — so a bound of N permitted a real hold
  // of 3N. A live attempt could still be inside `worktree add` when its lock was
  // declared stale, and a reclaimed attempt could take the same tree.
  //
  // These drive the injectable clock rather than real time, so the arithmetic is
  // what is under test and nothing here depends on how fast git happens to be.
  // The per-call timeouts handed to git stay large (tens of seconds), so a
  // failure is the budget and never a killed command.
  const CLOCK_STEP = 25_000;

  function steppingClock(step = CLOCK_STEP): () => number {
    let t = 0;
    return () => {
      const at = t;
      t += step;
      return at;
    };
  }

  it("spends ONE budget across every command, not one per command", async () => {
    // Budget 60s, clock +25s per reading. The third command's draw is what
    // exhausts it — which is precisely the command a per-call bound would have
    // funded in full.
    const config = { ...workspace(), provisionTimeoutMs: 60_000 };

    await expect(
      provision(config, at("FIX-1219", "implement"), steppingClock()),
    ).rejects.toThrow(/provisioning exceeded its budget/);
  });

  it("bounds the REUSE path too, which runs fewer commands", async () => {
    // Two commands rather than three, so it needs a tighter clock to exhaust —
    // and it must still be bounded, or the cheaper path silently escapes the
    // rule. Provision once with room to spare, then re-enter it.
    const config = { ...workspace(), provisionTimeoutMs: 60_000 };
    await provision(config, at("FIX-1219", "implement"));

    await expect(
      provision(config, at("FIX-1219", "implement"), steppingClock(50_000)),
    ).rejects.toThrow(/provisioning exceeded its budget/);
  });

  it("draws a FRESH budget for the marker probe's second command", async () => {
    // The marker-recovery probe runs two git commands — `ls-files --deleted`,
    // then `status --porcelain`. Both were handed ONE snapshot of the remaining
    // time, so together they could hold the lock for twice what
    // `provisionTimeoutMs` promises. The stale threshold is derived from that
    // same number, so the overrun is exactly long enough for a replacement to
    // declare this attempt dead and take the checkout while it is still probing.
    //
    // Staged on the path that reaches the probe: a real checkout, a tracked file
    // removed, and the marker beside it. The clock is stepped so the budget
    // survives the first command and is gone by the second — which a per-call
    // snapshot would have funded in full.
    const config = { ...workspace(), provisionTimeoutMs: 60_000 };
    const location = at("FIX-1219", "implement");
    const first = await provision(config, location);
    rmSync(join(first.path, "tracked.txt"));
    writeFileSync(`${first.path}.provisioning`, "");

    await expect(
      provision(config, location, steppingClock(35_000)),
    ).rejects.toThrow(/provisioning exceeded its budget/);

    // And the tree is still there: a probe that ran out of budget answered
    // nothing, so nothing was cleared on the strength of it.
    expect(existsSync(join(first.path, ".git"))).toBe(true);
  });

  it("still provisions when the budget covers the whole operation", async () => {
    // The bound has to leave the product working. Real clock, real git.
    const config = { ...workspace(), provisionTimeoutMs: 60_000 };
    const checkout = await provision(config, at("FIX-1219", "implement"));
    expect(checkout.created).toBe(true);
    expect(existsSync(join(checkout.path, ".git"))).toBe(true);
  });

  it("never hands a git call a zero or negative timeout", async () => {
    // The state this fix creates. `execFile` reads `timeout: 0` as NO TIMEOUT,
    // so an exhausted budget passed straight down would REMOVE the bound at the
    // exact moment it is needed. It has to throw instead.
    const config = { ...workspace(), provisionTimeoutMs: 60_000 };

    await expect(
      provision(config, at("FIX-1219", "implement"), steppingClock(120_000)),
    ).rejects.toThrow(/provisioning exceeded its budget/);

    // And the degenerate config, which is the value that would actually reach
    // `execFile` as "no timeout" if the guard compared with `<` instead of `<=`.
    await expect(
      provision({ ...config, provisionTimeoutMs: 0 }, at("FIX-1", "implement")),
    ).rejects.toThrow(/provisioning exceeded its budget/);
  });
});

describe("obligation B — one live attempt per tree", () => {

  it("makes a second attempt WAIT rather than proceed or fail", async () => {
    const config = workspace();
    const path = pathOf(config, at("FIX-1219", "implement"));
    const held = await acquireCheckout(path, "attempt#1", bounds);

    let secondProceeded = false;
    const second = acquireCheckout(path, "attempt#2", bounds).then((lease) => {
      secondProceeded = true;
      return lease;
    });

    // The assertion is that it has NOT proceeded — a check that only confirmed
    // it eventually got the tree would pass on an implementation that never
    // excluded anything.
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(secondProceeded).toBe(false);

    releaseCheckout(held);
    releaseCheckout(await second);
    expect(secondProceeded).toBe(true);
  });

  it("throws only once the bound is exceeded — a wedged process, not a race", async () => {
    const config = workspace();
    const path = pathOf(config, at("FIX-1219", "implement"));
    await acquireCheckout(path, "attempt#1", bounds);

    await expect(
      acquireCheckout(path, "attempt#2", { waitMs: 60, pollMs: 10, staleAfterMs: 60_000 }),
    ).rejects.toThrow(/still held/);
  });

  it("raises a permanently unreadable lock instead of spinning on it", async () => {
    // The retry that skipped its own bound. The catch around the stat-and-read
    // took EVERY error as "it was released, try again" and `continue`d — past
    // the deadline check and past the only `await` in the loop. For a
    // DISAPPEARANCE that is right; for a permanent read failure it is a
    // synchronous infinite loop: `wx` fails EEXIST, the read throws again, and
    // nothing yields. The deadline never fires, cancellation is never observed,
    // and the dispatcher's event loop is held by a wait advertising a bound it
    // can no longer honour.
    //
    // A directory at the lock path is the cheapest way to stage a read that
    // cannot succeed on any pass; `EACCES` from a lock owned by another uid is
    // the same shape and the likelier one in production.
    const config = workspace();
    const path = pathOf(config, at("FIX-1219", "implement"));
    mkdirSync(`${path}.lock`, { recursive: true });

    // Rejects with the filesystem's own error, NOT the "still held" bound
    // message: nobody holds this lock. Waiting `waitMs` out first would buy
    // nothing and then blame a holder that does not exist.
    await expect(acquireCheckout(path, "attempt#1", bounds)).rejects.toThrow(/EISDIR|EACCES/);
  });

  it("takes a lock no live attempt could still be holding", async () => {
    // A host that died mid-run leaves its lock behind. Waiting out a bound
    // nobody is going to release would fail a perfectly good attempt. The
    // staleness threshold sits past the run's own deadline, so this can only
    // fire for a process that is gone — which is why no heartbeat is needed.
    const config = workspace();
    const path = pathOf(config, at("FIX-1219", "implement"));
    await acquireCheckout(path, "the dead host", bounds);

    const lease = await acquireCheckout(path, "attempt#2", {
      waitMs: 500,
      pollMs: 10,
      staleAfterMs: 0,
    });
    releaseCheckout(lease);
  });

  it("a late release from a displaced holder does not free the live attempt's tree", async () => {
    const config = workspace();
    const path = pathOf(config, at("FIX-1219", "implement"));
    const stale = await acquireCheckout(path, "attempt#1", bounds);
    // Attempt 2 steals the stale lock…
    const live = await acquireCheckout(path, "attempt#2", {
      waitMs: 500,
      pollMs: 10,
      staleAfterMs: 0,
    });
    // …and attempt 1 finally notices it is done.
    releaseCheckout(stale);

    // Attempt 2 must still hold the tree. Releasing somebody else's lock is how
    // two coding agents end up in one checkout after the exclusion "worked".
    let third = false;
    const waiting = acquireCheckout(path, "attempt#3", bounds).then((lease) => {
      third = true;
      return lease;
    });
    await new Promise((resolve) => setTimeout(resolve, 60));
    expect(third).toBe(false);

    releaseCheckout(live);
    // Awaited rather than abandoned: a poll loop left running past the test
    // outlives the temp directory and surfaces as an unhandled ENOENT that has
    // nothing to do with what is under test.
    releaseCheckout(await waiting);
    expect(third).toBe(true);
  });
});

describe("obligation B — releasing is as guarded as stealing", () => {
  it("a displaced holder's release does not remove the replacement's lock", async () => {
    // The sibling of the steal guard, and reachable *because* of the
    // construction check rather than in spite of it: a run that overruns
    // the whole hold budget becomes stale-eligible while its process is still alive.
    // Another attempt steals the lock and takes the tree; then the original's
    // release fires. Unguarded, it removes THE REPLACEMENT'S lock, and a third
    // attempt acquires the path while the replacement is mid-edit.
    const config = workspace();
    const path = pathOf(config, at("FIX-1219", "implement"));

    const overrun = await acquireCheckout(path, "attempt#1", bounds);
    // Attempt 2 steals it — the overrunning attempt is still alive.
    const replacement = await acquireCheckout(path, "attempt#2", {
      waitMs: 500,
      pollMs: 10,
      staleAfterMs: 0,
    });

    // …and only now does attempt 1 notice it is done.
    releaseCheckout(overrun);

    // The replacement must still hold the tree. Asserted by a third attempt
    // NOT getting it — the observable form of "two agents in one checkout".
    let third = false;
    const waiting = acquireCheckout(path, "attempt#3", bounds).then((lease) => {
      third = true;
      return lease;
    });
    await new Promise((resolve) => setTimeout(resolve, 80));
    expect(third).toBe(false);

    releaseCheckout(replacement);
    releaseCheckout(await waiting);
    expect(third).toBe(true);
  });

  it("a holder still releases its own lock", async () => {
    // The other direction: the guard must not be so tight that nothing is ever
    // released, which would wedge every checkout after one run.
    const config = workspace();
    const path = pathOf(config, at("FIX-1219", "implement"));

    const first = await acquireCheckout(path, "attempt#1", bounds);
    releaseCheckout(first);

    // Free immediately, without waiting out the bound.
    const started = Date.now();
    const second = await acquireCheckout(path, "attempt#2", bounds);
    expect(Date.now() - started).toBeLessThan(500);
    releaseCheckout(second);
  });
});

describe("one job's state is isolated per principal", () => {
  // The invariant the `user`-scoped ledgers give for free and the filesystem
  // gives for nothing. Both derivations are asserted, because separate trees
  // pushing one ref is not isolation either.
  const config = { root: "/w", sourceRepo: "/r", baseRef: "main" };
  const alice: RunPrincipal = { orgId: "org_a", userId: "alice" };
  const bob: RunPrincipal = { orgId: "org_a", userId: "bob" };

  it("gives two users different checkouts for the same issue-phase", () => {
    // Without this, user B's agent opens a tree holding user A's commits and
    // uncommitted work — the lock serializes them rather than separating them.
    expect(pathOf(config, at("FIX-1219", "implement", { principal: alice }))).not.toBe(
      pathOf(config, at("FIX-1219", "implement", { principal: bob })),
    );
  });

  it("gives two users different branches for the same issue-phase", () => {
    // The half that is easier to miss. A shared branch means one user's commits
    // land on another's ref, and a pull request opened by either can satisfy the
    // other's completion check — user B's run "succeeds" on user A's PR.
    expect(branchFor(at("FIX-1219", "implement", { principal: alice }))).not.toBe(
      branchFor(at("FIX-1219", "implement", { principal: bob })),
    );
  });

  it("gives two tenants different checkouts and branches", () => {
    const a: RunPrincipal = { orgId: "org_a", userId: "u", tenantId: "acme" };
    const b: RunPrincipal = { orgId: "org_a", userId: "u", tenantId: "globex" };
    expect(pathOf(config, at("FIX-1", "implement", { principal: a }))).not.toBe(
      pathOf(config, at("FIX-1", "implement", { principal: b })),
    );
    expect(branchFor(at("FIX-1", "implement", { principal: a }))).not.toBe(branchFor(at("FIX-1", "implement", { principal: b })));
  });

  it("gives one user in two organizations different checkouts and branches, with no tenant", () => {
    // The tenant is optional and comes from a header, so it cannot be what
    // keeps two organizations apart. Same user, same board, same issue-phase,
    // no tenant: only the organization differs, and it alone must separate
    // them, or one organization's run opens a tree holding the other's work.
    const inA: RunPrincipal = { orgId: "org_a", userId: "u" };
    const inB: RunPrincipal = { orgId: "org_b", userId: "u" };
    expect(pathOf(config, at("FIX-1", "implement", { principal: inA }))).not.toBe(
      pathOf(config, at("FIX-1", "implement", { principal: inB })),
    );
    expect(branchFor(at("FIX-1", "implement", { principal: inA }))).not.toBe(
      branchFor(at("FIX-1", "implement", { principal: inB })),
    );
  });

  it("does not let an organization and a user run together into one path", () => {
    // Each is its own encoded segment, so swapping the two ids is a different
    // path rather than the same characters regrouped.
    expect(
      pathOf(config, at("FIX-1", "i", { principal: { orgId: "x", userId: "y" } })),
    ).not.toBe(pathOf(config, at("FIX-1", "i", { principal: { orgId: "y", userId: "x" } })));
  });

  it("keeps one principal's own derivation stable across calls", () => {
    // Isolation must not cost idempotency: the same principal and issue-phase
    // still resolve the same tree, which is what a retry's carry-forward needs.
    expect(pathOf(config, at("FIX-1219", "implement", { principal: alice }))).toBe(
      pathOf(config, at("FIX-1219", "implement", { principal: alice })),
    );
    expect(branchFor(at("FIX-1219", "implement", { principal: alice }))).toBe(
      branchFor(at("FIX-1219", "implement", { principal: alice })),
    );
  });

  it("does not let a user and a tenant run together into one path", () => {
    // Encoding is injective, so `a` + `b/c` and `a/b` + `c` cannot collapse —
    // impossible rather than merely forbidden.
    expect(
      pathOf(config, at("FIX-1", "i", { principal: { orgId: "org_a", userId: "b/c", tenantId: "a" } })),
    ).not.toBe(
      pathOf(config, at("FIX-1", "i", { principal: { orgId: "org_a", userId: "c", tenantId: "a/b" } })),
    );
  });

  it("accepts the identifiers the framework actually issues", () => {
    // User and tenant ids are unrestricted strings. A grammar would fail every
    // attempt during derivation and burn the retry budget on a mismatch the run
    // cannot fix.
    for (const id of ["auth0|abc", "alice@example.com", "CON", "acme.", "a/b", "ünïcode"]) {
      expect(() =>
        pathOf(config, at("FIX-1", "i", { principal: { orgId: "org_a", userId: id } })),
      ).not.toThrow();
    }
  });

  it("bounds every derived component below the filesystem limit", () => {
    // The state the DIGEST fix had to close, and the one it would have left
    // open. Measured: a filesystem name is refused at 256 bytes, and the old
    // hex encoding turned a 128-character id into a 257-character component —
    // `ENAMETOOLONG` from inside `worktree add`, after the row was claimed,
    // once per retry.
    //
    // Asserted over BOTH halves: the digested principal and our own validated
    // segments. Fixing only the half that was reported would have left a long
    // epic or phase name failing in exactly the same place.
    const huge = "a".repeat(4_000);
    for (const segment of pathOf(
      { root: "/w", sourceRepo: "/r", baseRef: "main" },
      at("FIX-1219", "implement", { principal: { orgId: "org_a", userId: huge, tenantId: huge } }),
    ).split("/")) {
      expect(Buffer.byteLength(segment, "utf8")).toBeLessThanOrEqual(255);
    }

    // And the validated half is refused rather than silently truncated — a
    // truncation would map two distinct epics onto one directory, which is the
    // injectivity rule broken to fix a length.
    expect(() => harnessTaskId("FIX-1", "a".repeat(65))).toThrow(
      /not a usable identity segment/,
    );
  });

  it("keeps an untenanted request apart from a tenant named like the default", () => {
    // Presence is tagged separately from value, so these can never collide —
    // the alias a `?? "single-tenant"` fallback would have created.
    expect(
      pathOf(config, at("FIX-1", "i", { principal: { orgId: "org_a", userId: "u" } })),
    ).not.toBe(
      pathOf(
        config,
        at("FIX-1", "i", { principal: { orgId: "org_a", userId: "u", tenantId: "single-tenant" } }),
      ),
    );
  });

  it("keeps every hostile principal inside the root", () => {
    // Encoding, not rejecting: these are all legal identifiers somewhere, and
    // none of them can express a separator or a traversal once encoded.
    for (const bad of ["../escape", "..", "", "with space", "/abs", "CON", "a."]) {
      const dir = pathOf(config, at("FIX-1", "i", { principal: { orgId: "org_a", userId: bad } }));
      expect(dir.startsWith(`${config.root}/`)).toBe(true);
      expect(dir.split("/")).not.toContain("..");
    }
  });
});

describe("the branch a run's record names", () => {
  const base = { principal: { orgId: "org_a", userId: "u" }, epic: EPIC, issue: "FIX-1", phase: "implement" };

  it("is not read when it is not a run's name: the run derives afresh", () => {
    expect(locationFor(base, "conductor/t0/h0/feature-board/fix-1--implement")).toEqual(base);
  });

  it("derives with the organization for a run with no record, or one on the new branch", () => {
    expect(locationFor(base, null)).toEqual(base);
    expect(locationFor(base, undefined)).toEqual(base);
    expect(branchFor(locationFor(base, branchFor(base)))).toBe(branchFor(base));
  });
});

describe("provisioning verifies the branch a reused checkout is actually on", () => {
  it("moves a worktree the run switched to another branch back onto its own, work and all", async () => {
    // The expected branch still EXISTING is not the tree being ON it. Accepted
    // as it stands, a switched worktree has the prompt and the run record
    // naming one branch while the commits land on another, and a pre-existing
    // PR for the expected branch can make the attempt look done. Refused, the
    // run can never continue without a person repairing git. Moved back, the
    // run's branch holds every commit and the attempt commits where it is told.
    const config = workspace();
    const checkout = await provision(config, at("FIX-1219", "implement"));
    execFileSync("git", ["checkout", "-b", "somewhere-else"], { cwd: checkout.path, stdio: "pipe" });
    execFileSync("git", ["-c", "user.email=t@example.com", "-c", "user.name=t", "commit", "--allow-empty", "-m", "on the side"], {
      cwd: checkout.path,
      stdio: "pipe",
    });
    const committed = execFileSync("git", ["rev-parse", "HEAD"], { cwd: checkout.path, encoding: "utf8" }).trim();
    writeFileSync(join(checkout.path, "wip.txt"), "half done");

    const again = await provision(config, at("FIX-1219", "implement"));

    const head = execFileSync("git", ["rev-parse", "--abbrev-ref", "HEAD"], { cwd: again.path, encoding: "utf8" }).trim();
    expect(head).toBe(again.branch);
    expect(execFileSync("git", ["rev-parse", again.branch], { cwd: again.path, encoding: "utf8" }).trim()).toBe(committed);
    expect(readFileSync(join(again.path, "wip.txt"), "utf8")).toBe("half done");
  });

  it("switches a worktree back from a side branch that lacks the run's commits, keeping both", async () => {
    // A run splitting its work cuts a branch from the base. The attempt still
    // runs on the branch its prompt names, with the run's commits, and the side
    // branch is left as the run made it.
    const config = workspace();
    const checkout = await provision(config, at("FIX-1219", "implement"));
    execFileSync("git", ["-c", "user.email=t@example.com", "-c", "user.name=t", "commit", "--allow-empty", "-m", "the run's own"], {
      cwd: checkout.path,
      stdio: "pipe",
    });
    const tip = execFileSync("git", ["rev-parse", "HEAD"], { cwd: checkout.path, encoding: "utf8" }).trim();
    execFileSync("git", ["checkout", "-b", "somewhere-else", "HEAD~1"], { cwd: checkout.path, stdio: "pipe" });

    const again = await provision(config, at("FIX-1219", "implement"));

    const head = execFileSync("git", ["rev-parse", "--abbrev-ref", "HEAD"], { cwd: again.path, encoding: "utf8" }).trim();
    expect(head).toBe(again.branch);
    expect(execFileSync("git", ["rev-parse", "HEAD"], { cwd: again.path, encoding: "utf8" }).trim()).toBe(tip);
    execFileSync("git", ["rev-parse", "--verify", "somewhere-else"], { cwd: again.path, stdio: "pipe" });
  });

  it("refuses, as a refusal, a worktree left in the middle of a merge", async () => {
    // Mid-merge, HEAD is git's scratch state; the row settles as refused with
    // the command that clears it.
    const config = workspace();
    const checkout = await provision(config, at("FIX-1219", "implement"));
    const g = (...args: string[]) =>
      execFileSync("git", ["-c", "user.email=t@example.com", "-c", "user.name=t", ...args], { cwd: checkout.path, stdio: "pipe" });
    g("checkout", "-b", "side");
    writeFileSync(join(checkout.path, "clash.txt"), "side");
    g("add", "clash.txt");
    g("commit", "-m", "side");
    g("checkout", "-b", "somewhere-else", "HEAD~1");
    writeFileSync(join(checkout.path, "clash.txt"), "elsewhere");
    g("add", "clash.txt");
    g("commit", "-m", "elsewhere");
    expect(() => g("merge", "side")).toThrow();

    const attempt = provision(config, at("FIX-1219", "implement"));
    await expect(attempt).rejects.toBeInstanceOf(WorkspaceRefusedError);
    await expect(attempt).rejects.toThrow(/git merge --abort/);
  });

  it("refuses a worktree left on a side branch with uncommitted changes, leaving them for the run", async () => {
    // The attempt would commit to the side branch, not the one its verdict
    // reads; moving back would move the changes, and what to do with them is
    // the run's call. The row settles as refused, saying what clears it.
    const config = workspace();
    const checkout = await provision(config, at("FIX-1219", "implement"));
    const g = (...args: string[]) =>
      execFileSync("git", ["-c", "user.email=t@example.com", "-c", "user.name=t", ...args], { cwd: checkout.path, stdio: "pipe" });
    g("commit", "--allow-empty", "-m", "the run's own");
    g("checkout", "-b", "somewhere-else", "HEAD~1");
    writeFileSync(join(checkout.path, "half-done.txt"), "not committed");

    const attempt = provision(config, at("FIX-1219", "implement"));
    await expect(attempt).rejects.toBeInstanceOf(WorkspaceRefusedError);
    await expect(attempt).rejects.toThrow(/uncommitted changes, so it was left as it is/);
    const head = execFileSync("git", ["rev-parse", "--abbrev-ref", "HEAD"], { cwd: checkout.path, encoding: "utf8" }).trim();
    expect(head).toBe("somewhere-else");
    expect(readFileSync(join(checkout.path, "half-done.txt"), "utf8")).toBe("not committed");
  });

  it("re-points a detached HEAD at the run's branch", async () => {
    // A run on a detached HEAD commits to no branch at all. At the branch's
    // own commit, re-pointing HEAD moves nothing.
    const config = workspace();
    const checkout = await provision(config, at("FIX-1219", "implement"));
    execFileSync("git", ["checkout", "--detach"], { cwd: checkout.path, stdio: "pipe" });

    const again = await provision(config, at("FIX-1219", "implement"));

    const head = execFileSync("git", ["rev-parse", "--abbrev-ref", "HEAD"], { cwd: again.path, encoding: "utf8" }).trim();
    expect(head).toBe(again.branch);
  });

  it("still accepts a checkout that is on the branch it should be", async () => {
    // The guard must not be so tight that an ordinary retry cannot reuse its own
    // tree — which is the carry-forward the retry budget is priced on.
    const config = workspace();
    const first = await provision(config, at("FIX-1219", "implement"));
    writeFileSync(join(first.path, "wip.txt"), "half done");

    const second = await provision(config, at("FIX-1219", "implement"));

    expect(second.path).toBe(first.path);
    expect(second.created).toBe(false);
    expect(readFileSync(join(first.path, "wip.txt"), "utf8")).toBe("half done");
  });
});

describe("provisioning refuses a repository that would commit the ask marker", () => {
  /**
   * Commit a `.gitignore` line to the source repo's `main` that un-ignores the
   * run files: a repository's own `.gitignore` outranks the `info/exclude` rule
   * the host writes, so this is the one way a repository can still un-guard them.
   */
  function dropIgnoreRule(sourceRepo: string): void {
    writeFileSync(join(sourceRepo, ".gitignore"), `!${RUN_FILES_EXCLUDE_RULE}\n`);
    execFileSync("git", ["add", ".gitignore"], { cwd: sourceRepo, stdio: "pipe" });
    execFileSync("git", ["commit", "-q", "-m", "un-ignore the run files"], {
      cwd: sourceRepo,
      stdio: "pipe",
    });
  }

  // FIX-3177: the fixtures ignore nothing, so every other provision here passes only because the host wrote the rule.
  it("writes the rule into the source repository's info/exclude, which ignored nothing", async () => {
    const config = workspace();
    const checkout = await provision(config, at("FIX-1219", "implement"));
    expect(readFileSync(join(config.sourceRepo, ".git", "info", "exclude"), "utf8").split("\n")).toContain(RUN_FILES_EXCLUDE_RULE);
    mkdirSync(join(checkout.path, ASK_MARKER_DIR), { recursive: true });
    writeFileSync(join(checkout.path, ASK_MARKER_DIR, "1-1.md"), "a question\n");
    execFileSync("git", ["add", "-A"], { cwd: checkout.path, stdio: "pipe" });
    expect(execFileSync("git", ["status", "--porcelain"], { cwd: checkout.path, encoding: "utf8" })).toBe("");
  });

  it("refuses a source repository whose .gitignore un-ignores the marker", async () => {
    // The marker lands in the PRODUCT checkout, which this lab requires be a
    // different repository from the one dispatching the run. A `.gitignore`
    // there outranks the host's `info/exclude` line, and with it the coding
    // agent's own `git add -A` stages the question.
    const config = workspace();
    dropIgnoreRule(config.sourceRepo);

    await expect(provision(config, at("FIX-1219", "implement"))).rejects.toThrow(
      /does not ignore the directory "\.flow-state/,
    );
  });

  it("says the repository's own line is what outranks the host's, because the operator owns it", async () => {
    // The refusal is only useful if it says what to do: the host already
    // wrote its rule, so what is left is a line in the operator's .gitignore.
    const config = workspace();
    dropIgnoreRule(config.sourceRepo);

    const failure = await provision(config, at("FIX-1219", "implement")).then(
      () => undefined,
      (error: Error) => error.message,
    );

    expect(failure).toMatch(/un-ignores it: remove that line/);
    // And that is the WHOLE instruction here, so it does not carry the branch
    // half. This checkout's branch is deleted on the way out and the next
    // attempt cuts a new one from the fixed base; telling the operator to go
    // repair a branch that no longer exists is advice they cannot act on.
    expect(failure).not.toMatch(/bring "/);
  });

  it("tells the operator a REUSED branch needs fixing too", async () => {
    // "Fix the repository" is the whole instruction only for a tree about to be
    // cut fresh from `baseRef`. This one already exists on a branch cut before
    // the fix, and nothing here deletes it — so the operator follows the
    // instruction, the next attempt reuses the same branch, and it refuses
    // identically. An advertised recovery that quietly does not apply is worse
    // than no advice.
    const config = workspace();
    const branch = branchFor(at("FIX-1219", "implement"));
    const first = await provision(config, at("FIX-1219", "implement"));
    dropIgnoreRule(first.path);

    await expect(provision(config, at("FIX-1219", "implement"))).rejects.toThrow(
      new RegExp(`This checkout is on branch "${branch}"`),
    );
  });

  it("tells a REUSED checkout's operator to remove the tree before the branch", async () => {
    // Measured, and this repository's own specs already lean on it: git refuses
    // `branch -D` for a branch a linked worktree has checked out. Reuse leaves
    // the tree standing on purpose, so "delete it" alone was advice git rejects
    // — the operator runs it, gets `cannot delete branch ... used by worktree`,
    // and is back where they started.
    //
    // Separate from the test above because they fail for different reasons: one
    // that the branch goes unnamed, this one that naming it is not enough.
    const config = workspace();
    const first = await provision(config, at("FIX-1219", "implement"));
    dropIgnoreRule(first.path);

    const failure = await provision(config, at("FIX-1219", "implement")).then(
      () => undefined,
      (error: Error) => error.message,
    );

    expect(failure).toMatch(/remove the checkout at /);
    expect(failure).toContain(first.path);
  });

  it("refuses a REUSED checkout whose branch dropped the rule", async () => {
    // The rule is a tracked file on the branch the checkout is on, so a run
    // can delete it. A guard that only fired on creation would then hand the
    // next attempt a tree that provisioned legally and is no longer safe to
    // write a question into — the same defect, one attempt later.
    const config = workspace();
    const first = await provision(config, at("FIX-1219", "implement"));
    expect(first.created).toBe(true);
    dropIgnoreRule(first.path);

    await expect(provision(config, at("FIX-1219", "implement"))).rejects.toThrow(
      /does not ignore the directory "\.flow-state/,
    );
    // Refused, not cleared: the tree may hold the run's real work.
    expect(existsSync(join(first.path, "tracked.txt"))).toBe(true);
  });

  it("does not read a leaked marker as a missing rule", async () => {
    // `git check-ignore` consults the index by default, and reports a TRACKED
    // path as not ignored — measured, not reasoned about: exit 1 with
    // the rule in place. The probe names the first attempt's marker, which
    // is exactly the file this guard exists because agents were committing. So
    // a repository that had already leaked one was refused for missing a rule
    // it had, and the diagnosis pointed at the wrong thing.
    //
    // Asserted on the MESSAGE, not on "it threw": both states refuse, and the
    // whole finding is that they were refusing with each other's reason.
    const config = workspace();
    execFileSync("mkdir", ["-p", join(config.sourceRepo, ASK_MARKER_DIR)]);
    writeFileSync(join(config.sourceRepo, ASK_MARKER_DIR, "1-1.md"), "leaked\n");
    execFileSync("git", ["add", "-f", `${ASK_MARKER_DIR}/1-1.md`], {
      cwd: config.sourceRepo,
      stdio: "pipe",
    });
    execFileSync("git", ["commit", "-q", "-m", "leak a marker"], {
      cwd: config.sourceRepo,
      stdio: "pipe",
    });

    const failure = await provision(config, at("FIX-1219", "implement")).then(
      () => undefined,
      (error: Error) => error.message,
    );

    expect(failure).toMatch(/already tracks/);
    expect(failure).not.toMatch(/does not ignore/);
  });

  it("allows a tracked NON-marker beside the markers", async () => {
    // Tracked and ignored are independent, so a target can carry the rule and
    // still track a `.gitkeep` inside the directory it excludes. Measured, that
    // costs nothing: the tracked sibling forces git to descend, and `git add -A`
    // still leaves an untracked `1-1.md` ignored. Refusing on the whole `ls-files`
    // listing turned a safe repository away for a file that cannot ever become
    // a question — the same shape of wrong answer `--no-index` was added to
    // stop giving, one directory over.
    const config = workspace();
    execFileSync("mkdir", ["-p", join(config.sourceRepo, ASK_MARKER_DIR)]);
    writeFileSync(join(config.sourceRepo, ASK_MARKER_DIR, ".gitkeep"), "");
    execFileSync("git", ["add", "-f", `${ASK_MARKER_DIR}/.gitkeep`], {
      cwd: config.sourceRepo,
      stdio: "pipe",
    });
    execFileSync("git", ["commit", "-q", "-m", "keep the ask directory"], {
      cwd: config.sourceRepo,
      stdio: "pipe",
    });

    await expect(
      provision(config, at("FIX-1219", "implement")),
    ).resolves.toMatchObject({ created: true });
  });

  it("leaves nothing behind, so fixing the repository fixes the task", async () => {
    // The refusal runs after `worktree add`, so without this the checkout and
    // its branch are durable. The next call finds a complete checkout with no
    // interrupted-provision marker, reuses it, and asks the same question of
    // the same branch — cut BEFORE the rule was added, so it fails identically
    // forever. The operator fixes the repository and the task stays wedged.
    const config = workspace();
    dropIgnoreRule(config.sourceRepo);
    const checkout = pathOf(config, at("FIX-1219", "implement"));
    const branch = branchFor(at("FIX-1219", "implement"));

    await expect(provision(config, at("FIX-1219", "implement"))).rejects.toThrow(
      /does not ignore/,
    );

    // Neither half of what the failed call made is still there.
    expect(existsSync(checkout)).toBe(false);
    // Nor the interrupted-provision marker the cleanup wears while it deletes.
    // It goes back on before `rmSync` so a delete cut short leaves a leftover
    // the next attempt can identify and clear rather than one it refuses by
    // hand — but left behind after a delete that DID finish, it is a claim
    // about a tree that no longer exists.
    expect(existsSync(`${checkout}.provisioning`)).toBe(false);
    expect(
      execFileSync("git", ["branch", "--list", branch], {
        cwd: config.sourceRepo,
        encoding: "utf8",
      }).trim(),
    ).toBe("");

    // And the recovery works: remove the line, provision again, no manual step.
    execFileSync("git", ["rm", "-q", ".gitignore"], { cwd: config.sourceRepo, stdio: "pipe" });
    execFileSync("git", ["commit", "-q", "-m", "drop the un-ignore"], {
      cwd: config.sourceRepo,
      stdio: "pipe",
    });

    await expect(
      provision(config, at("FIX-1219", "implement")),
    ).resolves.toMatchObject({ created: true });
  });

  it("keeps a branch it did not create, even when it refuses the checkout", async () => {
    // `worktree add` without `-b` attaches an existing branch. Removing the
    // tree is undoing our own call; removing someone else's branch is not, and
    // it may carry work nothing here can see.
    const config = workspace();
    const branch = branchFor(at("FIX-1219", "implement"));
    // The rule goes first, so the branch points at a commit without it —
    // otherwise `worktree add` checks out a tree that passes and this asserts
    // nothing about the refusal path.
    dropIgnoreRule(config.sourceRepo);
    execFileSync("git", ["branch", branch], { cwd: config.sourceRepo, stdio: "pipe" });

    await expect(provision(config, at("FIX-1219", "implement"))).rejects.toThrow(
      /does not ignore/,
    );

    expect(
      execFileSync("git", ["branch", "--list", branch], {
        cwd: config.sourceRepo,
        encoding: "utf8",
      }).trim(),
    ).not.toBe("");
  });

  it("names the branch it preserved, because fixing the repository misses it", async () => {
    // The branch it kept is the reason the refusal needs a second half. Kept
    // means the next attempt reattaches it, and it points at a commit cut
    // before the fix — so the recovery the message advertises leaves the task
    // exactly as wedged as it found it. Same tree as the test above; this one
    // asserts the operator is told what to do about it.
    const config = workspace();
    const branch = branchFor(at("FIX-1219", "implement"));
    dropIgnoreRule(config.sourceRepo);
    execFileSync("git", ["branch", branch], { cwd: config.sourceRepo, stdio: "pipe" });

    const failure = await provision(config, at("FIX-1219", "implement")).then(
      () => undefined,
      (error: Error) => error.message,
    );

    expect(failure).toMatch(new RegExp(`bring "${branch}" up to date, or delete "${branch}"`));
    // And NOT the reuse path's extra step: the cleanup took the tree away
    // before this was rethrown, so sending the operator to remove it would send
    // them after a directory that is gone.
    expect(failure).not.toMatch(/remove the checkout at /);
  });

  it("accepts a .gitignore that re-includes one marker file under the host's rule, which git can't act on", async () => {
    // Git does not descend into an excluded directory, so a negation naming
    // one file inside it re-includes nothing: the directory is what is checked.
    const config = workspace();
    writeFileSync(join(config.sourceRepo, ".gitignore"), `!${ASK_MARKER_DIR}/1-1.md\n`);
    execFileSync("git", ["add", ".gitignore"], { cwd: config.sourceRepo, stdio: "pipe" });
    execFileSync("git", ["commit", "-q", "-m", "re-include one marker"], {
      cwd: config.sourceRepo,
      stdio: "pipe",
    });

    await expect(provision(config, at("FIX-1219", "implement"))).resolves.toMatchObject({ created: true });
  });

  it("refuses a repository that tracks a reply draft, as it does a tracked marker", async () => {
    const config = workspace();
    const drafts = join(config.sourceRepo, REPLY_DIR, "1-1");
    mkdirSync(drafts, { recursive: true });
    writeFileSync(join(drafts, "a.md"), "leaked\n");
    execFileSync("git", ["add", "-f", "--", `${REPLY_DIR}/1-1/a.md`], { cwd: config.sourceRepo, stdio: "pipe" });
    execFileSync("git", ["commit", "-q", "-m", "leak a reply"], { cwd: config.sourceRepo, stdio: "pipe" });

    await expect(provision(config, at("FIX-1219", "implement"))).rejects.toThrow(/already tracks/);
  });

  it("refuses a checkout still holding the old run-file folder, by name", async () => {
    const config = workspace();
    const first = await provision(config, at("FIX-1219", "implement"));
    mkdirSync(join(first.path, ".fsdev", "ask"), { recursive: true });

    await expect(provision(config, at("FIX-1219", "implement"))).rejects.toThrow(/\.fsdev is the old layout/);
  });

  it("removes the checkout even when the refusal is the budget running out", async () => {
    // The case the cleanup exists for, and the one it could not handle.
    // `remainingBudget` THROWS once the deadline passes, so a cleanup written
    // against the provisioning budget threw at its first call and the swallow
    // turned that into silence — leaving the branch it was added to remove.
    //
    // Staged on the real clock seam rather than by sleeping: `now` reads
    // normally until the checkout exists, which is `worktree add` returning,
    // then jumps past the deadline. Everything after that point runs with the
    // budget genuinely exhausted, which is the condition under test.
    const config = workspace();
    const checkout = pathOf(config, at("FIX-1219", "implement"));
    const branch = branchFor(at("FIX-1219", "implement"));
    const start = Date.now();
    const now = () => (existsSync(checkout) ? start + 60 * 60 * 1000 : Date.now());

    await expect(
      provision(config, at("FIX-1219", "implement"), now),
    ).rejects.toThrow(/exceeded its budget/);

    // Both halves gone, so the operator's next attempt starts clean.
    expect(existsSync(checkout)).toBe(false);
    expect(
      execFileSync("git", ["branch", "--list", branch], {
        cwd: config.sourceRepo,
        encoding: "utf8",
      }).trim(),
    ).toBe("");
  });
});

describe("two epics on one issue-phase are isolated too", () => {
  // D-4 partitions the board because it is a claim pool. `runs/**`, the
  // checkout and the branch are the other three things two epics both write —
  // and partitioning the topic while leaving the path shared would fix the
  // report and keep the overwrite on disk, which is obligation B across boards:
  // two live attempts, one tree.
  const config = { root: "/w", sourceRepo: "/r", baseRef: "main" };
  const one = at("FIX-1219", "implement", { epic: "conductor-tasks-alpha" });
  const two = at("FIX-1219", "implement", { epic: "conductor-tasks-beta" });

  it("gives two epics different checkouts", () => {
    expect(pathOf(config, one)).not.toBe(pathOf(config, two));
  });

  it("gives two epics different branches", () => {
    expect(branchFor(one)).not.toBe(branchFor(two));
  });

  it("keeps one epic's own derivation stable", () => {
    // Isolation must not cost idempotency — the retry's carry-forward needs the
    // same epic to resolve the same tree.
    expect(pathOf(config, one)).toBe(pathOf(config, one));
    expect(branchFor(one)).toBe(branchFor(one));
  });

  it("validates the epic like every other segment", () => {
    for (const bad of ["../escape", "a/b", "..", "", "with space"]) {
      expect(() => branchFor(at("FIX-1", "implement", { epic: bad }))).toThrow(
        /not a usable identity segment/,
      );
    }
  });
});

describe("the identity rule — the digest cannot be made to collide on purpose", () => {
  // **A width assertion passes happily while four inputs share one output**, so
  // this asserts DISTINCTNESS over inputs chosen to break the transcoding step.
  //
  // `encodeSegment` hashed through UTF-8, which has no representation for a
  // lone surrogate — so `Buffer.from`/`update` substituted U+FFFD BEFORE the
  // hash ran. Measured: `\ud800`, `\ud801`, `\udfff` and a literal `\ufffd`
  // produced ONE digest, hence one checkout and one lock for four distinct
  // caller-supplied identifiers.
  //
  // Not the collision the digest's safety argument covers. That argument is
  // about SHA-256 and it holds; this was a collision upstream of the hash,
  // deliberate and trivially reproducible by anyone who can supply an id.
  const HOSTILE = ["\ud800", "\ud801", "\udfff", "\ufffd", "😀"];

  it("gives distinct digests to inputs UTF-8 cannot tell apart", () => {
    const digests = HOSTILE.map((v) => encodeSegment(v));
    expect(new Set(digests).size).toBe(HOSTILE.length);
  });

  it("encodes the empty string like any other input", () => {
    // `conductorFlow` refuses an empty TENANT, but that is a config rule about
    // present-versus-absent, not a limit of the encoder. Asserted here so the
    // encoder keeps its empty-string case when the config door takes the value
    // away from the other test.
    expect(encodeSegment("")).toMatch(/^h[0-9a-f]{64}$/);
    expect(encodeSegment("")).not.toBe(encodeSegment("x"));
  });

  it("keeps a valid astral pair distinct from the surrogates it is made of", () => {
    // The guard on the fix: distinctness must not be bought by mangling valid
    // input. `😀` is exactly `\ud83d\ude00`, so an encoder that mishandled
    // pairs could make this collide with its own halves.
    expect(encodeSegment("😀")).not.toBe(encodeSegment("\ud83d"));
    expect(encodeSegment("😀")).not.toBe(encodeSegment("\ude00"));
    expect(encodeSegment("😀")).toBe(encodeSegment("\ud83d\ude00"));
  });

  it("separates the whole derivation, not just the digest", () => {
    // The digest is one component; what matters is that two hostile principals
    // do not land on one tree, one branch, or one lock.
    const config = { root: "/w", sourceRepo: "/r", baseRef: "main" };
    const paths = HOSTILE.map((userId) =>
      pathOf(config, at("FIX-1", "implement", { principal: { orgId: "org_a", userId } })),
    );
    const branches = HOSTILE.map((userId) =>
      branchFor(at("FIX-1", "implement", { principal: { orgId: "org_a", userId } })),
    );
    expect(new Set(paths).size).toBe(HOSTILE.length);
    expect(new Set(branches).size).toBe(HOSTILE.length);
  });
});

describe("the identity rule — case cannot split one tree in two", () => {
  const config = { root: "/w", sourceRepo: "/r", baseRef: "main" };

  it("resolves one checkout for ids that differ only in case", () => {
    // On a case-INSENSITIVE filesystem (macOS, Windows) `FIX-1` and `fix-1` are
    // the same directory, while the grammar accepted both and used them
    // verbatim — so the board held two distinct task ids whose checkouts and
    // locks were one tree. The second task inherits the first's work, or fails
    // the strict branch comparison over and over and spends its attempts.
    //
    // Folded rather than refused, and that is NOT the truncation call inverted.
    // Truncation maps two LEGITIMATELY distinct values onto one, creating a
    // collision that did not exist. Folding maps two values the filesystem
    // ALREADY treats as identical onto one — it does not create the collision,
    // it makes the identity agree with the storage that has to hold it. And no
    // single canonical case could be required instead: real issue keys are
    // upper (`FIX-1219`) and phases are lower (`implement`).
    expect(harnessTaskId("FIX-1", "implement")).toBe(harnessTaskId("fix-1", "IMPLEMENT"));
    expect(pathOf(config, at("FIX-1", "implement"))).toBe(
      pathOf(config, at("fix-1", "IMPLEMENT")),
    );
    expect(branchFor(at("FIX-1", "implement"))).toBe(branchFor(at("fix-1", "IMPLEMENT")));
  });

  it("leaves no derived identity carrying upper case at all", () => {
    // The property, over every derivation rather than the three spelled above:
    // a case-folding filesystem cannot split what it cannot see a difference
    // in, so nothing we derive may depend on case.
    const location = at("FIX-1219", "Implement", { epic: "Conductor-Tasks-Alpha" });
    for (const derived of [
      harnessTaskId("FIX-1219", "Implement"),
      pathOf(config, location),
      branchFor(location),
    ]) {
      expect(derived).toBe(derived.toLowerCase());
    }
  });

  it("keeps distinct ids distinct once folded", () => {
    // Folding must not become the collision it prevents: values that differ by
    // more than case still have to separate.
    expect(harnessTaskId("FIX-1", "implement")).not.toBe(
      harnessTaskId("FIX-2", "implement"),
    );
    expect(pathOf(config, at("FIX-1", "implement"))).not.toBe(
      pathOf(config, at("FIX-11", "implement")),
    );
  });
});

describe("the identity rule — injective, and safe for every consumer", () => {
  const config = { root: "/w", sourceRepo: "/r", baseRef: "main" };

  it("does not alias when the delimiter is redistributed between components", () => {
    // The measured defect, in the shape that produced it: with a join over a
    // delimiter a component may itself contain, `(issue "a--b", phase "c")` and
    // `(issue "a", phase "b--c")` spell ONE task id, one checkout and one
    // branch. Two live attempts, one tree.
    //
    // Asserted as the PROPERTY — no tuple survives validation and collides —
    // rather than as a spelling, so a future change of delimiter or encoding
    // cannot make this test stop covering the thing it exists for.
    const tuples: Array<[string, string]> = [
      ["a-b", "c"],
      ["a", "b-c"],
      ["a-b-c", "d"],
      ["a", "b-c-d"],
      ["FIX-1219", "implement"],
      ["FIX", "1219-implement"],
    ];
    const seen = new Map<string, string>();
    const paths = new Set<string>();
    const branches = new Set<string>();
    for (const [issue, phase] of tuples) {
      const id = harnessTaskId(issue, phase);
      const previous = seen.get(id);
      expect(previous, `"${id}" is also (${previous})`).toBeUndefined();
      seen.set(id, `${issue} + ${phase}`);
      // The path and the branch must agree with it, or the isolation the id
      // buys is undone by the two derivations that actually touch disk.
      // The slug of a name may spell two tuples alike; its hash never does.
      paths.add(pathOf(config, at(issue, phase)));
      branches.add(branchFor(at(issue, phase)));
    }
    expect(seen.size).toBe(tuples.length);
    expect(paths.size).toBe(tuples.length);
    expect(branches.size).toBe(tuples.length);
  });

  it("refuses a component that could forge the frame", () => {
    // The other half: the join is only injective because no component can
    // contain the delimiter. That has to be enforced, not hoped for.
    for (const bad of ["a--b", "--a", "a--"]) {
      expect(() => harnessTaskId(bad, "implement")).toThrow(/not a usable identity segment/);
      expect(() => harnessTaskId("FIX-1", bad)).toThrow(/not a usable identity segment/);
    }
  });

  it("derives branch names git will actually accept, for everything it accepts", () => {
    // Path-safe is not ref-safe, and this string is BOTH. The property is
    // **whatever the grammar admits must survive the ref check** — asserting it
    // over a fixed set of good inputs would pass under any grammar, including
    // the one that shipped this bug. So the corpus includes values the grammar
    // is expected to reject, and the check runs on exactly the ones it lets
    // through.
    //
    // Measured, not reasoned: `git check-ref-format --branch` rejects
    // `thing.lock` and a trailing dot; the old grammar accepted both, so an
    // accepted phase produced a branch that could never be created — and the
    // row was claimed, charged, and retried against a config error no retry
    // fixes.
    const corpus = ["implement", "review-2", "a_b", "thing.lock", "phase.", "a.b", "a--b"];
    let checked = 0;
    for (const phase of corpus) {
      let accepted = true;
      try {
        harnessTaskId("FIX-1219", phase);
      } catch {
        accepted = false;
      }
      if (!accepted) continue;
      checked += 1;
      const branch = branchFor(at("FIX-1219", phase));
      execFileSync("git", ["check-ref-format", "--branch", branch], { stdio: "pipe" });
    }
    // The corpus must actually exercise the check, or a grammar that rejected
    // everything would pass this vacuously.
    expect(checked).toBeGreaterThanOrEqual(3);
  });

  it("derives branch names git accepts for any principal, however hostile", () => {
    // The opaque half: these are never rejected — they are encoded — so every
    // one of them must come out ref-clean.
    const principals: RunPrincipal[] = [
      { orgId: "org_a", userId: "alice" },
      { orgId: "org_a", userId: "auth0|abc" },
      { orgId: "org_a", userId: "alice@example.com" },
      { orgId: "org_a", userId: "a.", tenantId: "acme.lock" },
      { orgId: "org_a", userId: "../escape", tenantId: "with space" },
      { orgId: "org_a", userId: "", tenantId: "" },
    ];
    for (const principal of principals) {
      const branch = branchFor(at("FIX-1219", "implement", { principal }));
      execFileSync("git", ["check-ref-format", "--branch", branch], { stdio: "pipe" });
    }
  });

  it("rejects the owned segments git would reject downstream", () => {
    // Measured with `git check-ref-format --branch`: `alice.lock` and a
    // trailing dot are both REJECTED there and were both ACCEPTED by the old
    // grammar. Accepting here and failing at checkout creation is the worse
    // failure — the row is claimed, the attempt is charged, and the retry
    // budget is spent on a configuration error no retry can fix.
    for (const bad of ["thing.lock", "phase.", "a.b"]) {
      expect(() => harnessTaskId("FIX-1", bad)).toThrow(/not a usable identity segment/);
    }
  });
});

describe("a board-minted task id standing in for the issue", () => {
  it("keeps an id the grammar accepts, so a run recorded under it is found again", () => {
    expect(taskIssueSegment("task_01J9ABC")).toBe("task_01J9ABC");
    expect(taskIssueSegment("t1")).toBe("t1");
  });

  it("encodes an id no checkout, branch or task id can carry, into one that each can", () => {
    // Colons, dots and URI escapes, as a coordinator's routed ids have them.
    const routed = "routed:req_01J9.x%2Fy:0:eng.coder";
    const segment = taskIssueSegment(routed);
    expect(segment).not.toBe(routed);
    expect(() => harnessTaskId(segment, "answer")).not.toThrow();
    expect(branchFor(at(segment, "answer"))).toMatch(new RegExp(`^fsd/${segment}-answer-[0-9a-f]{6}$`));
  });

  it("gives distinct ids distinct segments, an id shaped like an encoding included", () => {
    const ids = ["routed:a:0:eng.coder", "routed:a:1:eng.coder", "routed:b:0:eng.coder", "task_a"];
    const encoded = taskIssueSegment(ids[0]!);
    // A raw id spelling another's encoding must not take that encoding's place.
    ids.push(encoded);
    const segments = ids.map(taskIssueSegment);
    expect(new Set(segments).size).toBe(ids.length);
  });
});

describe("the task a follow-up's run continues", () => {
  const board = new Map<string, { followUpOf?: string }>([
    ["root", {}],
    ["more", { followUpOf: "root" }],
    ["again", { followUpOf: "more" }],
    ["loop-a", { followUpOf: "loop-b" }],
    ["loop-b", { followUpOf: "loop-a" }],
  ]);
  const lookup = (id: string) => board.get(id);

  it("is the task itself when it follows up nothing, so its run keeps the key of its own id", () => {
    expect(followUpRootId({ id: "root" }, lookup)).toBe("root");
    const routed = "routed:req_01J9.x%2Fy:0:eng.coder";
    expect(runIssueSegment({ id: routed }, lookup)).toBe(taskIssueSegment(routed));
  });

  it("is the root of the chain, for a follow-up and a follow-up of a follow-up", () => {
    expect(followUpRootId({ id: "more", followUpOf: "root" }, lookup)).toBe("root");
    expect(followUpRootId({ id: "again", followUpOf: "more" }, lookup)).toBe("root");
    expect(runIssueSegment({ id: "again", followUpOf: "more" }, lookup)).toBe("root");
  });

  it("ends on the id a link names when its task is gone, and on a loop without walking forever", () => {
    expect(followUpRootId({ id: "orphan", followUpOf: "pruned" }, lookup)).toBe("pruned");
    expect(followUpRootId({ id: "loop-a", followUpOf: "loop-b" }, lookup)).toBe("loop-b");
  });
});

describe("a reused checkout has to belong to the repository the config names", () => {
  it("refuses a tree cut from another repository, however right the branch looks", async () => {
    // The path is derived from the epic, principal and task — NOT from
    // `sourceRepo`. So a persistent workspace root outlives a change to it: the
    // old checkout sits at the same path, carrying the same deterministic branch
    // name, and both branch checks pass. The run is then handed a tree belonging
    // to the repository the operator moved off, and commits and opens its pull
    // request there.
    const first = workspace();
    const location = at("FIX-1219", "implement");
    const made = await provision(first, location);
    expect(made.created).toBe(true);

    // Same root, same task, different source repository — and the branch name is
    // deterministic, so it exists in both.
    const second = workspace();
    const moved: FixedRepo = { ...second, root: first.root };
    execFileSync("git", ["branch", branchFor(location)], { cwd: moved.sourceRepo, stdio: "pipe" });

    await expect(provision(moved, location)).rejects.toThrow(/does not belong to/);

    // And it is REFUSED, not cleared: the tree may hold the previous
    // configuration's uncommitted work, and nothing in this module resets.
    expect(existsSync(join(made.path, ".git"))).toBe(true);
  });

  it("still accepts a sibling worktree of the right repository", async () => {
    // Compared on the git common dir, so the guard must not fire on a checkout
    // that IS this repository reached another way — which is the shape every
    // provisioned checkout has, since `worktree add` makes exactly that.
    const config = workspace();
    const location = at("FIX-1219", "implement");
    const made = await provision(config, location);
    const again = await provision(config, location);
    expect(again.created).toBe(false);
    expect(again.path).toBe(made.path);
  });
});

describe("the poll sleep observes a signal that already aborted", () => {
  it("returns immediately rather than waiting out the interval", async () => {
    // `abort` fires once. A signal aborted before the listener existed never
    // replays it, so arming the listener alone sleeps the whole poll interval on
    // a cancellation that had already happened — a shutdown that waits, and a
    // lost claim whose recovery is delayed past what the loop advertises.
    //
    // Staged through `acquireCheckout`, not on the helper: the window is between
    // the loop's own cancellation check and the sleep it then arms.
    const config = workspace();
    const path = pathOf(config, at("FIX-1219", "implement"));
    const held = await acquireCheckout(path, "the holder", bounds);
    const control = new AbortController();

    // A poll interval far longer than the test's patience, so waiting it out is
    // distinguishable from returning on the abort.
    const waiting = acquireCheckout(
      path,
      "the waiter",
      { waitMs: 60_000, pollMs: 30_000, staleAfterMs: 60_000 },
      Date.now,
      control.signal,
    ).catch((err: Error) => err);

    // Let the waiter reach its first sleep, then abort.
    await new Promise((resolve) => setTimeout(resolve, 50));
    control.abort();

    const started = Date.now();
    const outcome = await waiting;
    expect(outcome).toBeInstanceOf(Error);
    // Well under one poll interval. Without the check this waits 30s.
    expect(Date.now() - started).toBeLessThan(5_000);
    releaseCheckout(held);
  }, 20_000);
});

describe("a run's name — short, readable, and its own", () => {
  // A deeply nested run: a tenant, an organization, a user, a board kept per
  // conversation, a tracker issue, and a long title. Its branch was built from
  // three full digests plus the board's, and GitHub refused the push: a ref may
  // be at most 255 bytes.
  const title =
    "Cap Failed at five with Show all and Show fewer, and let failed tasks be cleared from the panel in one go";
  const deep: RunLocation = {
    principal: { tenantId: "tenant_acme", orgId: "org_2abcdefghijklmnopqrstuvwx", userId: "user_2zyxwvutsrqponmlkjihgfed" },
    epic: runTaskBoardSegment("tasks", "conv_01NczDiGjFZajtRSbPY8697x"),
    issue: taskIssueSegment("task_62b5f71c45ac40a8b049"),
    phase: "change",
    trackerIssue: "FIX-2657",
    title: `${title} ${"x".repeat(120 - title.length - 1)}`,
  };

  it("keeps the full ref well under GitHub's limit, names the task, and matches its folder", () => {
    const config = workspace();
    const branch = branchFor(deep);
    expect(Buffer.byteLength(`refs/heads/${branch}`, "utf8")).toBeLessThan(100);
    // The tracker issue leads, so a pull request from it links to the issue.
    expect(branch).toMatch(/^fsd\/fix-2657-cap-failed-at-five-with-[0-9a-f]{6}$/);
    // The branch and the folder end in one name, so either finds the other.
    const folder = pathOf(config, deep);
    expect(basename(folder)).toBe(branch.slice("fsd/".length));
    expect(dirname(folder)).toBe(resolve(config.root));
  });

  it("gives two tasks with one title different names across users and organizations", () => {
    const config = workspace();
    const names = [
      deep,
      { ...deep, principal: { ...deep.principal, userId: "someone_else" } },
      { ...deep, principal: { ...deep.principal, orgId: "another_org" } },
      { ...deep, principal: { orgId: deep.principal.orgId, userId: deep.principal.userId } },
      { ...deep, epic: runTaskBoardSegment("tasks", "conv_other") },
    ];
    expect(new Set(names.map((location) => branchFor(location))).size).toBe(names.length);
    expect(new Set(names.map((location) => pathOf(config, location))).size).toBe(names.length);
  });

  it("falls back to the issue for a task with no usable title", () => {
    const { trackerIssue: _issue, ...untracked } = deep;
    expect(branchFor({ ...untracked, title: "!!!" })).toMatch(/^fsd\/task-62b5f71c45ac40a8b049-change-[0-9a-f]{6}$/);
    expect(branchFor({ ...deep, title: undefined })).toBe(branchFor({ ...deep, title: "!!!" }));
  });

  it("bumps the name, the same way every time, when another worktree or branch already has it", async () => {
    const config = workspace();
    const host = hostOf(config);
    const answer = { kind: "repo" as const, repo: resolve(config.sourceRepo), baseRef: config.baseRef };
    const location = at("FIX-1219", "implement", { title: "Fix the thing" });
    // The reservation a new run asks the host for, as the run named `holder`.
    const reserveAs = (holder: string) => (candidate: RunLocation) =>
      host.reserve!(answer, { place: placeFor(candidate), branch: branchFor(candidate), holder });

    // Free: the name derived from the task.
    expect(branchFor(await freeRunLocation(location, reserveAs("run-a")))).toBe(branchFor(location));

    // Someone else's branch holds that name: a new run takes the next one, and
    // the same one when it asks again.
    execFileSync("git", ["branch", `${branchFor(location)}-2`], { cwd: config.sourceRepo, stdio: "pipe" });
    const bumped = await freeRunLocation(location, reserveAs("run-b"));
    expect(branchFor(bumped)).toBe(`${branchFor(location)}-3`);
    expect(branchFor(await freeRunLocation(location, reserveAs("run-b")))).toBe(branchFor(bumped));

    // The bumped run is found again from its record, and provisions there.
    const again = locationFor(location, branchFor(bumped));
    expect(pathOf(config, again)).toBe(pathOf(config, bumped));
    const checkout = await provision(config, again);
    expect(checkout.branch).toBe(branchFor(bumped));
    expect(checkout.path).toBe(pathOf(config, bumped));

    // A bare folder counts too: it may hold someone's work.
    mkdirSync(pathOf(config, { ...location, bump: 3 }), { recursive: true });
    expect(branchFor(await freeRunLocation(location, reserveAs("run-c")))).toBe(`${branchFor(location)}-5`);
  });

  it("gives two runs whose names collide different names, even before either has a checkout", async () => {
    const config = workspace();
    const host = hostOf(config);
    const answer = { kind: "repo" as const, repo: resolve(config.sourceRepo), baseRef: config.baseRef };
    // Two tasks whose 6 hex collide: same title, same board, same user.
    const base = { principal: { orgId: "org_a", userId: "alice" }, epic: "tasks", phase: "change", title: "Fix the thing" };
    const first: RunLocation = { ...base, issue: "task_2890" };
    const second: RunLocation = { ...base, issue: "task_3408" };
    expect(branchFor(first)).toBe(branchFor(second));
    expect(runIdentityKey(first)).not.toBe(runIdentityKey(second));
    const reserveFor = (run: RunLocation) => (candidate: RunLocation) =>
      host.reserve!(answer, { place: placeFor(candidate), branch: branchFor(candidate), holder: runIdentityKey(run) });

    // Both open at once, before either provisions: one gets the name, the other the next.
    const [a, b] = await Promise.all([freeRunLocation(first, reserveFor(first)), freeRunLocation(second, reserveFor(second))]);
    expect(new Set([branchFor(a), branchFor(b)])).toEqual(new Set([branchFor(first), `${branchFor(first)}-2`]));
    // A run asking again (its attempt crashed before it recorded a branch) gets its own name back.
    expect(branchFor(await freeRunLocation(first, reserveFor(first)))).toBe(branchFor(a));
    expect(branchFor(await freeRunLocation(second, reserveFor(second)))).toBe(branchFor(b));
  });

  it("keeps the name its record names after a retitle", () => {
    expect(branchFor(locationFor({ ...deep, title: "Something else" }, branchFor(deep)))).toBe(branchFor(deep));
  });
});

// FIX-2857: the app names its runs' branches; `conductor/` was a retired concept's.
describe("a run's branch prefix", () => {
  const base = { principal: { orgId: "org_a", userId: "u" }, epic: EPIC, issue: "FIX-1", phase: "implement", title: "Fix the thing" };

  it("leads the branch with the app's prefix, or fsd/ when it names none, and leaves the name and folder alone", () => {
    const config = workspace();
    const own = { ...base, branchPrefix: "workstation/" };
    expect(branchFor(own)).toBe(`workstation/${basename(pathOf(config, own))}`);
    expect(branchFor(base)).toBe(`fsd/${basename(pathOf(config, base))}`);
    expect(pathOf(config, own)).toBe(pathOf(config, base));
  });

  it("keeps the branch a run's record names when the app's prefix has changed since, conductor/ included", () => {
    const now = { ...base, branchPrefix: "workstation/" };
    for (const recorded of [branchFor({ ...base, branchPrefix: "conductor/" }), branchFor(base), branchFor({ ...base, branchPrefix: "shift-manager/" })]) {
      expect(branchFor(locationFor(now, recorded)), recorded).toBe(recorded);
    }
    // Another run's name under any prefix is not this run's: the hex still has to agree.
    const other = branchFor({ ...base, issue: "FIX-2", branchPrefix: "conductor/" });
    expect(branchFor(locationFor(now, other))).toBe(branchFor(now));
  });

  it("takes only a prefix a ref can carry", () => {
    for (const good of ["workstation/", "shift-manager/", "claude_code/", "apps/workstation/"]) expect(assertBranchPrefix(good)).toBe(good);
    for (const bad of ["", "workstation", "Workstation/", "/x/", "a b/", "a..b/", "a--b/", "x.lock/", `${"x".repeat(32)}/`]) {
      expect(() => assertBranchPrefix(bad), bad).toThrow(/branchPrefix/);
    }
  });
});
