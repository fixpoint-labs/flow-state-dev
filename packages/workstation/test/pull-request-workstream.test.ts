// FIX-3315.
/**
 * The lab installs the Pull Request workstream only when it is given a reviewer: with
 * `pullRequestReview`, its host serves the workstreams kit's flow, whose message entry hears what
 * a pull request's follow delivers; without one, no workstream flow, and a task's pull request is
 * followed as before.
 */
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { handler } from "@flow-state-dev/core";
import { actOutputSchema, milestoneInputSchema, WORKSTREAM_FLOW } from "@flow-state-dev/workstreams";
import { openWorkstation } from "../host.mts";

const cleanups: Array<() => Promise<void> | void> = [];
afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
});

async function openHost(withReviewer: boolean) {
  const data = mkdtempSync(join(tmpdir(), "workstation-pr-workstream-"));
  cleanups.push(() => rmSync(data, { recursive: true, force: true }));
  const repo = join(data, "repo");
  execFileSync("git", ["init", "-q", repo]);
  const review = handler({ name: "lab-reviewer", inputSchema: milestoneInputSchema, outputSchema: actOutputSchema, execute: async () => "reviewed" });
  const flowState = await openWorkstation({
    store: join(data, "workstation.sqlite"),
    model: "test/scripted",
    userId: "alice",
    workdir: repo,
    runsRoot: join(data, "runs"),
    scriptedHarnessStepMs: 50,
    ...(withReviewer ? { pullRequestReview: review } : {}),
  });
  cleanups.push(async () => (flowState as unknown as { dispose?: () => Promise<void> }).dispose?.());
  return flowState.getRuntime();
}

describe("the lab's Pull Request workstream", () => {
  it("is served with a reviewer, and hears delivered messages", async () => {
    const runtime = await openHost(true);
    const flow = runtime.registry.get(WORKSTREAM_FLOW) as { internal?: { actions?: Record<string, unknown> } } | undefined;
    expect(flow).toBeDefined();
    expect(Object.keys(flow?.internal?.actions ?? {})).toContain("onMessageReceived");
  });

  it("is not served without one", async () => {
    const runtime = await openHost(false);
    expect(runtime.registry.get(WORKSTREAM_FLOW)).toBeUndefined();
  });
});
