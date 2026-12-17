/**
 * The reactive Pull Request workstream, on the real engine. Nobody opens it up front: the coding
 * task's harness opens a PR on its own, and the PR-opened event opens a workstream for that PR.
 * It runs the reviewers, sends their threads (and later a red CI) back to the coding task, re-reviews
 * once the task has pushed, and is done at the merge. A second PR from the same task gets its own
 * workstream; a repeated event for the same PR does not.
 *
 * The test plays GitHub's webhooks and the coding task's harness.
 */
import type { FlowInstance } from "@flow-state-dev/core/types";
import { createFlowState, createInProcessFetch, inMemoryStores } from "@flow-state-dev/engine";
import { createMockModelResolver } from "@flow-state-dev/testing";
import { describe, expect, it } from "vitest";
import { defineWorkstream, FakeCodingTasks, FakeGitHub, FakeReviewers, pullRequestWorkstream, WorkstreamHost, workstreamKitFlow, type WorkstreamView } from "../src/index";

async function boot(reviewScript: number[]) {
  const github = new FakeGitHub();
  const coding = new FakeCodingTasks();
  const reviewers = new FakeReviewers(github, reviewScript);
  const pullRequest = pullRequestWorkstream({ github, reviewers, coding });
  const flow = workstreamKitFlow({ workstreams: [pullRequest] });
  const state = createFlowState({
    flows: [flow() as unknown as FlowInstance],
    stores: { default: { primary: inMemoryStores() } },
    modelResolver: createMockModelResolver({}),
    resolvePrincipal: (context: any) => {
      const user = context.request?.headers.get("x-user");
      return typeof user === "string" ? { userId: user, orgId: "acme" } : null;
    }
  } as never);
  const inProcess = createInProcessFetch(state);
  const call = async (method: "GET" | "POST", path: string[], body?: unknown, query = "") => {
    const response = await inProcess(`/api/flows/${path.join("/")}${query}`, {
      method,
      headers: { "content-type": "application/json", "x-user": "jake", "x-org": "acme" },
      ...(body === undefined ? {} : { body: JSON.stringify(body) })
    });
    const text = await response.text();
    return text ? JSON.parse(text) : undefined;
  };
  const act = async (sessionId: string, action: string, input: unknown): Promise<WorkstreamView> => {
    const answer = await call("POST", ["workstream-kit", sessionId, "actions", action], { userId: "jake", input });
    const requestId = answer?.request?.id;
    if (requestId === undefined) throw new Error(JSON.stringify(answer));
    for (let i = 0; i < 2000; i++) {
      const polled = await call("GET", ["workstream-kit", "requests", requestId, "status"]);
      if (["completed", "errored", "failed", "cancelled"].includes(polled?.status)) break;
      await new Promise((r) => setTimeout(r, 5));
    }
    const json = await call("GET", ["sessions", sessionId, "requests"], undefined, "?include_result_output=true");
    const found = (json?.requests ?? []).find((r: any) => r.id === requestId) ?? {};
    if (found.status !== "completed") throw new Error(`${action}: ${found.status} ${JSON.stringify(found.result?.error)}`);
    return found.result?.output;
  };
  const host = new WorkstreamHost([pullRequest], "reports", {
    newSession: async () => (await call("POST", ["workstream-kit", "sessions"], { userId: "jake" })).session.id,
    act
  });
  /** GitHub sends a webhook for a PR on `branch`. */
  const webhook = async (event: string, branch: string) => {
    const reached = await host.deliver(event, { number: github.findPr(branch)!.number, branch });
    expect(reached).toHaveLength(1);
    return reached[0]!.view;
  };
  return { github, coding, reviewers, host, webhook, act };
}

describe("the reactive Pull Request workstream, as config with blocks", () => {
  it("opens when the harness opens a PR, sends work back to the coding task, and is done at the merge", async () => {
    // Reviewers leave 2 threads, then are happy; after CI goes red and is fixed, still happy.
    const h = await boot([2, 0, 0]);
    const BRANCH = "feat/csv-export";
    h.coding.start("code-csv", BRANCH);

    // The harness opens the PR itself; we only hear about it.
    h.github.pushAndOpenPr(BRANCH);
    let view = await h.webhook("pull-request-opened", BRANCH);
    expect(view).toMatchObject({ workstream: "pull-request", phase: "address", stoppedBecause: "address: code-csv is on it" });
    expect(view.did).toEqual(["review#1: reviewers left 2 threads", "address#1: sent code-csv: address 2 review threads"]);
    expect(h.coding.inbox("code-csv")).toEqual([`#${h.github.findPr(BRANCH)!.number}: address 2 review threads`]);

    // GitHub delivers the same event again: same workstream, nothing new opened.
    await h.webhook("pull-request-opened", BRANCH);
    expect(h.host.open).toEqual([`pull-request:pr-${h.github.findPr(BRANCH)!.number}`]);

    // The coding task answers the threads and pushes: re-review, approved, on to CI.
    h.coding.respond("code-csv", BRANCH, h.github);
    view = await h.webhook("pushed", BRANCH);
    expect(view).toMatchObject({ phase: "ci", stoppedBecause: "ci: checks pending" });
    expect(h.reviewers.runs).toBe(2);

    // CI red: back to the coding task with that.
    h.github.setChecks(BRANCH, "red");
    view = await h.webhook("checks-completed", BRANCH);
    expect(view).toMatchObject({ phase: "address", stoppedBecause: "address: code-csv is on it" });
    expect(h.coding.inbox("code-csv").at(-1)).toMatch(/CI is red, fix it$/);

    h.coding.respond("code-csv", BRANCH, h.github);
    await h.webhook("pushed", BRANCH);
    h.github.setChecks(BRANCH, "green");
    view = await h.webhook("checks-completed", BRANCH);
    expect(view).toMatchObject({ phase: "merged", done: false, stoppedBecause: "merged: not merged" });

    h.github.merge(BRANCH);
    view = await h.webhook("merged", BRANCH);
    expect(view.done).toBe(true);
    expect(view.history).toEqual(["review", "address", "<-review", "ci", "<-address", "<-review", "<-ci", "merged", "DONE"]);
  });

  it("gives a second PR from the same coding task its own workstream", async () => {
    const h = await boot([0, 0]);
    h.coding.start("code-csv", "feat/csv-export");
    h.github.pushAndOpenPr("feat/csv-export");
    await h.webhook("pull-request-opened", "feat/csv-export");
    // The agent split its change and opened a second PR on another branch.
    h.coding.pushedBranch("code-csv", "feat/csv-export-docs");
    h.github.pushAndOpenPr("feat/csv-export-docs");
    const second = await h.webhook("pull-request-opened", "feat/csv-export-docs");
    expect(second).toMatchObject({ phase: "ci" });
    expect(h.host.open).toHaveLength(2);
  });

  it("asks the person once a loop hits its cap", async () => {
    const h = await boot([0, 0, 0, 0, 0]);
    const BRANCH = "feat/flaky";
    h.coding.start("code-flaky", BRANCH);
    h.github.pushAndOpenPr(BRANCH);
    await h.webhook("pull-request-opened", BRANCH);
    let view!: WorkstreamView;
    for (let i = 0; i < 4; i++) {
      h.github.setChecks(BRANCH, "red");
      view = await h.webhook("checks-completed", BRANCH);
      if (view.phase === "address") {
        h.coding.respond("code-flaky", BRANCH, h.github);
        view = await h.webhook("pushed", BRANCH);
      }
    }
    // Each red goes address → review → ci, so the review loop is the first to reach its cap.
    expect(view).toMatchObject({ phase: "address", question: "review has run 4 times (cap 3 loops): the coding task pushed a fix" });
    // The person calls it addressed: past the cap, re-reviewed, CI green, waiting on the merge.
    h.github.setChecks(BRANCH, "green");
    expect(await h.act(h.host.sessionFor(`pull-request:pr-${h.github.findPr(BRANCH)!.number}`)!, "answer", { verdict: "addressed" })).toMatchObject({ question: null, phase: "merged" });
  });

  it("refuses config whose order or loops it can't trust", () => {
    expect(() => defineWorkstream({ name: "x", phases: { "2": {}, one: {} } })).toThrow(/looks like a number/);
    expect(() => defineWorkstream({ name: "x", phases: { a: {}, b: { verdicts: { no: { to: "a" } } } } })).toThrow(/without maxRounds/);
    expect(defineWorkstream({ name: "x", phases: { implement: {}, review: {}, ci: {} } }).order).toEqual(["implement", "review", "ci"]);
  });
});
