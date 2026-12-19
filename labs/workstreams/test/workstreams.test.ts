/**
 * Option B with declared types, on the real engine and the real HTTP router.
 *
 * The scenario from the POC page: Jake opens a Project in the shared project "sidebar". It files an
 * Issue, the Issue files a Pull request, each a session of the one workstream flow. The PR goes
 * back twice (CI red while in CI; a review comment while in CI). An agent says done early. Alice,
 * a member of the same org who owns none of it, reads progress through the entries; she can't
 * read Jake's sessions, and she can't write his entries.
 *
 * The test plays two parts the lab doesn't build: the host that opens a child's session when a
 * parent files one and wakes the parent when a child moves (`settle`), and the outside world
 * (GitHub reviews, CI, the merge).
 */
import { defineFlow, handler } from "@flow-state-dev/core";
import type { FlowInstance, ResourceCollectionRef } from "@flow-state-dev/core/types";
import { createFlowState, createInProcessFetch, inMemoryStores } from "@flow-state-dev/engine";
import { createMockModelResolver } from "@flow-state-dev/testing";
import { describe, expect, it } from "vitest";
import { z } from "zod";
import { childTasks, entryKey, FakeGitHub, issue, project, pullRequest, workstreamEntries, workstreamFlow, type WorkstreamEntry } from "../src/index";

const BRANCH = "fix/sidebar-width";

async function boot() {
  const github = new FakeGitHub();
  const workstream = workstreamFlow({
    types: [project, issue, pullRequest],
    services: { github },
    perform: (action, services, input) => {
      const branch = (input as { branch: string }).branch;
      switch (action.kind) {
        case "push-and-open-pr":
          return `opened draft #${services.github.pushAndOpenPr(branch)}`;
        case "mark-ready":
          services.github.markReady(branch, action.reviewers as string[]);
          return "marked ready";
        case "resolve-thread":
          services.github.resolveThread(branch, action.thread as number);
          return `resolved thread ${action.thread}`;
        case "push-fix":
          services.github.pushFix(branch);
          return "pushed a fix";
        default:
          return "nothing";
      }
    }
  });

  // How anyone in the project reads its progress: the entries, by one prefix read.
  const progress = handler({
    name: "progress",
    inputSchema: z.object({ project: z.string() }),
    outputSchema: z.array(z.object({ key: z.string(), entry: z.unknown() })),
    resources: { entries: workstreamEntries },
    execute: async (input, ctx) => {
      const entries = (ctx.resources as unknown as { entries: ResourceCollectionRef<WorkstreamEntry> }).entries;
      const refs = await entries.list(`${input.project}/`);
      return refs.map((r) => ({ key: r.path, entry: r.state }));
    }
  });
  // What Alice tries: write Jake's entry.
  const forge = handler({
    name: "forge",
    inputSchema: z.object({ owner: z.string(), id: z.string() }),
    outputSchema: z.object({ wrote: z.boolean(), error: z.string().optional() }),
    resources: { entries: workstreamEntries },
    execute: async (input, ctx) => {
      const entries = (ctx.resources as unknown as { entries: ResourceCollectionRef<WorkstreamEntry> }).entries;
      try {
        await entries.upsert(entryKey("sidebar", input.owner, input.id), { done: true, phase: "merged" });
        return { wrote: true };
      } catch (e) {
        return { wrote: false, error: String((e as Error).message).slice(0, 160) };
      }
    }
  });
  const board = defineFlow({ kind: "project-board", resources: { entries: workstreamEntries }, actions: { progress: { block: progress }, forge: { block: forge } } } as never);

  const state = createFlowState({
    flows: [workstream() as unknown as FlowInstance, board() as unknown as FlowInstance],
    stores: { default: { primary: inMemoryStores() } },
    modelResolver: createMockModelResolver({}),
    resolvePrincipal: (context: any) => {
      const user = context.request?.headers.get("x-user");
      return typeof user === "string" ? { userId: user, orgId: "acme" } : null;
    }
  } as never);
  const inProcess = createInProcessFetch(state);
  const runtime = await state.getRuntime();

  const call = async (method: "GET" | "POST", user: string, path: string[], body?: unknown, query = "") => {
    const response = await inProcess(`/api/flows/${path.join("/")}${query}`, {
      method,
      headers: { "content-type": "application/json", "x-user": user, "x-org": "acme" },
      ...(body === undefined ? {} : { body: JSON.stringify(body) })
    });
    const text = await response.text();
    return { status: response.status, json: text ? JSON.parse(text) : undefined };
  };
  const session = async (user: string, flow: string) => {
    const created = await call("POST", user, [flow, "sessions"], { userId: user });
    if (created.status >= 400) throw new Error(JSON.stringify(created.json));
    return created.json.session.id as string;
  };
  const act = async (user: string, flow: string, sessionId: string, action: string, input: unknown) => {
    const answer = await call("POST", user, [flow, sessionId, "actions", action], { userId: user, input });
    const requestId = answer.json?.request?.id;
    if (requestId === undefined) return { status: answer.status, error: answer.json, output: undefined as any };
    for (let i = 0; i < 2000; i++) {
      const polled = await call("GET", user, [flow, "requests", requestId, "status"]);
      if (["completed", "errored", "failed", "cancelled"].includes(polled.json?.status)) break;
      await new Promise((r) => setTimeout(r, 5));
    }
    const { json } = await call("GET", user, ["sessions", sessionId, "requests"], undefined, "?include_result_output=true");
    const found = (json?.requests ?? []).find((r: any) => r.id === requestId) ?? {};
    if (found.status !== "completed") throw new Error(`${action}: ${found.status} ${JSON.stringify(found.result?.error)}`);
    return { status: 200, output: found.result?.output };
  };
  const ws = (user: string, id: string, action: string, input: unknown = {}) => act(user, "workstream", id, action, input).then((r) => r.output);

  /** Jake's workstreams, by type. */
  const sessions = new Map<string, string>();
  const parentOf = new Map<string, string>();

  /**
   * The host: let the agent work every board, open a session for each child a parent filed, and
   * wake parents, until nothing moves. A real deployment does this with a worker and a dispatch.
   */
  async function settle() {
    for (let round = 0; round < 20; round++) {
      let moved = false;
      for (const [type, id] of [...sessions]) {
        const out = await ws("jake", id, "runBoard");
        if (out.did?.length) moved = true;
        const stored = (await runtime.stores.session.get(id)) as { state: any };
        for (const child of childTasks(stored.state)) {
          const childId = await session("jake", "workstream");
          sessions.set(child.type, childId);
          parentOf.set(childId, id);
          await ws("jake", childId, "open", { type: child.type, title: child.title, project: "sidebar", input: child.input });
          await ws("jake", id, "linkChild", { taskId: child.taskId, entry: entryKey("sidebar", "jake", childId) });
          moved = true;
        }
        void type;
      }
      // Wake each parent so it re-reads its children's entries.
      for (const id of new Set(parentOf.values())) {
        const before = JSON.stringify((await runtime.stores.session.get(id))?.state?.history);
        await ws("jake", id, "step");
        if (JSON.stringify((await runtime.stores.session.get(id))?.state?.history) !== before) moved = true;
      }
      if (!moved) return;
    }
  }

  return { github, call, session, act, ws, settle, sessions, runtime };
}

describe("option B with declared types, on the real engine", () => {
  it("runs a Project → Issue → PR to a checked done, with back-moves, and lets Alice read it", async () => {
    const h = await boot();
    const projectId = await h.session("jake", "workstream");
    h.sessions.set("project", projectId);

    const opened = await h.ws("jake", projectId, "open", {
      type: "project",
      title: "Sidebar polish",
      project: "sidebar",
      input: { objective: "The new sidebar ships in 0.x", issues: [{ problem: "Sidebar overflows at narrow widths", branch: BRANCH }] }
    });
    expect(opened).toMatchObject({ phase: "objective-set", ownerQuestion: "objective-agreed" });

    await h.ws("jake", projectId, "answer", { question: "objective-agreed", yes: true });
    await h.settle();
    const prId = h.sessions.get("pull-request")!;
    const issueId = h.sessions.get("issue")!;
    expect(prId).toBeDefined();
    expect(issueId).toBeDefined();

    // Review: two threads land while the PR is in review.
    h.github.review(BRANCH, 2);
    expect(await h.ws("jake", prId, "step")).toMatchObject({ phase: "feedback" });
    await h.settle();
    expect(await h.ws("jake", prId, "step")).toMatchObject({ phase: "ci", stoppedBecause: "ci: checks pending" });

    // CI goes red: back to CI (a re-entry), which files a fix.
    h.github.setChecks(BRANCH, "red");
    expect(await h.ws("jake", prId, "event", { kind: "checks-failed" })).toMatchObject({ phase: "ci" });
    await h.settle();

    // Alice reads the project's progress mid-way; she sees the PR at CI. Jake's session is closed to her.
    const mid = await h.act("alice", "project-board", await h.session("alice", "project-board"), "progress", { project: "sidebar" });
    const prEntry = (mid.output as Array<{ key: string; entry: WorkstreamEntry }>).find((e) => e.entry.type === "pull-request")!;
    expect(prEntry.entry).toMatchObject({ phase: "ci", done: false });
    const peek = await h.call("GET", "alice", ["sessions", prId]);
    expect(peek.status).toBeGreaterThanOrEqual(400);

    // Alice can't write Jake's entry: the engine's owner rule refuses it.
    const forged = await h.act("alice", "project-board", await h.session("alice", "project-board"), "forge", { owner: "jake", id: prId });
    expect(forged.output.wrote).toBe(false);

    // A new comment while in CI: back to feedback.
    h.github.review(BRANCH, 1);
    expect(await h.ws("jake", prId, "event", { kind: "new-review-comment" })).toMatchObject({ phase: "feedback" });
    await h.settle();

    // CI green: the PR waits on the merge.
    h.github.setChecks(BRANCH, "green");
    expect(await h.ws("jake", prId, "step")).toMatchObject({ phase: "merged", done: false });

    // An agent says done early: refused, for the PR and for the Project.
    expect((await h.ws("jake", prId, "finish")).refused).toBe("refused: not merged");
    expect((await h.ws("jake", projectId, "finish")).refused).toMatch(/^refused: 0\/1 children done/);

    // A person merges. The PR, then the Issue, finish; the Project waits on Jake.
    h.github.merge(BRANCH);
    await h.ws("jake", prId, "step");
    await h.settle();
    expect(await h.ws("jake", issueId, "step")).toMatchObject({ done: true });
    const waiting = await h.ws("jake", projectId, "step");
    expect(waiting).toMatchObject({ phase: "objective-met", done: false, ownerQuestion: "objective-met" });

    // Alice reads that too.
    const late = await h.act("alice", "project-board", await h.session("alice", "project-board"), "progress", { project: "sidebar" });
    const projectEntry = (late.output as Array<{ entry: WorkstreamEntry }>).find((e) => e.entry.type === "project")!;
    expect(projectEntry.entry).toMatchObject({ phase: "objective-met", done: false, ownerQuestion: "objective-met" });

    await h.ws("jake", projectId, "answer", { question: "objective-met", yes: true });
    const pr = await h.ws("jake", prId, "step");
    const final = await h.ws("jake", projectId, "step");
    expect(final).toMatchObject({ done: true });
    expect(pr.history).toEqual(["pushed", "in-review", "feedback", "ci", "<-ci", "<-feedback", "ci", "merged", "DONE"]);
    console.log("PR history:", pr.history.join(" → "));
    console.log("Project history:", final.history.join(" → "));
  });
});
