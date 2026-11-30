/**
 * Goal check for `goal.md` beside this file: a process started for a worktree
 * runs until someone stops it or the worktree is removed, the host can always
 * say what runs where, and one user's session works in the live checkout.
 *
 * Real path, no model, out of CI: the workspace package's local host over a
 * scratch repository, an app's declared `dev` command (a tiny HTTP server
 * that answers with its own process id, and ignores SIGTERM in the worktree
 * that is removed), started, listed, stopped and removed through the real
 * `fsdev worktrees` command, each call its own short-lived process, as a turn
 * or a terminal is. The live-checkout legs drive Kitchen Sink's worktree
 * helper and the real `--preview`. Every verdict probes the port and the
 * process table; the host's listing is only ever compared against them.
 *
 * Run:      pnpm tsx goals/workspace/host-owned-process/run.mts
 * Control:  GOAL_CONTROL=no-stop (removal skips the stop: must FAIL stopped-before-removal, and nothing else)
 */
import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { localWorkspaceHost, occupyWorktree, releaseLock, stopProcessGroups } from "@flow-state-dev/workspace";
import { locateSessionWorktree, provisionSessionWorktree, worktreeRoot } from "../../../apps/kitchen-sink/lib/harness-worktree.ts";
import { loadFixture, runGoal } from "../../lib/index.mts";

type Leg = "removed" | "restarted" | "stopped" | "killed";
const fixture = loadFixture<{ processName: string; branches: Record<Leg, string>; liveUser: string; otherUser: string }>(import.meta.url);

const CONTROL = process.env.GOAL_CONTROL ?? "";
/** Each control must redden exactly these legs. */
const EXPECTED: Record<string, string[]> = { "no-stop": ["stopped-before-removal"] };
if (CONTROL !== "" && EXPECTED[CONTROL] === undefined) {
  throw new Error(`unknown GOAL_CONTROL "${CONTROL}"; known: ${Object.keys(EXPECTED).join(", ")}`);
}

const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "../../..");
const git = (cwd: string, ...args: string[]) =>
  execFileSync("git", ["-c", "user.email=goal@example.com", "-c", "user.name=goal", ...args], { cwd, encoding: "utf8", timeout: 30_000 }).trim();
const tmp = (label: string) => mkdtempSync(join(tmpdir(), `fsd-goal-host-process-${label}-`));

/** The real `fsdev worktrees` command, in a process of its own that ends when it returns. */
const fsdev = (...args: string[]) =>
  spawnSync(join(REPO_ROOT, "node_modules/.bin/tsx"), [join(REPO_ROOT, "packages/fsdev/bin/fsdev.ts"), "worktrees", ...args], {
    encoding: "utf8",
    timeout: 120_000,
  });

/** What the server on `port` says its process id is, or `null` when nothing answers. */
async function pidOn(port: number): Promise<number | null> {
  for (let i = 0; i < 100; i++) {
    const text = await fetch(`http://127.0.0.1:${port}/`, { signal: AbortSignal.timeout(1_000) }).then((r) => r.text(), () => null);
    if (text !== null) return Number(text);
    await new Promise((done) => setTimeout(done, 50));
  }
  return null;
}
/** Whether anything answers on `port` now, without waiting for it to start. */
const answersNow = async (port: number) =>
  await fetch(`http://127.0.0.1:${port}/`, { signal: AbortSignal.timeout(1_000) }).then(() => true, () => false);
/** The process group `pid` leads, read from the process table. */
const groupOf = (pid: number) => Number(execFileSync("ps", ["-o", "pgid=", "-p", String(pid)], { encoding: "utf8" }).trim());
/** How many members of group `pgid` still run (a zombie has ended). */
const runningIn = (pgid: number) =>
  execFileSync("ps", ["-eo", "pgid=,stat="], { encoding: "utf8" })
    .split("\n")
    .filter((line) => {
      const [group, stat] = line.trim().split(/\s+/);
      return Number(group) === pgid && stat !== undefined && !stat.startsWith("Z");
    }).length;
/** The port `fsdev worktrees --serve` said it started on. */
const portIn = (output: string) => Number(/port (\d+)/.exec(output)?.[1] ?? NaN);

// ---- the repository: the user's checkout the host lists, as Kitchen Sink lists its own ----
const repo = join(tmp("checkout"), "repo");
git(join(repo, ".."), "init", "-q", "-b", "main", repo);
writeFileSync(join(repo, "README.md"), "hello\n");
git(repo, "add", ".");
git(repo, "commit", "-q", "-m", "base");

// A server that answers with its pid. The stubborn one ignores SIGTERM, so only a SIGKILL ends it.
const scripts = tmp("scripts");
const serve = `require("node:http").createServer((q, s) => s.end(String(process.pid))).listen(Number(process.env.PORT), "127.0.0.1");`;
writeFileSync(join(scripts, "server.cjs"), serve);
writeFileSync(join(scripts, "stubborn.cjs"), `process.on("SIGTERM", () => {}); ${serve}`);

const root = tmp("root");
/** The app's host: what it declares under `name`. Built again for a restart; every other call is the real command. */
const appHost = () =>
  localWorkspaceHost({
    root,
    remotes: { allow: [] },
    localRepositories: [repo],
    source: () => ({ kind: "refused", reason: "unused", message: "unused" }),
    processes: {
      [fixture.processName]: { command: [process.execPath, join(scripts, "stubborn.cjs")], port: true },
      quiet: { command: [process.execPath, join(scripts, "server.cjs")], port: true },
    },
  });
const host = appHost();
const cwd = {} as Record<Leg, string>;
for (const leg of Object.keys(fixture.branches) as Leg[]) {
  cwd[leg] = (await host.provision({ kind: "repo", repo }, { place: ["runs", leg], branch: fixture.branches[leg] })).cwd;
}

await runGoal(async (failures, tell) => {
  const legs: Record<string, boolean> = {};
  const check = (name: string, ok: boolean, detail: string) => {
    legs[name] = ok;
    if (!ok) failures.push(`${name}: ${detail}`);
  };
  const groups: number[] = [];
  try {
    // ---- serve, from a short-lived process: it has ended by the time the port is probed ----
    const served = fsdev(root, "--serve", cwd.removed, "--name", fixture.processName);
    const port = portIn(served.stdout ?? "");
    const pid = Number.isNaN(port) ? null : await pidOn(port);
    const group = pid === null ? null : groupOf(pid);
    if (group !== null) groups.push(group);
    check(
      "outlives-turn",
      served.status === 0 && pid !== null && group !== null && runningIn(group) > 0,
      `the serving command exited ${served.status} (${(served.stderr ?? "").trim().split("\n").at(-1)}); port ${port} answered pid ${pid}`,
    );

    // ---- a host restart: a fresh host lists the live one again, and drops one that died behind its back ----
    const live = fsdev(root, "--serve", cwd.restarted, "--name", "quiet");
    const killed = fsdev(root, "--serve", cwd.killed, "--name", "quiet");
    const livePort = portIn(live.stdout ?? "");
    const killedPort = portIn(killed.stdout ?? "");
    const livePid = await pidOn(livePort);
    const killedPid = await pidOn(killedPort);
    if (livePid !== null) groups.push(groupOf(livePid));
    if (killedPid !== null) await stopProcessGroups([groupOf(killedPid)], { graceMs: 100 });
    const restarted = await appHost().processes!();
    const listedPorts = tell.over("restart · processes a fresh host lists", restarted.map((entry) => entry.port));
    check(
      "after-restart",
      livePid !== null && (await pidOn(livePort)) === livePid && listedPorts.includes(livePort) && !listedPorts.includes(killedPort),
      `live port ${livePort} answers pid ${await pidOn(livePort)} (want ${livePid}); the fresh host lists ports ${JSON.stringify(listedPorts)} (want ${livePort}, not the killed ${killedPort})`,
    );
    const listing = fsdev(root);
    check(
      "listing",
      listing.status === 0 && new RegExp(`${cwd.removed}\\n  ${fixture.processName}  port ${port}  log \\S+\\.log`).test(listing.stdout ?? ""),
      `the listing reads:\n${listing.stdout}${listing.stderr}`,
    );

    // ---- --stop closes the port and leaves nothing of the group ----
    const stoppedRun = fsdev(root, "--serve", cwd.stopped, "--name", "quiet");
    const stoppedPort = portIn(stoppedRun.stdout ?? "");
    const stoppedPid = await pidOn(stoppedPort);
    const stoppedGroup = stoppedPid === null ? null : groupOf(stoppedPid);
    if (stoppedGroup !== null) groups.push(stoppedGroup);
    const stop = fsdev(root, "--stop", cwd.stopped, "--name", "quiet");
    check(
      "stop",
      stop.status === 0 && stoppedGroup !== null && !(await answersNow(stoppedPort)) && runningIn(stoppedGroup) === 0,
      `exit ${stop.status}; port ${stoppedPort} answers: ${await answersNow(stoppedPort)}; group ${stoppedGroup} runs ${stoppedGroup === null ? "?" : runningIn(stoppedGroup)}`,
    );

    // ---- removal: the port answered until the remove, then is closed, and no member of the group is left ----
    const answeredBefore = await answersNow(port);
    const removal =
      CONTROL === "no-stop"
        ? // The removal as it was: git takes the tree, and whatever runs there is left alone.
          spawnSync("git", ["worktree", "remove", cwd.removed], { cwd: repo, encoding: "utf8" })
        : fsdev(root, "--remove", cwd.removed);
    // A beat for a port the kernel is still closing.
    await new Promise((done) => setTimeout(done, 200));
    check(
      "stopped-before-removal",
      answeredBefore && removal.status === 0 && !existsSync(cwd.removed) && !(await answersNow(port)) && group !== null && runningIn(group) === 0,
      `answered before: ${answeredBefore}; removal exit ${removal.status} (${(removal.stderr ?? "").trim()}); tree gone: ${!existsSync(cwd.removed)}; ` +
        `port ${port} answers after: ${await answersNow(port)}; group ${group} runs ${group === null ? "?" : runningIn(group)}`,
    );

    // ---- the live checkout, through Kitchen Sink's worktree helper ----
    const state = tmp("state");
    const env = { XDG_STATE_HOME: state, KITCHEN_SINK_HARNESS_LIVE_USER: fixture.liveUser };
    const place = (userId: string, sessionId: string) => ({ flowKind: "claude-code-session", sessionId, userId });
    const livePlace = place(fixture.liveUser, "s-live");
    const statusBefore = git(repo, "status", "--porcelain");
    const headBefore = git(repo, "rev-parse", "HEAD");

    const own = await provisionSessionWorktree(repo, livePlace, env);
    check("live-in-checkout", own.path === repo, `the named user's session works in ${own.path}, want the checkout ${repo}`);

    const other = await provisionSessionWorktree(repo, place(fixture.otherUser, "s-other"), env);
    check(
      "other-user-worktree",
      other.path.startsWith(worktreeRoot(repo, env)) && git(repo, "status", "--porcelain") === statusBefore && git(repo, "rev-parse", "HEAD") === headBefore,
      `another user's session works in ${other.path}; the checkout's status ${JSON.stringify(git(repo, "status", "--porcelain"))}, HEAD moved: ${git(repo, "rev-parse", "HEAD") !== headBefore}`,
    );

    // The live session's turn holds the checkout in use, as the session flow does, on what locate names.
    const lease = await occupyWorktree(locateSessionWorktree(repo, livePlace, env));
    let previewWhileHeld;
    try {
      previewWhileHeld = fsdev(root, "--preview", "--primary", repo, "--user", "goal");
    } finally {
      releaseLock(lease);
    }
    check(
      "preview-refused-while-held",
      previewWhileHeld.status !== 0 && /Refused \(checkout-in-use\)/.test(previewWhileHeld.stderr ?? "") && git(repo, "branch", "--show-current") === "main",
      `exit ${previewWhileHeld.status}: ${(previewWhileHeld.stderr ?? "").trim()}; the checkout is on ${git(repo, "branch", "--show-current")}`,
    );

    git(repo, "switch", "-q", "-c", "preview/goal");
    const onPreview = await provisionSessionWorktree(repo, livePlace, env).then(
      () => null,
      (error: unknown) => error as { reason?: string },
    );
    check(
      "live-refused-on-preview",
      onPreview?.reason === "preview-on" && git(repo, "branch", "--show-current") === "preview/goal",
      `the live session on the preview got ${JSON.stringify(onPreview)}`,
    );
    git(repo, "switch", "-q", "main");

    if (CONTROL !== "") {
      const red = Object.entries(legs).filter(([, ok]) => !ok).map(([name]) => name).sort();
      const want = [...EXPECTED[CONTROL]!].sort();
      if (JSON.stringify(red) === JSON.stringify(want)) {
        return { failures: [...failures, `control ${CONTROL} reddened exactly ${want.join(", ")}, as it must`], evidence: "" };
      }
      return { failures: [...failures, `control ${CONTROL} reddened ${JSON.stringify(red)}, expected ${JSON.stringify(want)}`], evidence: "" };
    }
    return {
      failures,
      evidence:
        `a ${fixture.processName} server outlived the command that served it (pid ${pid}, port ${port}); a fresh host listed the live one and dropped the killed one; ` +
        `--stop closed its port and group; removal closed port ${port} and left nothing of group ${group} though it ignores SIGTERM; ` +
        `${fixture.liveUser} works in the checkout, ${fixture.otherUser} in a worktree with the checkout untouched; the preview refused while the checkout was held, and the live session refused on the preview`,
    };
  } finally {
    await stopProcessGroups(groups, { graceMs: 100 });
  }
});
