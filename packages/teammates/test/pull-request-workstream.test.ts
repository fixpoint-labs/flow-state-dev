// FIX-3315; FIX-3353.
/**
 * Teammates installs the Pull Request workstream only when a plugin's kit fills its
 * `pullRequestReviewer` slot: its host then serves the workstreams kit's flow, whose message entry
 * hears what a pull request's follow delivers. With the slot empty there is no workstream flow, and a
 * task's pull request is followed as before. Each head gets one review, so two reviewers are refused
 * when it starts, by name, rather than one silently winning.
 */
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { defineKit, handler } from "@flow-state-dev/core";
import { pullRequestDiffSchema, pullRequestReviewSchema } from "@flow-state-dev/workforce";
import { WORKSTREAM_FLOW } from "@flow-state-dev/workstreams";
import { openTeammates } from "../host.mts";

const cleanups: Array<() => Promise<void> | void> = [];
afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
});

/** A plugin's kit as Teammates is handed one, naming the slot inline as a packed plugin does. */
const reviewerPlugin = (name: string, fill: unknown = handler({ name: `${name}-judge`, inputSchema: pullRequestDiffSchema, outputSchema: pullRequestReviewSchema, execute: () => ({ summary: "", findings: [] }) })) =>
  defineKit({
    name,
    requires: [{ kitName: "teammates", slots: { pullRequestReviewer: "teammates.pullRequestReviewer" } } as const],
    contributes: () => ({ "teammates.pullRequestReviewer": [fill] }),
    install: () => ({ flows: [] }),
  })();

async function openHost(...kits: ReturnType<typeof reviewerPlugin>[]) {
  const data = mkdtempSync(join(tmpdir(), "teammates-pr-workstream-"));
  cleanups.push(() => rmSync(data, { recursive: true, force: true }));
  const repo = join(data, "repo");
  execFileSync("git", ["init", "-q", repo]);
  const flowState = await openTeammates({
    store: join(data, "teammates.sqlite"),
    model: "test/scripted",
    userId: "alice",
    workdir: repo,
    runsRoot: join(data, "runs"),
    scriptedHarnessStepMs: 50,
    kits,
  });
  cleanups.push(async () => (flowState as unknown as { dispose?: () => Promise<void> }).dispose?.());
  return flowState.getRuntime();
}

describe("Teammates' Pull Request workstream", () => {
  it("is served once a plugin fills the reviewer slot, and hears delivered messages", async () => {
    const runtime = await openHost(reviewerPlugin("careful"));
    const flow = runtime.registry.get(WORKSTREAM_FLOW) as { internal?: { actions?: Record<string, unknown> } } | undefined;
    expect(flow).toBeDefined();
    expect(Object.keys(flow?.internal?.actions ?? {})).toContain("onMessageReceived");
  });

  it("is not served with the slot empty", async () => {
    const runtime = await openHost();
    expect(runtime.registry.get(WORKSTREAM_FLOW)).toBeUndefined();
  });

  it("refuses two reviewers at start, naming both", async () => {
    await expect(openHost(reviewerPlugin("careful"), reviewerPlugin("hasty"))).rejects.toThrow(/careful.*hasty/);
  });

  it("refuses a fill that is no block", async () => {
    await expect(openHost(reviewerPlugin("careful", "review it"))).rejects.toThrow(/a reviewer is a block/);
  });
});
