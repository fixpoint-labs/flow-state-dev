/**
 * What following a recorded pull request stores.
 *
 * Why it matters: the stored subscription is all that later wakes the task (its close), ends the
 * follow with the task, and polls the thread. Workforce's own tests can't use this package's
 * follower, so they run on a stand-in; a stand-in that stored something else would keep them green
 * while a real pull request's close went unheard.
 */
import { describe, expect, it } from "vitest";
import type { WorkerInstallation } from "@flow-state-dev/workforce";
import type { PullRequestFollower } from "@flow-state-dev/core/harness";
import { bootSubscriptionsHost, github } from "../../workforce/test/subscriptions-harness";
import { followPullRequest } from "../src";

/** The subscription one task's follow of acme/api#412 stores, less what differs by run. */
async function followed(follower?: (installation: WorkerInstallation) => PullRequestFollower) {
  const host = bootSubscriptionsHost({ poll: {}, ...(follower === undefined ? {} : { follower }) });
  try {
    const session = await host.follower("alice");
    const ran = await host.act("alice", session, "respond", { message: "opened it [follow-pr:412] [run-task:task-7]" }, "follower");
    expect((ran as { error?: unknown }).error).toBeUndefined();
    const stored = await host.subscriptionRows("alice");
    expect(stored).toHaveLength(1);
    expect(await host.pollSchedules("alice")).toHaveLength(1);
    return Object.fromEntries(Object.entries(stored[0]!).filter(([key]) => !["id", "at", "sessionId"].includes(key)));
  } finally {
    await host.dispose();
  }
}

describe("following a recorded pull request", () => {
  it("stores a subscription that hears the close, ends with its task, and is what workforce's stand-in stores", async () => {
    const real = await followed((installation) => followPullRequest({ providers: [github], installation }));
    expect(real).toMatchObject({
      kinds: ["review", "comment", "check"],
      hearsClose: true,
      closes: { event: "pull-request", key: "github.com/acme/api/412" },
      taskId: "task-7",
    });
    expect(await followed()).toEqual(real);
  });
});
