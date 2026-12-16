/**
 * The lifecycle version, on the real engine: the same Project → Issue → PR scenario as
 * `workstreams.test.ts`, written as lifecycles of phases, judges and verdicts. Plus what only this
 * version has: a review loop with a cap that hands the call to the person.
 *
 * The test plays the host (opening a child's session when a phase spawns one, waking parents) and
 * the outside world (reviews, CI, the merge).
 */
import { defineFlow, handler } from "@flow-state-dev/core";
import type { FlowInstance, ResourceCollectionRef } from "@flow-state-dev/core/types";
import { createFlowState, createInProcessFetch, inMemoryStores } from "@flow-state-dev/engine";
import { createMockModelResolver } from "@flow-state-dev/testing";
import { describe, expect, it } from "vitest";
import { z } from "zod";
import { entryKey, FakeGitHub, feature, issueLifecycle, lifecycleFlow, projectLifecycle, unopenedSpawns, workstreamEntries, type WorkstreamEntry } from "../src/index";

const BRANCH = "fix/sidebar-width";

async function boot() {
  const github = new FakeGitHub();
  const flow = lifecycleFlow({ lifecycles: [projectLifecycle, issueLifecycle, feature], services: { github } });
  const progress = handler({
    name: "progress",
    inputSchema: z.object({ project: z.string() }),
    outputSchema: z.array(z.object({ key: z.string(), entry: z.unknown() })),
    resources: { entries: workstreamEntries },
    execute: async (input, ctx) => {
      const entries = (ctx.resources as unknown as { entries: ResourceCollectionRef<WorkstreamEntry> }).entries;
      return (await entries.list(`${input.project}/`)).map((r) => ({ key: r.path, entry: r.state }));
    }
  });
  const board = defineFlow({ kind: "project-board", resources: { entries: workstreamEntries }, actions: { progress: { block: progress } } } as never);
  const state = createFlowState({
    flows: [flow() as unknown as FlowInstance, board() as unknown as FlowInstance],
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
  const session = async (user: string, kind: string) => (await call("POST", user, [kind, "sessions"], { userId: user })).json.session.id as string;
  const act = async (user: string, kind: string, sessionId: string, action: string, input: unknown = {}) => {
    const answer = await call("POST", user, [kind, sessionId, "actions", action], { userId: user, input });
    const requestId = answer.json?.request?.id;
    if (requestId === undefined) throw new Error(JSON.stringify(answer.json));
    for (let i = 0; i < 2000; i++) {
      const polled = await call("GET", user, [kind, "requests", requestId, "status"]);
      if (["completed", "errored", "failed", "cancelled"].includes(polled.json?.status)) break;
      await new Promise((r) => setTimeout(r, 5));
    }
    const { json } = await call("GET", user, ["sessions", sessionId, "requests"], undefined, "?include_result_output=true");
    const found = (json?.requests ?? []).find((r: any) => r.id === requestId) ?? {};
    if (found.status !== "completed") throw new Error(`${action}: ${found.status} ${JSON.stringify(found.result?.error)}`);
    return found.result?.output;
  };
  const lc = (id: string, action: string, input: unknown = {}) => act("jake", "lifecycle", id, action, input);

  const sessions = new Map<string, string>();
  const parents = new Set<string>();
  /** The host: open a session for each child a phase spawned, then wake parents, until nothing moves. */
  async function settle() {
    for (let round = 0; round < 20; round++) {
      let moved = false;
      for (const id of [...sessions.values()]) {
        const stored = (await runtime.stores.session.get(id)) as { state: any };
        for (const sp of unopenedSpawns(stored.state)) {
          const childId = await session("jake", "lifecycle");
          sessions.set(sp.lifecycle, childId);
          parents.add(id);
          await lc(childId, "open", { lifecycle: sp.lifecycle, title: sp.title, project: "sidebar", input: sp.input });
          await lc(id, "linkChild", { spawnId: sp.id, entry: entryKey("sidebar", "jake", childId) });
          moved = true;
        }
      }
      for (const id of parents) {
        const before = JSON.stringify((await runtime.stores.session.get(id))?.state?.history);
        await lc(id, "step");
        if (JSON.stringify((await runtime.stores.session.get(id))?.state?.history) !== before) moved = true;
      }
      if (!moved) return;
    }
  }
  return { github, session, act, lc, settle, sessions };
}

describe("the lifecycle version, on the real engine", () => {
  it("runs a Project → Issue → PR to done, with verdict loops, and lets Alice read it", async () => {
    const h = await boot();
    const projectId = await h.session("jake", "lifecycle");
    h.sessions.set("project", projectId);
    const opened = await h.lc(projectId, "open", {
      lifecycle: "project",
      title: "Sidebar polish",
      project: "sidebar",
      input: { objective: "The new sidebar ships in 0.x", issues: [{ problem: "Sidebar overflows at narrow widths", branch: BRANCH }] }
    });
    expect(opened).toMatchObject({ phase: "objective", question: "Is this the objective? The new sidebar ships in 0.x" });

    // The person's answer is the phase's verdict.
    expect(await h.lc(projectId, "answer", { verdict: "agreed" })).toMatchObject({ phase: "run" });
    await h.settle();
    const prId = h.sessions.get("feature")!;
    const issueId = h.sessions.get("issue")!;
    expect(await h.lc(prId, "step")).toMatchObject({ phase: "review", stoppedBecause: "review: waiting for a review" });

    // Two review threads: the review's verdict is "changes", so it loops back to implement.
    h.github.review(BRANCH, 2);
    const reviewed = await h.lc(prId, "step");
    expect(reviewed).toMatchObject({ phase: "ci", stoppedBecause: "ci: checks pending" });
    expect(reviewed.did[0]).toBe("implement#2: 2 open threads, so answered 2 threads, pushed a fix");

    // CI red: the ci verdict loops back to implement too.
    h.github.setChecks(BRANCH, "red");
    expect(await h.lc(prId, "step")).toMatchObject({ phase: "ci" });

    // Alice reads the project's progress: the PR is at ci, round 3 of implement behind it.
    const mid = await h.act("alice", "project-board", await h.session("alice", "project-board"), "progress", { project: "sidebar" });
    expect((mid as Array<{ entry: WorkstreamEntry }>).find((e) => e.entry.type === "feature")!.entry).toMatchObject({ phase: "ci", done: false });

    // A new comment while in CI: the event goes back to review, whose verdict goes to implement.
    h.github.review(BRANCH, 1);
    expect(await h.lc(prId, "event", { kind: "new-review-comment" })).toMatchObject({ phase: "ci" });

    // Green: waits on the merge. An agent says done: refused.
    h.github.setChecks(BRANCH, "green");
    expect(await h.lc(prId, "step")).toMatchObject({ phase: "merged", done: false });
    expect((await h.lc(prId, "finish")).refused).toBe("refused: merged: not merged");

    h.github.merge(BRANCH);
    const pr = await h.lc(prId, "step");
    expect(pr.history).toEqual(["implement", "review", "<-implement", "review", "ci", "<-implement", "review", "ci", "<-review", "<-implement", "review", "ci", "merged", "DONE"]);
    await h.settle();
    expect(await h.lc(issueId, "step")).toMatchObject({ done: true });
    const asking = await h.lc(projectId, "step");
    expect(asking).toMatchObject({ phase: "objective-met", done: false, question: "Every issue is done. Is the objective met?" });
    const final = await h.lc(projectId, "answer", { verdict: "met" });
    expect(final).toMatchObject({ done: true });
    console.log("feature:", pr.history.join(" → "));
    console.log("project:", final.history.join(" → "));
  });

  it("stops looping at the cap and lets the person make the call", async () => {
    const h = await boot();
    const id = await h.session("jake", "lifecycle");
    const branch = "feat/csv-export";
    await h.lc(id, "open", { lifecycle: "feature", title: "CSV export", project: "reports", input: { branch } });
    h.github.review(branch, 0);
    expect(await h.lc(id, "step")).toMatchObject({ phase: "ci", stoppedBecause: "ci: checks pending" });
    // CI keeps failing. Each red sends the PR back to implement, which pushes a fix.
    let view: any;
    for (let i = 0; i < 4; i++) {
      h.github.setChecks(branch, "red");
      view = await h.lc(id, "step");
    }
    // implement has run 4 times (1 + 3 loops): the 4th red asks instead of looping.
    expect(view).toMatchObject({ phase: "ci", question: "implement has run 4 times (cap 3 loops): checks red" });
    // The person calls it green (a known flake): that is ci's verdict, and the lifecycle goes on.
    expect(await h.lc(id, "answer", { verdict: "green" })).toMatchObject({ phase: "merged", question: null });
  });
});
