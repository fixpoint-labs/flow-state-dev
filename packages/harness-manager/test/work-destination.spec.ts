// FIX-2297, FIX-3109, FIX-3110.
/**
 * Where a coding task works and where its commits go, through the harness
 * kit's coder on a real repository, as a conversation files it.
 *
 * Why it matters: a run in the user's own checkout shares files with the user.
 * Started over their uncommitted work, or let run on after they switch
 * branches, it would mix with their edits or commit to the wrong branch, and
 * nothing would say so. And a task that was told where its work goes must not
 * stop to ask it again.
 */
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createFlowState, inMemoryStores, type FlowState } from "@flow-state-dev/engine";
import { localRepoWorkspaceHost, type WorkspaceHost } from "@flow-state-dev/workspace";
import { workforce } from "@flow-state-dev/workforce/kit";
import type { Harness, HarnessAccess } from "@flow-state-dev/core/harness";
import { askMarkerPath } from "../src/ask";
import { harnessStub, type StubRun } from "../src/harness-stub";
import { harnesses, type WorkDestination } from "../src/kit";
import { widerPlace, workDestinationOf } from "../src/work-destination";
import { seedRepo, workforceFolders } from "./fixtures";

const states: FlowState[] = [];
const dirs: string[] = [];
afterEach(async () => {
  for (const state of states.splice(0)) await state.dispose().catch(() => undefined);
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

const git = (cwd: string, ...args: string[]) => execFileSync("git", args, { cwd, encoding: "utf8", stdio: "pipe" }).trim();
const commit = (run: Pick<StubRun, "cwd">, file: string) => {
  writeFileSync(join(run.cwd, file), `${file}\n`);
  git(run.cwd, "add", file);
  git(run.cwd, "commit", "-q", "-m", `add ${file}`);
};
/** The chain's `n`th run stops on a question. */
const ask = (run: Pick<StubRun, "cwd">, n: number) => {
  const marker = askMarkerPath(run.cwd, 1, n);
  mkdirSync(dirname(marker), { recursive: true });
  writeFileSync(marker, "Which one do you mean?\n");
};
const until = async (what: string, read: () => Promise<boolean> | boolean) => {
  for (let n = 0; n < 1_000; n++) {
    if (await read()) return;
    await new Promise((r) => setTimeout(r, 20));
  }
  throw new Error(`never saw ${what}`);
};
const ENDED = ["done", "failed", "cancelled"];
const NOT_ASKED: WorkDestination = { workIn: "worktree", landOn: "local-branch" };

async function boot(options: {
  duringRun: (run: StubRun, n: number) => void | Promise<void>;
  destination?: WorkDestination;
  live?: boolean;
  /** Who files; only alice may use the checkout. */
  user?: string;
  /** The run works for a while first, as long as nothing stops it. */
  works?: boolean;
  review?: boolean;
  /** What a run that changed files must pass. */
  checks?: readonly string[];
  /** The levels the harness holds. */
  holds?: readonly HarnessAccess[];
  host?: Partial<WorkspaceHost>;
}) {
  const user = options.user ?? "alice";
  const root = mkdtempSync(join(tmpdir(), "fsd-destination-"));
  dirs.push(root);
  const repo = join(root, "repo");
  mkdirSync(repo);
  seedRepo(repo);
  const team = join(root, "workforce");
  for (const [name, extra] of [["lead", "delegates:\n  - core.coder\n"], ["coder", "flow: coder\nharness: stub\n"]] as const) {
    mkdirSync(join(team, "teams/core/workers", name), { recursive: true });
    writeFileSync(join(team, "teams/core/workers", name, "WORKER.md"), `---\nname: ${name}\ndescription: ${name}.\n${extra}---\nYou are ${name}.`);
  }
  let ran = 0;
  const stub = harnessStub({ finalMessage: "done", ...(options.holds === undefined ? {} : { enforcesAccess: options.holds }), ...(options.works === true ? { steps: ["Working"], stepEveryMs: 8_000 } : {}), duringRun: (run) => options.duringRun(run, ran++) });
  const harness: Harness = { id: "stub", label: "Stub", agent: stub.slot, readiness: async () => ({ ready: true }), pass: [] };
  const workspace: WorkspaceHost = {
    ...localRepoWorkspaceHost({ root: join(root, "runs"), repo, ...(options.live === false ? {} : { live: { userId: "alice" } }) }),
    ...options.host,
  };
  const state = createFlowState({
    kits: [harnesses({ workspace, pullRequests: false, review: options.review === true, ...(options.checks === undefined ? {} : { checks: { commands: options.checks } }), destination: options.destination ?? NOT_ASKED }), workforce()],
    folders: workforceFolders(team),
    fill: { [harnesses.slots.harnesses]: [harness] },
    stores: { default: { primary: inMemoryStores() } },
    durable: true,
  });
  states.push(state);
  await state.ready();
  const router = await state.getRouter();
  const stores = (await state.getRuntime()).stores;
  const post = async (path: string[], body: unknown) => {
    const res = await router.POST(
      new Request(`http://localhost/api/flows/${path.join("/")}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }),
      { params: { path } },
    );
    return { status: res.status, body: (await res.json()) as any };
  };
  const conversation = (await post(["agent", "sessions"], { userId: user, state: { workerId: "core.lead" } })).body.session.id as string;
  const task = async (id: string) =>
    Object.values(await stores.resourceState.getByPrefix("session", conversation, "tasks/"))
      .map((entry) => entry.state as Record<string, any>)
      .find((entry) => entry.id === id)!;
  let filed = 0;
  const file = async (input: Record<string, unknown>, more: Record<string, unknown> = {}) => {
    const sent = await post(["agent", conversation, "actions", "createTask_tasks"], { userId: user, input: { goal: `Add thing ${(filed += 1)}`, assignee: "core.coder", input, ...more } });
    expect(sent.status, JSON.stringify(sent.body)).toBe(202);
    const id = sent.body.request.id as string;
    await until("the filing", async () => (await stores.request.get(id))?.status !== "in_progress");
    const output = (await stores.request.get(id))!.result?.output as any;
    return { refused: output.ok === true ? undefined : JSON.stringify(output), id: (output.taskId ?? output.task?.id) as string };
  };
  const settled = async (id: string) => {
    await until("the task to end", async () => ENDED.includes((await task(id)).status));
    return task(id);
  };
  /** Answer the question the task waits on, as the user. */
  const answer = async (id: string) => {
    await until("the question", async () => ["waiting", ...ENDED].includes((await task(id)).status));
    const held = await task(id);
    expect(held.status, JSON.stringify(held)).toBe("waiting");
    const hold = (held.holds as Array<{ id: string; ask: { kind: string } }>).find((one) => one.ask.kind === "question")!;
    const sent = await post(["agent", conversation, "actions", "updateTask_tasks"], { userId: user, input: { id, answers: hold.id, message: "the first" } });
    expect(sent.status, JSON.stringify(sent.body)).toBe(202);
    await until("the answer to be kept", async () => (await stores.request.get(sent.body.request.id))?.status !== "in_progress");
    expect((await stores.request.get(sent.body.request.id))!.result?.output).toMatchObject({ ok: true });
  };
  const board = async (id: string) => {
    const read = await post(["harnesses", "views", "codingBoard"], { userId: user, input: { sessionId: conversation } });
    return (read.body.output as Array<Record<string, unknown>>).find((entry) => entry.id === id)!;
  };
  /** A line typed in the finished run's own session. */
  const talk = async (id: string, message: string) => {
    const { sessionId } = (await task(id)).run as { sessionId: string };
    const sent = await post([(await stores.session.get(sessionId))!.flowKind, sessionId, "actions", "respond"], { userId: user, input: { message } });
    expect(sent.status, JSON.stringify(sent.body)).toBe(202);
    await until("the answer", async () => (await stores.request.get(sent.body.request.id))?.status !== "in_progress");
    expect((await stores.request.get(sent.body.request.id))!.status).toBe("completed");
  };
  return { repo, stub, file, settled, task, answer, board, talk };
}

describe("a coding task in a temp folder", () => {
  const folder = { workIn: "temp-folder" };
  const report = (run: StubRun) => writeFileSync(join(run.cwd, "report.md"), "found it\n");

  it("works in an empty folder over the user's uncommitted changes, cuts no branch or worktree, and hands back where its files are", async () => {
    let found: string[] = [];
    const app = await boot({
      // A review and checks are for code: this run has none, so neither may hold it up.
      review: true,
      checks: ["false"],
      duringRun: (run) => {
        found = readdirSync(run.cwd);
        report(run);
      },
    });
    writeFileSync(join(app.repo, "tracked.txt"), "half an idea\n");
    const before = [git(app.repo, "status", "--porcelain"), git(app.repo, "branch", "--list"), git(app.repo, "worktree", "list")];

    const done = await app.settled((await app.file(folder)).id);
    expect(done.status, JSON.stringify(done)).toBe("done");
    expect(found).toEqual([]);
    expect(done.output).toMatchObject({ branch: null, commits: 0, landed: null, review: null, path: app.stub.runs[0]!.cwd });
    expect(readFileSync(join(done.output.path, "report.md"), "utf8")).toBe("found it\n");
    expect([git(app.repo, "status", "--porcelain"), git(app.repo, "branch", "--list"), git(app.repo, "worktree", "list")]).toEqual(before);
    expect((await app.board(done.id)).destination).toEqual({ workIn: "temp-folder", landOn: null, pullRequest: null });

    // It is told where the project is, and nothing of branches, commits or checks.
    const { prompt } = app.stub.runs[0]!;
    expect(prompt).toContain(app.repo);
    expect(prompt).not.toMatch(/on branch|commit what you change|must pass/i);

    // A follow-up goes on in the same folder, with what is there.
    const next = await app.settled((await app.file({}, { followUpOf: done.id, assignee: undefined })).id);
    expect(next.status, JSON.stringify(next)).toBe("done");
    expect(next.output.path).toBe(done.output.path);
    expect(found).toEqual(["report.md"]);

    // Removed since, it is made again.
    rmSync(done.output.path, { recursive: true, force: true });
    expect((await app.settled((await app.file({}, { followUpOf: done.id, assignee: undefined })).id)).status).toBe("done");
    expect(found).toEqual([]);
  }, 60_000);

  it("holds the run to its folder where the harness can be held, and still runs one that can't", async () => {
    const held = await boot({ duringRun: report, holds: ["contained", "full"] });
    const { id } = await held.file(folder);
    expect((await held.settled(id)).status).toBe("done");
    expect(held.stub.runs[0]!.access).toBe("contained");
    // Its session knows where the project is, so going on with it after the end is held as well.
    await held.talk(id, "Now change the project");
    expect(held.stub.runs[1]!).toMatchObject({ cwd: held.stub.runs[0]!.cwd, access: "contained" });
    // The lead for a contained checkout asks for commits, and there are none here.
    expect(held.stub.runs[0]!.prompt).not.toContain("the host commits");

    const loose = await boot({ duringRun: report, holds: ["full"] });
    expect((await loose.settled((await loose.file(folder)).id)).status).toBe("done");
    expect(loose.stub.runs[0]!.access).not.toBe("contained");
  }, 60_000);

  it("asks nobody first, takes no place for commits, and is refused where the source refuses the run", async () => {
    expect(widerPlace({ workIn: "temp-folder" }, NOT_ASKED)).toBeUndefined();
    const app = await boot({ duringRun: report, host: { source: () => ({ kind: "refused", reason: "not-a-member", message: "alice is not on this project" }) } });
    expect((await app.file({ ...folder, landOn: "local-branch" })).refused).toContain("destination_conflict");
    expect((await app.file({ ...folder, pullRequest: 7 })).refused).toContain("destination_conflict");
    const refused = await app.settled((await app.file(folder)).id);
    expect(refused.status).toBe("failed");
    expect(refused.error).toContain("alice is not on this project");
    expect(app.stub.runs).toEqual([]);
  }, 60_000);
});

describe("a coding task in the current branch", () => {
  const current = { workIn: "current-branch" };

  it("works in the repository's own checkout and leaves its commits on the branch checked out there, asking nobody", async () => {
    const app = await boot({ review: false, duringRun: (run) => commit(run, "made.txt") });
    git(app.repo, "checkout", "-q", "-b", "mine");
    const done = await app.settled((await app.file(current)).id);
    expect(done.status, JSON.stringify(done)).toBe("done");
    expect(app.stub.runs[0]!.cwd).toBe(app.repo);
    expect(app.stub.runs[0]!.prompt).toContain("(mine)");
    expect(git(app.repo, "log", "--format=%s", "mine")).toContain("add made.txt");
    expect(git(app.repo, "branch", "--format=%(refname:short)").split("\n").sort()).toEqual(["main", "mine"]);
    expect(done.output).toMatchObject({ branch: "mine", commits: 1, landed: null });
    expect((await app.board(done.id)).destination).toEqual({ workIn: "current-branch", landOn: null, pullRequest: null });
  }, 60_000);

  it("refuses to start over uncommitted changes, naming them, and touches none", async () => {
    const app = await boot({ duringRun: (run) => commit(run, "made.txt") });
    writeFileSync(join(app.repo, "tracked.txt"), "half an idea\n");
    const failed = await app.settled((await app.file(current)).id);
    expect(failed.status).toBe("failed");
    expect(JSON.stringify(failed)).toContain("tracked.txt");
    expect(app.stub.runs).toEqual([]);
    expect(git(app.repo, "status", "--porcelain")).toBe("M tracked.txt");
  }, 60_000);

  it("runs one task at a time, the second on top of the first's commits", async () => {
    let inside = 0;
    const seen: Array<{ inside: number; log: string }> = [];
    const app = await boot({
      duringRun: async (run, n) => {
        seen.push({ inside: ++inside, log: git(run.cwd, "log", "--format=%s") });
        await new Promise((r) => setTimeout(r, 400));
        commit(run, `made-${n}.txt`);
        inside -= 1;
      },
    });
    const [one, two] = [await app.file(current), await app.file(current)];
    const ended = [await app.settled(one.id), await app.settled(two.id)];
    expect(ended.map((task) => [task.status, task.output?.commits])).toEqual([["done", 1], ["done", 1]]);
    expect(seen.map((run) => run.inside)).toEqual([1, 1]);
    expect(seen[1]!.log).toContain("add made-0.txt");
  }, 60_000);

  it("leaves an edit the user made meanwhile uncommitted, and still finishes", async () => {
    const app = await boot({
      duringRun: (run) => {
        writeFileSync(join(run.cwd, "tracked.txt"), "the user's own edit\n");
        commit(run, "made.txt");
      },
    });
    const done = await app.settled((await app.file(current)).id);
    expect(done.status, JSON.stringify(done)).toBe("done");
    expect(git(app.repo, "status", "--porcelain")).toBe("M tracked.txt");
    expect(git(app.repo, "show", "--name-only", "--format=", "HEAD")).toBe("made.txt");
  }, 60_000);

  it("stops when the user switches branches under it, saying so, and commits nothing to the other branch", async () => {
    const app = await boot({ works: true, duringRun: (run) => commit(run, "late.txt") });
    const { id } = await app.file(current);
    await until("the run to start", () => app.stub.runs.length === 1);
    git(app.repo, "checkout", "-q", "-b", "elsewhere");
    await until("the run to be stopped", async () => (await app.task(id)).status !== "running" || (await app.task(id)).attempts > 1);
    expect(JSON.stringify(await app.task(id))).toContain("was switched from main to elsewhere");
    await app.settled(id);
    expect(git(app.repo, "log", "--format=%s", "elsewhere")).toBe("root");
    expect(existsSync(join(app.repo, "..", "repo.lock"))).toBe(false);
  }, 60_000);

  it("is refused where the app doesn't allow the user's own checkout", async () => {
    const app = await boot({ live: false, duringRun: (run) => commit(run, "made.txt") });
    const failed = await app.settled((await app.file(current)).id);
    expect(failed.status).toBe("failed");
    expect(JSON.stringify(failed)).toContain("doesn't allow you that here");
    expect(app.stub.runs).toEqual([]);
  }, 60_000);

  it("is refused to anyone but the user whose checkout it is, who still get a worktree", async () => {
    const app = await boot({ user: "bob", duringRun: (run) => commit(run, "made.txt") });
    const failed = await app.settled((await app.file(current)).id);
    expect(failed.status).toBe("failed");
    expect(JSON.stringify(failed)).toContain("doesn't allow you that here");
    expect(app.stub.runs).toEqual([]);
    expect((await app.settled((await app.file({})).id)).status).toBe("done");
    expect(app.stub.runs[0]!.cwd).not.toBe(app.repo);
    expect(git(app.repo, "log", "--format=%s", "main")).toBe("root");
  }, 60_000);
});

describe("where a worktree task's commits go", () => {
  const opened = { kind: "pull-request" as const, url: "https://github.com/acme/app/pull/12", number: 12, branch: "b", base: "main", remote: "origin" };
  /** A host whose pull requests are opened by `land`, on no network. */
  const lands = (land: WorkspaceHost["land"]): Partial<WorkspaceHost> => ({
    landWays: async () => ["pull-request", "merge"],
    existingPullRequest: async () => null,
    land: land!,
  });

  it("opens a pull request when the task finishes, with nobody asked, even where every run is reviewed", async () => {
    const asked: unknown[] = [];
    const app = await boot({
      review: true,
      destination: { workIn: "worktree", landOn: "pull-request" },
      duringRun: (run) => commit(run, "made.txt"),
      host: lands(async (_target, request) => (asked.push(request), opened as never)),
    });
    const done = await app.settled((await app.file({})).id);
    expect(done.status, JSON.stringify(done)).toBe("done");
    expect(asked).toHaveLength(1);
    // Nobody reviewed it, so it isn't recorded as reviewed, and the pull request doesn't say it was. FIX-3565
    expect((asked[0] as { body: string }).body).toMatch(/Opened from a coding run\. Nobody reviewed it first\.$/);
    expect(done.output).toMatchObject({ review: null, landed: { kind: "pull-request", number: 12 } });
    expect(app.stub.runs[0]!.prompt).toContain("one is opened from your commits");
    expect(app.stub.runs[0]!.cwd).not.toBe(app.repo);
  }, 60_000);

  it("shows a follow-up going to the pull request its first task opened, not to a new one", async () => {
    const app = await boot({
      destination: { workIn: "worktree", landOn: "pull-request" },
      duringRun: (run, n) => commit(run, `made-${n}.txt`),
      host: lands(async () => opened as never),
    });
    const first = await app.file({});
    expect((await app.settled(first.id)).status).toBe("done");
    const next = await app.file({}, { assignee: undefined, followUpOf: first.id });
    expect(next.refused).toBeUndefined();
    expect((await app.board(next.id)).destination).toEqual({ workIn: "worktree", landOn: "pull-request", pullRequest: 12 });
    expect((await app.board(first.id)).destination).toMatchObject({ pullRequest: null });
    await app.settled(next.id);
  }, 60_000);

  it("opens none for a run that changed nothing", async () => {
    const asked: unknown[] = [];
    const app = await boot({ destination: { workIn: "worktree", landOn: "pull-request" }, duringRun: () => undefined, host: lands(async (_t, request) => (asked.push(request), opened as never)) });
    expect((await app.settled((await app.file({})).id)).status).toBe("done");
    expect(asked).toEqual([]);
  }, 60_000);

  // FIX-3578. A follow-up works on its first task's branch, whose commits are past its cut whether they merged or not.
  describe("a follow-up on a branch that already landed", () => {
    const PATH = process.env.PATH;
    let pr12: string;
    const merges: string[] = [];
    /** What GitHub says of #12, which the first task's landing opened. */
    const now = (state: "open" | "merged" | "closed", head: string, mergedAt = new Date().toISOString()) =>
      writeFileSync(pr12, JSON.stringify({ number: 12, html_url: opened.url, state: state === "open" ? "open" : "closed", merged: state === "merged", merged_at: state === "merged" ? mergedAt : null, head: { ref: "b", sha: head }, base: { ref: "main" } }));
    beforeEach(() => {
      const bin = mkdtempSync(join(tmpdir(), "fsd-destination-gh-"));
      dirs.push(bin);
      pr12 = join(bin, "pr-12.json");
      // `gh` on PATH: reads back #12 as `now` left it, and says its head holds every commit asked about.
      writeFileSync(join(bin, "gh"), `#!/bin/sh\ncase "$*" in *pulls/12) cat '${pr12}';; *compare/*) echo '{"status":"behind"}';; *) exit 1;; esac\n`, { mode: 0o755 });
      process.env.PATH = `${bin}:${PATH ?? ""}`;
    });
    afterEach(() => {
      if (PATH === undefined) delete process.env.PATH;
      else process.env.PATH = PATH;
    });

    /** A first task that landed on #12, then a follow-up that does `second`, and, when that asks a question, goes on to do nothing once it is answered. */
    async function followUp(second: (run: StubRun) => void, after: (head: string, cwd: string) => void, host: Partial<WorkspaceHost> = {}, asks = false) {
      const landed: string[] = [];
      const app = await boot({
        destination: { workIn: "worktree", landOn: "pull-request" },
        duringRun: (run, n) => (n === 0 ? commit(run, "made.txt") : n === 1 ? second(run) : undefined),
        host: { ...lands(async (target) => (landed.push(git(target.cwd, "rev-parse", "HEAD")), opened as never)), baseTip: async () => undefined, ...host },
      });
      const first = await app.file({});
      expect((await app.settled(first.id)).status).toBe("done");
      after(landed[0]!, app.stub.runs[0]!.cwd);
      const next = await app.file({}, { assignee: undefined, followUpOf: first.id });
      expect(next.refused).toBeUndefined();
      if (asks) await app.answer(next.id);
      const ended = await app.settled(next.id);
      expect(app.stub.runs).toHaveLength(asks ? 3 : 2);
      return { app, ended, landed, cwd: app.stub.runs[1]!.cwd };
    }

    it.each(["merged", "open"] as const)("ends with its report, landing nothing, when it commits nothing and the pull request that holds the work is %s", async (state) => {
      // Nothing reaches the base here, as after a squash: only the pull request says the work landed.
      const { ended, landed, cwd } = await followUp((run) => writeFileSync(join(run.cwd, "notes.txt"), "half done\n"), (head) => now(state, head));
      expect(ended.status, JSON.stringify(ended)).toBe("done");
      expect(ended.output).toMatchObject({ answer: "done", review: null, landed: null });
      expect(landed).toHaveLength(1);
      // What it left uncommitted is still there.
      expect(readFileSync(join(cwd, "notes.txt"), "utf8")).toBe("half done\n");
    }, 60_000);

    it("ends with its report, landing nothing, when it commits nothing and the base holds a commit the user added and merged by hand", async () => {
      let base: string | undefined;
      const { ended, landed } = await followUp(() => undefined, (_head, cwd) => {
        commit({ cwd }, "by-hand.txt");
        base = git(cwd, "rev-parse", "HEAD");
      }, { baseTip: async () => base });
      expect(ended.status, JSON.stringify(ended)).toBe("done");
      expect(ended.output).toMatchObject({ answer: "done", landed: null });
      expect(landed).toHaveLength(1);
    }, 60_000);

    it("lands again when GitHub can't say what became of the pull request", async () => {
      const { landed } = await followUp(() => undefined, () => undefined);
      expect(landed).toHaveLength(2);
    }, 60_000);

    it("lands nothing when the pull request moved past the work before it merged, as GitHub's Update branch does", async () => {
      const { ended, landed } = await followUp(() => undefined, () => now("merged", "e".repeat(40), "2020-01-01T00:00:00Z"));
      expect(ended.status, JSON.stringify(ended)).toBe("done");
      expect(landed).toHaveLength(1);
    }, 60_000);

    // The run can push: commits it put on the pull request and then took off its branch are nothing anybody accepted.
    it.each(["open", "merged"] as const)("doesn't take the work as landed when the pull request gained commits during the round and is %s", async (state) => {
      let base: string | undefined;
      const { landed } = await followUp(
        () => now(state, "e".repeat(40), new Date(Date.now() + 60_000).toISOString()),
        (head) => (now("open", head), (base = head)),
        // Merged, the base holds the earlier work too.
        { baseTip: async () => (state === "merged" ? base : undefined) },
      );
      expect(landed).toHaveLength(2);
    }, 60_000);

    // The answer's turn goes on with the same attempt, so what the asking turn did to the pull request is still the run's own.
    it("doesn't take the work as landed when the run merged more on the pull request, then asked a question that was answered", async () => {
      const { landed } = await followUp((run) => (now("merged", "e".repeat(40)), ask(run, 2)), (head) => now("open", head), {}, true);
      expect(landed).toHaveLength(2);
    }, 60_000);

    it.each([
      ["merged past the work before the run began", () => now("merged", "e".repeat(40), "2020-01-01T00:00:00Z")],
      ["open on the work", (head: string) => now("open", head)],
    ] as const)("lands nothing after an answered question when the pull request was %s", async (_state, after) => {
      const { ended, landed } = await followUp((run) => ask(run, 2), after, {}, true);
      expect(ended.status, JSON.stringify(ended)).toBe("done");
      expect(ended.output).toMatchObject({ answer: "done", landed: null });
      expect(landed).toHaveLength(1);
    }, 60_000);

    it("lands nothing when it commits nothing after the work was merged into the user's checkout", async () => {
      const { ended, landed } = await followUp(() => undefined, () => undefined, {
        land: async (target) => {
          merges.push(git(target.cwd, "rev-parse", "HEAD"));
          return { kind: "merge", branch: "main", commit: "d".repeat(40), checkout: target.cwd, from: target.branch };
        },
      });
      expect(ended.status, JSON.stringify(ended)).toBe("done");
      expect(landed).toEqual([]);
      expect(merges.splice(0)).toHaveLength(1);
    }, 60_000);

    it("lands what it commits after the pull request merged", async () => {
      const { ended, landed } = await followUp((run) => commit(run, "more.txt"), (head) => now("merged", head));
      expect(ended.status, JSON.stringify(ended)).toBe("done");
      expect(landed).toHaveLength(2);
      expect(landed[1]).not.toBe(landed[0]);
      expect(ended.output.landed).toMatchObject({ kind: "pull-request" });
    }, 60_000);

    it("lands the earlier commits again when their pull request was closed without merging", async () => {
      const { landed } = await followUp(() => undefined, (head) => now("closed", head));
      expect(landed).toHaveLength(2);
    }, 60_000);
  });

  it("asks the user when the run put its own commits on the base, then asked a question that was answered", async () => {
    let base: string | undefined;
    const app = await boot({
      destination: { workIn: "worktree", landOn: "pull-request" },
      duringRun: (run, n) => {
        if (n > 0) return;
        commit(run, "made.txt");
        base = git(run.cwd, "rev-parse", "HEAD");
        ask(run, 1);
      },
      host: { ...lands(async (target) => ({ kind: "in-base", base: "main", commit: git(target.cwd, "rev-parse", "HEAD") })), baseTip: async () => base },
    });
    const { id } = await app.file({});
    await app.answer(id);
    await until("the second run", () => app.stub.runs.length === 2);
    await until("the task to ask", async () => ["waiting", ...ENDED].includes((await app.task(id)).status));
    const task = await app.task(id);
    expect(task.status, JSON.stringify(task)).toBe("waiting");
  }, 60_000);

  it("asks the user, naming no failure, when the run put its own commits on the base", async () => {
    const app = await boot({
      destination: { workIn: "worktree", landOn: "pull-request" },
      duringRun: (run) => commit(run, "made.txt"),
      host: lands(async (target) => ({ kind: "in-base", base: "main", commit: git(target.cwd, "rev-parse", "HEAD") })),
    });
    const { id } = await app.file({});
    await until("the task to ask", async () => ["waiting", ...ENDED].includes((await app.task(id)).status));
    const task = await app.task(id);
    expect(task.status, JSON.stringify(task)).toBe("waiting");
    expect(JSON.stringify(task.holds)).not.toContain("failed");
  }, 60_000);

  it("keeps the work on its local branch when the task says so, over a default that opens one", async () => {
    const asked: unknown[] = [];
    const app = await boot({
      destination: { workIn: "worktree", landOn: "pull-request" },
      duringRun: (run) => commit(run, "made.txt"),
      host: lands(async (_target, request) => (asked.push(request), opened as never)),
    });
    const done = await app.settled((await app.file({ landOn: "local-branch" })).id);
    expect(done.status, JSON.stringify(done)).toBe("done");
    expect(asked).toEqual([]);
    expect(git(app.repo, "log", "--format=%s", done.output.branch)).toContain("add made.txt");
  }, 60_000);

  it("asks first when someone else's pull request is already open from the branch, rather than pushing to it", async () => {
    const pushed: unknown[] = [];
    const app = await boot({
      destination: { workIn: "worktree", landOn: "pull-request" },
      duringRun: (run) => commit(run, "made.txt"),
      host: {
        ...lands(async (_target, request) => (pushed.push(request), opened as never)),
        existingPullRequest: async (target) => ({ ...opened, number: 40, url: "https://github.com/acme/app/pull/40", branch: target.branch }) as never,
      },
    });
    const { id } = await app.file({});
    await until("the task to ask", async () => ["waiting", ...ENDED].includes((await app.task(id)).status));
    expect((await app.task(id)).status).toBe("waiting");
    expect(pushed).toEqual([]);
  }, 60_000);

  it("asks first when it can't tell whether one is already open from the branch", async () => {
    const pushed: unknown[] = [];
    const app = await boot({
      destination: { workIn: "worktree", landOn: "pull-request" },
      duringRun: (run) => commit(run, "made.txt"),
      host: {
        ...lands(async (_target, request) => (pushed.push(request), opened as never)),
        existingPullRequest: async () => {
          throw new Error("GitHub is down");
        },
      },
    });
    const { id } = await app.file({});
    await until("the task to ask", async () => ["waiting", ...ENDED].includes((await app.task(id)).status));
    expect((await app.task(id)).status).toBe("waiting");
    expect(pushed).toEqual([]);
  }, 60_000);

  it("asks before a second try, once the run it was handed to opened a pull request of its own", async () => {
    let tries = 0;
    let runs = 0;
    const app = await boot({
      destination: { workIn: "worktree", landOn: "pull-request" },
      duringRun: (run, n) => {
        runs = n + 1;
        commit(run, `made-${n}.txt`);
      },
      host: {
        ...lands(async () => {
          tries += 1;
          throw new Error("the push was refused");
        }),
        existingPullRequest: async (target) => (runs < 2 ? null : ({ ...opened, number: 40, url: "https://github.com/acme/app/pull/40", branch: target.branch } as never)),
      },
    });
    const { id } = await app.file({});
    await until("the task to ask", async () => ["waiting", ...ENDED].includes((await app.task(id)).status));
    expect((await app.task(id)).status).toBe("waiting");
    expect({ runs, tries }).toEqual({ runs: 2, tries: 1 });
  }, 60_000);

  it("asks the user once a pull request can't be opened, rather than ending as if it had been", async () => {
    const app = await boot({
      destination: { workIn: "worktree", landOn: "pull-request" },
      duringRun: (run, n) => commit(run, `made-${n}.txt`),
      host: lands(async () => {
        throw new Error("GitHub is down");
      }),
    });
    const { id } = await app.file({});
    await until("the task to ask", async () => (await app.task(id)).status === "waiting");
    const holds = JSON.stringify((await app.task(id)).holds);
    expect(holds).toContain("GitHub is down");
  }, 60_000);
});

describe("what a filer may say", () => {
  it("refuses choices that contradict each other, naming the one to leave out", async () => {
    const app = await boot({ duringRun: () => undefined });
    expect((await app.file({ workIn: "current-branch", landOn: "pull-request" })).refused).toContain("Leave out landOn");
    expect((await app.file({ workIn: "current-branch", pullRequest: 4 })).refused).toContain("Leave out pullRequest");
    expect((await app.file({ landOn: "local-branch", pullRequest: 4 })).refused).toContain("Leave out landOn");
    expect(app.stub.runs).toEqual([]);
  }, 60_000);

  it("reads a pull request, or a place for the commits, as asking for a worktree, whatever the default", () => {
    const defaults: WorkDestination = { workIn: "current-branch", landOn: "local-branch" };
    expect(workDestinationOf({}, defaults)).toEqual({ workIn: "current-branch", landOn: null });
    expect(workDestinationOf({ pullRequest: 4 }, defaults)).toEqual({ workIn: "worktree", landOn: "pull-request" });
    expect(workDestinationOf({ landOn: "pull-request" }, defaults)).toEqual({ workIn: "worktree", landOn: "pull-request" });
    expect(workDestinationOf({ workIn: "worktree" }, defaults)).toEqual({ workIn: "worktree", landOn: "local-branch" });
    expect(workDestinationOf({}, undefined)).toEqual({ workIn: null, landOn: null });
  });

  it("calls a place wider only when the default reaches neither the user's branch nor GitHub as it does", () => {
    const own: WorkDestination = { workIn: "worktree", landOn: "pull-request" };
    const local: WorkDestination = { workIn: "worktree", landOn: "local-branch" };
    const current: WorkDestination = { workIn: "current-branch", landOn: "pull-request" };
    expect([own, local, current].map((defaults) => widerPlace({ workIn: "current-branch" }, defaults))).toEqual(["current-branch", "current-branch", undefined]);
    expect([own, local, current].map((defaults) => widerPlace({ landOn: "pull-request" }, defaults))).toEqual([undefined, "pull-request", "pull-request"]);
    expect([own, local, current].map((defaults) => widerPlace({ pullRequest: 4 }, defaults))).toEqual([undefined, "pull-request", "pull-request"]);
    // A worktree lands where the app says its commits go, which the current branch never reached.
    expect(widerPlace({ workIn: "worktree" }, current)).toBe("pull-request");
    for (const defaults of [own, local, current]) {
      expect(widerPlace({}, defaults)).toBeUndefined();
      expect(widerPlace({ landOn: "local-branch" }, defaults)).toBeUndefined();
    }
    expect(widerPlace({ pullRequest: 4 }, undefined)).toBeUndefined();
  });
});
