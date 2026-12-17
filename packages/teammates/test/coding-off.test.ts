// FIX-3258
/**
 * Coding off withholds: the team starts and talks, with no Coder on the roster, no coding agent's
 * package loaded and nothing that offers coding. With a repository the read tools still read it;
 * with none they answer that this install has no working folder.
 *
 * Graded on the lab's own host, in process, as a client reads it.
 */
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createClient } from "@flow-state-dev/client";
import { createInProcessFetch } from "@flow-state-dev/engine";
import { createWorkforceClient } from "@flow-state-dev/workforce/browser";
import { appContextView } from "../flows/lab-context-ref.mts";
import { openTeammates } from "../host.mts";
import type { CodingState } from "../server/coding-state.ts";

// Each coding agent's package, counted as it is loaded: coding off loads none.
const loaded = vi.hoisted(() => ({ "claude-code": 0, codex: 0, cursor: 0 }));
vi.mock("@flow-state-dev/claude-code", async (original) => ((loaded["claude-code"] += 1), original()));
vi.mock("@flow-state-dev/codex", async (original) => ((loaded.codex += 1), original()));
vi.mock("@flow-state-dev/cursor", async (original) => ((loaded.cursor += 1), original()));

const cleanups: Array<() => Promise<void> | void> = [];
afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
});

const until = async (done: () => boolean) => {
  for (let i = 0; i < 300 && !done(); i += 1) await new Promise((resolve) => setTimeout(resolve, 25));
};

/** A scratch folder, and in it `work`: a repository with one commit when `repository`, else a plain folder. */
function scratch(repository: boolean) {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "teammates-coding-off-")));
  cleanups.push(() => rmSync(root, { recursive: true, force: true }));
  const work = join(root, "work");
  mkdirSync(work);
  writeFileSync(join(work, "README.md"), "committed words\n");
  if (repository) {
    const git = { ...process.env, GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@t", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@t" };
    execFileSync("git", ["init", "-q", "-b", "main", work]);
    execFileSync("git", ["-C", work, "add", "-A"], { env: git });
    execFileSync("git", ["-C", work, "commit", "-q", "-m", "init"], { env: git });
  }
  return { root, work };
}

const NO_REPOSITORY = (work: string): CodingState => ({ on: false, repository: null, reason: `no git repository holds ${work}`, remedy: `Make one (git init ${work}) and restart.` });
const SET_OFF = (work: string): CodingState => ({ on: false, repository: work, reason: "the coding setting is off", remedy: "Set teammates.coding to true in Settings, and restart." });

type Message = { role?: string; content?: unknown };

/**
 * The lab's host in `s.work` under `coding`, its model scripted: a worker named in `calls` calls that
 * tool on its first step and answers once it reads the result. Each turn's system text and tool results are kept.
 */
async function openHost(s: { root: string; work: string }, coding: CodingState, calls: Record<string, { toolName: string; args: Record<string, unknown> }> = {}, extra: Partial<Parameters<typeof openTeammates>[0]> = {}) {
  const systems: string[] = [];
  const results: string[] = [];
  let turn = "?";
  let ids = 0;
  const answer = (block: string | undefined, o: { messages?: Message[] }) => {
    if (block !== "agent-answer") return { text: "ok", finishReason: "stop" as const };
    const messages = o.messages ?? [];
    systems.push(messages.filter((m) => m.role === "system").map((m) => JSON.stringify(m.content)).join("\n"));
    const tool = messages.filter((m) => m.role === "tool");
    results.push(...tool.map((m) => JSON.stringify(m.content)));
    const call = calls[turn];
    if (call === undefined || tool.length > 0) return { text: "ok", finishReason: "stop" as const };
    return { toolCalls: [{ toolCallId: `call_${++ids}`, ...call }], finishReason: "tool-calls" as const };
  };
  const generate = (modelId: string, block?: string) => ({
    modelId,
    generateStep: async (o: never) => answer(block, o),
    async *streamStep(o: never) {
      const result = answer(block, o);
      if ("text" in result) yield { type: "text_delta", textDelta: result.text };
      for (const call of ("toolCalls" in result ? result.toolCalls : undefined) ?? []) {
        yield { type: "tool_call_delta", toolCallDelta: { toolCallId: call.toolCallId, toolName: call.toolName, argsDelta: JSON.stringify(call.args) } };
      }
      yield { type: "finish", finishReason: result.finishReason, fullResult: result };
    },
  });
  const flowState = await openTeammates({
    store: join(s.root, "teammates.sqlite"),
    model: "test/scripted",
    userId: "alice",
    workdir: s.work,
    coding,
    runsRoot: join(s.root, "runs"),
    modelResolver: Object.assign(generate, { resolveId: (id: string) => id }) as never,
    ...extra,
  });
  cleanups.push(async () => (flowState as unknown as { dispose?: () => Promise<void> }).dispose?.());
  const loopback = createInProcessFetch(flowState as never) as unknown as typeof fetch;
  const client = createClient({ userId: "alice", baseUrl: "", fetcher: (input, init) => loopback(input, init) });
  const workforce = createWorkforceClient(client);
  /** Say `message` to `worker` and wait until its turn has answered. */
  const say = async (worker: string, message: string) => {
    turn = worker;
    const before = systems.length;
    const session = await workforce.ensureWorkerSession({ worker });
    await loopback(`/api/flows/${session.flowKind}/actions/respond`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ userId: "alice", sessionId: session.id, input: { message } }),
    });
    await until(() => systems.length > before && (calls[worker] === undefined || results.length > 0));
  };
  return { flowState, client, workforce, say, systems, results };
}

describe("Teammates with coding off", () => {
  it("has no Coder on the roster and loads no coding agent's package", async () => {
    const s = scratch(false);
    const host = await openHost(s, NO_REPOSITORY(s.work));
    const roster = (await host.workforce.roster()).map((entry) => entry.id);
    expect(roster).toContain("teammates.chief-of-staff");
    expect(roster).not.toContain("teammates.coder");
    expect(loaded).toEqual({ "claude-code": 0, codex: 0, cursor: 0 });
  });

  const READ_README = { "teammates.researcher": { toolName: "readProjectSource", args: { path: "README.md", startLine: null, endLine: null } } };

  it("with no repository, keeps the read tools, which answer that this install has no working folder", async () => {
    const s = scratch(false);
    const host = await openHost(s, NO_REPOSITORY(s.work), READ_README);
    await host.say("teammates.researcher", "What does the README say?");
    const said = host.results.join("\n");
    expect(said).toContain("refused");
    expect(said).toContain(`This install has no working folder: no git repository holds ${s.work}.`);
    expect(said).not.toContain("committed words");
  });

  it("in a repository with coding set off, reads a committed file", async () => {
    const s = scratch(true);
    const host = await openHost(s, SET_OFF(s.work), READ_README);
    await host.say("teammates.researcher", "What does the README say?");
    expect(host.results.join("\n")).toContain("committed words");
    expect(loaded).toEqual({ "claude-code": 0, codex: 0, cursor: 0 });
  });

  // Its WORKER.md says nothing of coding being off: the line comes from the app, with the reason and the remedy.
  it("tells the team lead, in its context, that coding is off, why, and how to turn it on", async () => {
    const s = scratch(true);
    const host = await openHost(s, SET_OFF(s.work));
    await host.say("teammates.chief-of-staff", "Fix the typo in the README.");
    expect(host.systems.at(-1)).toContain("Coding is off: the coding setting is off. Set teammates.coding to true in Settings, and restart.");
  });

  // Workforce has no skip-and-report path: a folder's coding worker stops the start, saying which file and which setting.
  it("refuses at start a folder worker on the coding flow, naming its file and the coding setting", async () => {
    const s = scratch(true);
    const scope = join(s.work, ".flow-state");
    const file = join(scope, "workforce", "teams", "teammates", "workers", "fixer", "WORKER.md");
    mkdirSync(join(file, ".."), { recursive: true });
    writeFileSync(file, "---\ndescription: Fixes things.\nflow: coder\n---\n\nYou fix.\n");
    const folders = { scopes: [{ path: scope, scope: "folder" as const }], trusted: (path: string) => path === scope };
    const refused = await openHost(s, SET_OFF(s.work), {}, { folders }).then(
      () => "started",
      (error: Error) => error.message,
    );
    expect(refused).toContain("workforce/teams/teammates/workers/fixer/WORKER.md");
    expect(refused).toContain("flow: coder");
    expect(refused).toContain("teammates.coding");
  });

  // Coding off leaves Coder off the roster, not its name free: a folder worker taking it would stop the start once coding is on again.
  it("keeps the built-in Coder's name reserved with coding off", async () => {
    const s = scratch(true);
    const scope = join(s.work, ".flow-state");
    const file = join(scope, "workforce", "teams", "teammates", "workers", "coder", "WORKER.md");
    mkdirSync(join(file, ".."), { recursive: true });
    writeFileSync(file, "---\ndescription: Not a coder.\n---\n\nYou help.\n");
    const folders = { scopes: [{ path: scope, scope: "folder" as const }], trusted: (path: string) => path === scope };
    const refused = await openHost(s, SET_OFF(s.work), {}, { folders }).then(
      () => "started",
      (error: Error) => error.message,
    );
    expect(refused).toContain('"teammates.coder" is a built-in worker\'s name');
  });

  it("says in the app context that there is no working folder and that coding is off, with why and what to do", async () => {
    const s = scratch(false);
    const host = await openHost(s, NO_REPOSITORY(s.work));
    const context = (await host.client.view(appContextView, {})).value;
    expect(context).toMatchObject({
      folder: null,
      folderProblem: null,
      coding: { on: false, reason: `no git repository holds ${s.work}`, remedy: `Make one (git init ${s.work}) and restart.` },
    });
  });
});
