/**
 * The screenshots of a coding task you stop.
 *
 * Why it matters: a task's images are kept until it ends, and a run that ends
 * a task deletes them. A stopped task has no run left to do it, so without a
 * second caller the images of every stopped task would stay on the server for
 * good, behind a task nobody opens again.
 */
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { execFileSync } from "node:child_process";
import { afterEach, describe, expect, it } from "vitest";
import { createClient } from "@flow-state-dev/client";
import { createInboxClient } from "@flow-state-dev/orchestration/inbox";
import { DEFAULT_ORG_ID } from "@flow-state-dev/core";
import type { Harness } from "@flow-state-dev/core/harness";
import { createFlowState, inMemoryStores, type FlowState } from "@flow-state-dev/engine";
import { localWorkspaceHost } from "@flow-state-dev/workspace";
import { workforce } from "@flow-state-dev/workforce/kit";
import { harnessStub } from "../src/harness-stub";
import { harnesses } from "../src/kit";
import { dropTaskScreenshots, TASK_RESULTS } from "../src/task-result";
import type { CodingBoardTask } from "../src/kit/coding-board";
import { codingBoardViewRef } from "../src/browser";
import { seedRepo, workforceFolders } from "./fixtures";

const states: FlowState[] = [];
const dirs: string[] = [];
const releases: (() => void)[] = [];
afterEach(async () => {
  for (const release of releases.splice(0)) release();
  for (const state of states.splice(0)) await state.dispose().catch(() => undefined);
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

const worker = (name: string, extra: string) => `---\nname: ${name}\ndescription: ${name}.\n${extra}---\nYou are ${name}.`;
/** A host's screenshot script: one screen, whose picture the run's change alters. */
const SHOOT = `if [ -f export.txt ]; then w=after; else w=before; fi\nprintf "\\211PNG\\r\\n\\032\\n$w" > "$FSD_SCREENSHOTS_DIR/home.png"\n`;
const until = async <T>(read: () => Promise<T | undefined>, what: string): Promise<T> => {
  for (let n = 0; n < 750; n++) {
    const found = await read();
    if (found !== undefined) return found;
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
  throw new Error(`timed out waiting for ${what}`);
};

async function boot() {
  const root = mkdtempSync(join(tmpdir(), "fsd-stopped-shots-"));
  dirs.push(root);
  const repo = join(root, "repo");
  mkdirSync(repo);
  seedRepo(repo);
  const shoot = join(root, "shoot.sh");
  writeFileSync(shoot, SHOOT);
  const team = join(root, "workforce");
  for (const [file, body] of [
    ["teams/core/workers/lead/WORKER.md", worker("Lead", "delegates:\n  - core.coder\n")],
    ["teams/core/workers/coder/WORKER.md", worker("Coder", "flow: coder\nharness: stub\n")],
  ] as const) {
    mkdirSync(join(team, file, ".."), { recursive: true });
    writeFileSync(join(team, file), body);
  }
  // The first run commits a change; the second is still working when the task is stopped.
  let runs = 0;
  let endSecond = () => {};
  const second = new Promise<void>((resolve) => (endSecond = resolve));
  const stub = harnessStub({
    finalMessage: "Added the export.",
    duringRun: async (run) => {
      runs += 1;
      if (runs > 1) return second;
      writeFileSync(join(run.cwd, "export.txt"), "export\n");
      execFileSync("git", ["add", "."], { cwd: run.cwd });
      execFileSync("git", ["-c", "user.email=stub@example.test", "-c", "user.name=Stub", "commit", "-q", "-m", "add the export"], { cwd: run.cwd });
    },
  });
  const harness: Harness = { id: "stub", label: "Stub", agent: stub.slot, readiness: async () => ({ ready: true }), pass: [] };
  const workspace = localWorkspaceHost({ root: join(root, "runs"), remotes: { allow: ["file"] }, source: () => ({ kind: "repo", repo: `file://${repo}` }) });
  const state = createFlowState({
    kits: [harnesses({ workspace, review: true, screenshots: { commands: [{ command: `sh ${shoot}`, paths: ["**"] }], timeoutMs: 30_000 } }), workforce()],
    folders: workforceFolders(team),
    fill: { [harnesses.slots.harnesses]: [harness] },
    stores: { default: { primary: inMemoryStores() } },
    durable: true,
  });
  states.push(state);
  await state.ready();
  const router = await state.getRouter();
  const stores = (await state.getRuntime()).stores;
  const methods: Record<string, (request: Request, context: { params: { path: string[] } }) => Promise<Response>> = router as never;
  const client = createClient({
    userId: "alice",
    baseUrl: "http://localhost",
    fetcher: (url, init) => {
      const request = new Request(new URL(String(url), "http://localhost"), init);
      return methods[request.method]!(request, { params: { path: new URL(request.url).pathname.replace(/^\/api\/flows\//, "").split("/").map(decodeURIComponent) } });
    },
  });
  const conversation = (await client.flow("agent").createSession({ state: { workerId: "core.lead" } })).id;
  const inbox = createInboxClient(client);
  const board = inbox.board({ flowId: "agent", sessionId: conversation, board: "tasks" });
  const file = (goal: string) => client.flow("agent").send("createTask_tasks", { goal, assignee: "core.coder" }, { sessionId: conversation });
  const read = async (taskId?: string): Promise<CodingBoardTask[]> => (await client.view(codingBoardViewRef(), { sessionId: conversation, ...(taskId === undefined ? {} : { taskId }) })).value;
  const kept = async () => Object.values(await stores.resourceState.getByPrefix("user", `alice:~org:${DEFAULT_ORG_ID}`, "task-results/")).map((entry) => entry.state as Record<string, any>);
  releases.push(endSecond);
  return { file, board, inbox, read, kept, runs: () => runs, endSecond };
}

describe("a coding task you stop while its next run works", () => {
  it("shows its last finished run's result until then, and keeps no screenshot after", async () => {
    const { file, board, inbox, read, kept, runs, endSecond } = await boot();
    await file("Add the export");
    const waiting = await until(async () => (await read()).find((task) => task.asks.length > 0), "the review");
    await inbox.answerOne(waiting.asks[0]!, { value: { verdict: "revise", words: "Name it better" } });
    await until(async () => (runs() > 1 ? true : undefined), "the second run");

    // Another run works on it: the last finished one's evidence still shows, on the task the read names alone.
    const [open] = await read(waiting.id);
    expect(open!.result).toMatchObject({ answer: "Added the export.", branch: expect.stringMatching(/./), screenshots: { screens: [{ name: "home" }] } });
    expect((await read())[0]!.result).toBeNull();

    await board.cancel(waiting.id);
    endSecond();
    const after = await until(async () => (await kept()).find((result) => result.screenshots === null), "the screenshots to go");
    expect(after.answer).toBe("Added the export.");
  }, 60_000);
});

describe("a delete that overlaps the task's next run", () => {
  it("leaves the screenshots a newer run kept while the old ones were being deleted", async () => {
    const shots = (blob: string) => ({ screens: [{ name: "home", before: null, after: blob }] });
    const at = { board: "tasks", taskId: "t1", incarnationId: null };
    let entry: Record<string, unknown> = { taskId: "t1", incarnationId: null, attempt: 1, screenshots: shots("old") };
    const collection = {
      getOptional: async () => {
        const ref = { state: entry, path: "tasks/t1", updateState: async (next: (state: typeof entry) => typeof entry) => void (entry = next(entry)) };
        // The retry's run finishes after the delete read the record, before it writes.
        entry = { ...entry, attempt: 2, screenshots: shots("new") };
        return ref;
      },
      upsert: async (_key: string, update: Record<string, unknown>) => void (entry = { ...entry, ...update }),
    };
    await dropTaskScreenshots({ resources: { [TASK_RESULTS]: collection } }, at, 1);
    expect(entry).toMatchObject({ attempt: 2, screenshots: shots("new") });
  });
});
