// FIX-3258.
/**
 * Which coding agent a task runs on when nobody chose one: none. A sign-in on
 * the machine isn't consent to spend that account from this app, so with no
 * *Code with* pick, no worker `harness:` and no kit `defaultHarness`, a coding
 * filing is refused with the question, naming each ready agent (or, with none
 * ready, what to run for each), and nothing is filed. A pick answers it for the
 * conversation; a chosen agent that isn't ready is never swapped for one that is.
 *
 * Graded on the filing tool's answer and the stored board, through the router
 * a client files with.
 */
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { createFlowState, inMemoryStores, type FlowState } from "@flow-state-dev/engine";
import { localWorkspaceHost } from "@flow-state-dev/workspace";
import { workforce } from "@flow-state-dev/workforce/kit";
import type { Harness, HarnessReadiness } from "@flow-state-dev/core/harness";
import { scriptedHarness } from "../src/scripted-harness";
import { workforceFolders } from "./fixtures";
import { harnesses } from "../src/kit";

const states: FlowState[] = [];
const dirs: string[] = [];
afterEach(async () => {
  for (const state of states.splice(0)) await state.dispose().catch(() => undefined);
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

const worker = (name: string, extra: string) => `---\nname: ${name}\ndescription: ${name}.\n${extra}---\nYou are ${name}.`;

/** Lead files coding work; Coder names no harness, Pinned names codex in its own `harness:`. */
function team(): string {
  const dir = join(mkdtempSync(join(tmpdir(), "fsd-nothing-chosen-")), "workforce");
  dirs.push(dirname(dir));
  const files: Record<string, string> = {
    "teams/core/workers/lead/WORKER.md": worker("Lead", "delegates:\n  - core.coder\n  - core.pinned\n"),
    "teams/core/workers/coder/WORKER.md": worker("Coder", "flow: coder\n"),
    "teams/core/workers/pinned/WORKER.md": worker("Pinned", "flow: coder\nharness: codex\n"),
  };
  for (const [file, body] of Object.entries(files)) {
    mkdirSync(join(dir, file, ".."), { recursive: true });
    writeFileSync(join(dir, file), body);
  }
  return dir;
}

const NOT_SIGNED_IN = (id: string): HarnessReadiness => ({ ready: false, reason: `${id} isn't signed in`, remedy: `Run \`${id} login\`` });
const agent = (id: string, label: string, ready: boolean): Harness => ({
  id,
  label,
  agent: scriptedHarness({ stepEveryMs: 1 }).slot,
  readiness: async () => (ready ? { ready: true } : NOT_SIGNED_IN(id)),
  pass: [],
});
const workspace = localWorkspaceHost({ root: join(tmpdir(), "fsd-nothing-chosen-runs"), remotes: { allow: [] }, source: () => ({ kind: "repo", repo: tmpdir() }) });

type Filed = { ok: true; taskId: string } | { ok: false; error: string };

/** An app with Claude Code, Codex and Cursor filled, `ready` naming those signed in, and the kit's `defaultHarness` when given. */
async function boot(ready: readonly string[], defaultHarness?: string) {
  const state = createFlowState({
    kits: [harnesses({ workspace, ...(defaultHarness === undefined ? {} : { defaultHarness }) }), workforce()],
    folders: workforceFolders(team()),
    fill: {
      [harnesses.slots.harnesses]: [
        agent("claude-code", "Claude Code", ready.includes("claude-code")),
        agent("codex", "Codex", ready.includes("codex")),
        agent("cursor", "Cursor", ready.includes("cursor")),
      ],
    },
    stores: { default: { primary: inMemoryStores() } },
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
  const created = await post(["agent", "sessions"], { userId: "alice", state: { workerId: "core.lead" } });
  expect(created.status, JSON.stringify(created.body)).toBe(201);
  const conversation = created.body.session.id as string;
  const settle = async (requestId: string) => {
    for (let n = 0; n < 300 && (await stores.request.get(requestId))?.status === "in_progress"; n++) await new Promise((r) => setTimeout(r, 10));
    return stores.request.get(requestId);
  };
  let filings = 0;
  /** File a held task on `assignee` (nothing runs), as the conversation's task tool does. */
  const file = async (assignee = "core.coder", held = true): Promise<Filed> => {
    const sent = await post(["agent", conversation, "actions", "createTask_tasks"], { userId: "alice", input: { goal: `Skip archived rows ${(filings += 1)}`, assignee, held } });
    expect(sent.status, JSON.stringify(sent.body)).toBe(202);
    return (await settle(sent.body.request.id))?.result?.output as Filed;
  };
  /** The conversation's board, as stored. */
  const board = async () =>
    Object.values(await stores.resourceState.getByPrefix("session", conversation, "tasks/")).map((entry) => entry.state as { id: string; status: string; error?: string; input?: Record<string, unknown> });
  /** Set the conversation's *Code with* pick, as its picker does. */
  const pick = async (codeWith: Record<string, unknown>) => {
    const sent = await post(["agent", conversation, "actions", "setSessionFields"], { userId: "alice", input: { fields: { codeWith } } });
    expect(sent.status, JSON.stringify(sent.body)).toBe(202);
    await settle(sent.body.request.id);
  };
  /** The readiness view's rows, read for the conversation (`sessionId`) or, with `bare`, with none. */
  const readiness = async (bare = false, as: { userId: string; sessionId?: string } = { userId: "alice" }) => {
    const sent = await post(["harnesses", "views", "readiness"], { userId: as.userId, input: bare ? {} : { sessionId: as.sessionId ?? conversation } });
    expect(sent.status, JSON.stringify(sent.body)).toBe(200);
    if (!Array.isArray(sent.body.output)) throw new Error(JSON.stringify(sent.body).slice(0, 400));
    return sent.body.output as { harness: string; ready: boolean; chosen: boolean }[];
  };
  return { file, board, pick, readiness };
}

const refusal = (filed: Filed): string => {
  expect(filed, JSON.stringify(filed)).toMatchObject({ ok: false });
  return (filed as { error: string }).error;
};

describe("a coding filing with no agent chosen", () => {
  it("is refused, nothing filed, asking for a pick in Code with and naming the one ready agent", async () => {
    const app = await boot(["claude-code"]);
    const error = refusal(await app.file());
    expect(error).toMatch(/^harness_unchosen: /);
    expect(error).toContain("Code with");
    expect(error).toContain("Claude Code (claude-code)");
    // Readiness never picks: the unready ones aren't offered.
    expect(error).not.toMatch(/Codex|Cursor/);
    expect(error).toContain("Nothing was filed.");
    expect(await app.board()).toEqual([]);
  });

  it("with no agent ready, is refused naming what to run for each, and nothing is filed", async () => {
    const app = await boot([]);
    const error = refusal(await app.file());
    expect(error).toMatch(/^harness_unchosen: no coding agent is chosen for this conversation, and none is ready on this machine\./);
    for (const id of ["claude-code", "codex", "cursor"]) expect(error).toContain(`Run \`${id} login\`.`);
    expect(error).toContain("Code with");
    expect(await app.board()).toEqual([]);
  });
});

describe("a coding filing once an agent is chosen", () => {
  it("after a Code with pick of a ready agent, files on it, and the next filing in the conversation asks nothing", async () => {
    const app = await boot(["claude-code"]);
    expect(refusal(await app.file())).toMatch(/^harness_unchosen: /);
    await app.pick({ harness: "claude-code" });
    const first = await app.file();
    const second = await app.file();
    expect(first).toMatchObject({ ok: true });
    expect(second).toMatchObject({ ok: true });
    const board = await app.board();
    expect(board.map((task) => task.input?.harness)).toEqual(["claude-code", "claude-code"]);
  });

  it("with the kit's defaultHarness (the app's setting) naming one, files on it with no question", async () => {
    const app = await boot(["claude-code"], "claude-code");
    expect(await app.file()).toMatchObject({ ok: true });
    expect((await app.board()).map((task) => task.input?.harness)).toEqual(["claude-code"]);
  });

  it("with only the worker's own harness: naming one, files on it with no question", async () => {
    const app = await boot(["codex"]);
    expect(await app.file("core.pinned")).toMatchObject({ ok: true });
    expect((await app.board()).map((task) => task.input?.harness)).toEqual(["codex"]);
  });

  it("on a chosen agent that isn't ready, is refused naming what to run, never swapped for a ready one", async () => {
    const app = await boot(["claude-code"], "codex");
    const filed = await app.file("core.coder", false);
    expect(filed).toMatchObject({ ok: true });
    let task: Awaited<ReturnType<typeof app.board>>[number] | undefined;
    for (let n = 0; n < 300 && !["errored", "completed"].includes((task = (await app.board())[0])?.status ?? ""); n++) await new Promise((r) => setTimeout(r, 20));
    expect(task?.status).toBe("errored");
    expect(task?.error).toContain("Run `codex login`.");
    expect(task?.input?.harness).toBe("codex");
  });
});

describe("the readiness view's mark", () => {
  const marked = (entries: { harness: string; chosen: boolean }[]) => entries.filter((entry) => entry.chosen).map((entry) => entry.harness);

  it("marks no agent while nothing is chosen, then the conversation's pick, the agent its filing froze", async () => {
    const app = await boot(["claude-code"]);
    expect(marked(await app.readiness())).toEqual([]);
    await app.pick({ harness: "claude-code" });
    expect(marked(await app.readiness())).toEqual(["claude-code"]);
    expect(await app.file()).toMatchObject({ ok: true });
    expect((await app.board())[0]?.input?.harness).toBe("claude-code");
  });

  // The session id is the caller's input: another user naming this conversation reads its pick no more than an unknown id.
  it("marks another user's conversation pick for no one else: their read of its id marks what an unknown id marks", async () => {
    const app = await boot(["claude-code"]);
    await app.pick({ harness: "claude-code" });
    expect(marked(await app.readiness())).toEqual(["claude-code"]);
    expect(marked(await app.readiness(false, { userId: "bob" }))).toEqual([]);
    expect(marked(await app.readiness(false, { userId: "alice", sessionId: "no-such-session" }))).toEqual([]);
  });

  it("marks the app's setting, read for the conversation or with none", async () => {
    const app = await boot(["claude-code"], "codex");
    expect(marked(await app.readiness())).toEqual(["codex"]);
    expect(marked(await app.readiness(true))).toEqual(["codex"]);
  });
});
