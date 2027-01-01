/**
 * The processes a host runs for a worktree: a declared command started in
 * the worktree, in a process group of its own, on a free port it is told as
 * `PORT`, writing to a log, and recorded under the host's root so a later
 * host on the same root (a restart, `fsdev worktrees`) finds it.
 *
 * Every check probes the port or the process table, never only the host's
 * own record.
 */
import { existsSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { localWorkspaceHost, WorkspaceRefusedError, type LocalWorkspaceHostOptions } from "../src/local-host";
import { stopProcessGroups } from "../src/process-group";
import { createRemote, git, tempDir } from "./git-fixtures";
import { runningIn } from "./process-fixtures";

/** A server that answers with the variable it is asked for, and says on its output that it started. */
const SERVER = `
const http = require("node:http");
http.createServer((req, res) => res.end(String(process.env[req.url.slice(1)] ?? "unset"))).listen(Number(process.env.PORT), "127.0.0.1", () => console.log("listening on " + process.env.PORT));
`;
const serverCommand: readonly [string, ...string[]] = [process.execPath, "-e", SERVER];

const noSource = () => ({ kind: "refused" as const, reason: "unused", message: "unused" });

let root: string;
let repo: string;
const started: number[] = [];

/** A host over `repo`, with a `dev` server declared. */
function hostWith(extra: Partial<LocalWorkspaceHostOptions> = {}) {
  return localWorkspaceHost({
    root,
    remotes: { allow: [] },
    localRepositories: [repo],
    source: noSource,
    processes: { dev: { command: serverCommand, port: true, pass: ["GOAL_PASSED"] } },
    ...extra,
  });
}

/** What the port answers for `path`, or `null` when nothing does. */
async function ask(port: number, path: string): Promise<string | null> {
  try {
    const answer = await fetch(`http://127.0.0.1:${port}/${path}`, { signal: AbortSignal.timeout(2_000) });
    return await answer.text();
  } catch {
    return null;
  }
}

/** Ask until it answers, up to five seconds. */
async function answered(port: number, path: string): Promise<string | null> {
  const deadline = Date.now() + 5_000;
  while (Date.now() < deadline) {
    const text = await ask(port, path);
    if (text !== null) return text;
    await new Promise((done) => setTimeout(done, 50));
  }
  return null;
}

beforeEach(() => {
  root = tempDir("host");
  const remote = createRemote("marker A");
  repo = join(tempDir("checkout"), "repo");
  git(join(repo, ".."), "clone", "-q", remote.bare, repo);
});

afterEach(async () => {
  await stopProcessGroups(started.splice(0), { graceMs: 100 });
  rmSync(root, { recursive: true, force: true });
});

describe("a host's processes", () => {
  it("starts a declared command in the worktree, on a free port it is told as PORT, logging its output", async () => {
    const host = hostWith();
    const place = await host.provision({ kind: "repo", repo }, { place: ["run-1"], branch: "fsd/run-1" });

    const running = await host.startProcess!({ place: ["run-1"] }, "dev");
    started.push(running.pid);

    expect(running.port).toEqual(expect.any(Number));
    expect(await answered(running.port!, "PORT")).toBe(String(running.port));
    expect(running.cwd).toBe(place.cwd);
    expect(runningIn(running.pid)).toBeGreaterThan(0);
    expect(readFileSync(running.log, "utf8")).toContain(`listening on ${running.port}`);
  });

  it("sees the names its declaration passes, and no other variable of the host's", async () => {
    process.env.GOAL_PASSED = "passed";
    process.env.HOST_SECRET = "secret";
    try {
      const host = hostWith();
      await host.provision({ kind: "repo", repo }, { place: ["run-1"], branch: "fsd/run-1" });

      const running = await host.startProcess!({ place: ["run-1"] }, "dev");
      started.push(running.pid);

      expect(await answered(running.port!, "GOAL_PASSED")).toBe("passed");
      expect(await ask(running.port!, "HOST_SECRET")).toBe("unset");
    } finally {
      delete process.env.GOAL_PASSED;
      delete process.env.HOST_SECRET;
    }
  });

  it("hands back the process already running under that name, starting no second one", async () => {
    const host = hostWith();
    await host.provision({ kind: "repo", repo }, { place: ["run-1"], branch: "fsd/run-1" });
    const first = await host.startProcess!({ place: ["run-1"] }, "dev");
    started.push(first.pid);

    const again = await host.startProcess!({ place: ["run-1"] }, "dev");

    expect(again.pid).toBe(first.pid);
    expect(again.port).toBe(first.port);
  });

  it("refuses a name the host does not declare, starting nothing", async () => {
    const host = hostWith();
    await host.provision({ kind: "repo", repo }, { place: ["run-1"], branch: "fsd/run-1" });

    const refusal = await host.startProcess!({ place: ["run-1"] }, "worker").catch((error: unknown) => error);

    expect(refusal).toBeInstanceOf(WorkspaceRefusedError);
    expect((refusal as WorkspaceRefusedError).reason).toBe("undeclared-process");
    expect(await host.processes!()).toEqual([]);
  });

  it("stops one by name: its port closes and nothing of its group is left", async () => {
    const host = hostWith();
    await host.provision({ kind: "repo", repo }, { place: ["run-1"], branch: "fsd/run-1" });
    const running = await host.startProcess!({ place: ["run-1"] }, "dev");
    started.push(running.pid);
    expect(await answered(running.port!, "PORT")).not.toBeNull();

    expect(await host.stopProcess!({ place: ["run-1"] }, "dev")).toBe(true);

    expect(await ask(running.port!, "PORT")).toBeNull();
    expect(runningIn(running.pid)).toBe(0);
    expect(await host.stopProcess!({ place: ["run-1"] }, "dev")).toBe(false);
  });

  it("is listed again by a host restarted on the same root while it runs, and forgotten once it has ended", async () => {
    const first = hostWith();
    await first.provision({ kind: "repo", repo }, { place: ["run-1"], branch: "fsd/run-1" });
    await first.provision({ kind: "repo", repo }, { place: ["run-2"], branch: "fsd/run-2" });
    const live = await first.startProcess!({ place: ["run-1"] }, "dev");
    const dead = await first.startProcess!({ place: ["run-2"] }, "dev");
    started.push(live.pid, dead.pid);
    // Ended behind the host's back: its record outlives it.
    await stopProcessGroups([dead.pid], { graceMs: 100 });

    const restarted = hostWith();
    const listed = await restarted.processes!();

    expect(listed.map((entry) => entry.pid)).toEqual([live.pid]);
    expect(await answered(live.port!, "PORT")).toBe(String(live.port));
  });

  it("forgets a record whose process id now names another process", async () => {
    const host = hostWith();
    await host.provision({ kind: "repo", repo }, { place: ["run-1"], branch: "fsd/run-1" });
    const running = await host.startProcess!({ place: ["run-1"] }, "dev");
    started.push(running.pid);
    // The same id, started at another time: what a reused id looks like.
    const file = readdirSync(join(root, ".processes")).find((name) => name.endsWith("-dev.json"))!;
    const record = JSON.parse(readFileSync(join(root, ".processes", file), "utf8")) as { startedAt: string };
    writeFileSync(join(root, ".processes", file), JSON.stringify({ ...record, startedAt: "Thu Jan  1 00:00:00 1970" }));

    expect(await host.processes!()).toEqual([]);
    expect(await host.stopProcess!({ place: ["run-1"] }, "dev")).toBe(false);
    // Not its process any more, so the stop never signalled it.
    expect(await answered(running.port!, "PORT")).toBe(String(running.port));
  });

  it("is stopped by the worktree's removal, before the worktree goes, though it ignores SIGTERM", async () => {
    const stubborn = `process.on("SIGTERM", () => {}); ${SERVER}`;
    const host = hostWith({ processes: { dev: { command: [process.execPath, "-e", stubborn], port: true } } });
    const place = await host.provision({ kind: "repo", repo }, { place: ["run-1"], branch: "fsd/run-1" });
    const running = await host.startProcess!({ place: ["run-1"] }, "dev");
    started.push(running.pid);
    expect(await answered(running.port!, "PORT")).not.toBeNull();

    await host.remove!({ place: ["run-1"] });

    expect(existsSync(place.cwd)).toBe(false);
    expect(await ask(running.port!, "PORT")).toBeNull();
    expect(runningIn(running.pid)).toBe(0);
  });

  it("keeps running when the removal is refused", async () => {
    const host = hostWith();
    const place = await host.provision({ kind: "repo", repo }, { place: ["run-1"], branch: "fsd/run-1" });
    const running = await host.startProcess!({ place: ["run-1"] }, "dev");
    started.push(running.pid);
    writeFileSync(join(place.cwd, "unsaved.txt"), "work nobody has\n");

    const refusal = await host.remove!({ place: ["run-1"] }).catch((error: unknown) => error);

    expect((refusal as WorkspaceRefusedError).reason).toBe("uncommitted-work");
    expect(await answered(running.port!, "PORT")).toBe(String(running.port));
  });

  it("keeps running when git has the worktree locked: the removal is refused before anything is stopped", async () => {
    const host = hostWith();
    const place = await host.provision({ kind: "repo", repo }, { place: ["run-1"], branch: "fsd/run-1" });
    const running = await host.startProcess!({ place: ["run-1"] }, "dev");
    started.push(running.pid);
    git(repo, "worktree", "lock", "--reason", "a run is in it", place.cwd);

    // Twice: a sweep asks again every time, and a refusal of this kind must cost nothing each time.
    for (let attempt = 0; attempt < 2; attempt++) {
      const refusal = await host.remove!({ place: ["run-1"] }).catch((error: unknown) => error);
      expect((refusal as WorkspaceRefusedError).reason).toBe("locked");
      expect(existsSync(place.cwd)).toBe(true);
      expect(await answered(running.port!, "PORT")).toBe(String(running.port));
      expect(runningIn(running.pid)).toBeGreaterThan(0);
    }

    // Unlocked, the same removal goes through and stops it.
    git(repo, "worktree", "unlock", place.cwd);
    await host.remove!({ place: ["run-1"] });
    expect(existsSync(place.cwd)).toBe(false);
    expect(runningIn(running.pid)).toBe(0);
  });
});
