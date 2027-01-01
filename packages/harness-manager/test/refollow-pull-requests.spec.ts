// FIX-3008.
/**
 * A follow-up task follows its session's pull requests again, for itself.
 *
 * A follow is bound to the task that made it, so it ends when that task is
 * cancelled, and the session's record hands a pull request to the follower
 * only the first time it is seen. A follow-up shares its root's session, so
 * without following again it ran, and waited on its review, deaf to the pull
 * request's merge. Driven through the claim gate (`./claim-host`), with `gh` a
 * stub on `PATH` that finds pull request 7 open on every run's branch.
 */
import { chmodSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { FollowingRun, PullRequestFollower, RecordedPullRequest } from "@flow-state-dev/core/harness";
import { CONVERSATIONS, claimHost, cleanUpHosts, messageOf } from "./claim-host";

const PATH = process.env.PATH;
let bin: string;

beforeAll(() => {
  bin = mkdtempSync(join(tmpdir(), "harness-manager-refollow-"));
  writeFileSync(
    join(bin, "gh"),
    `#!/usr/bin/env node
const path = process.argv[process.argv.length - 1];
if (path.includes("/pulls?")) {
  process.stdout.write(JSON.stringify([{ number: 7, html_url: "https://github.com/acme/app/pull/7", title: "Pull request 7", state: "open",
    draft: false, merged_at: null, created_at: new Date().toISOString(), head: { ref: "b" } }]));
  process.exit(0);
}
process.stdout.write("[]");
`,
  );
  chmodSync(join(bin, "gh"), 0o755);
  process.env.PATH = `${bin}${delimiter}${PATH ?? ""}`;
});

afterAll(() => {
  process.env.PATH = PATH;
  rmSync(bin, { recursive: true, force: true });
  cleanUpHosts();
});

const AT = { ledgerId: CONVERSATIONS, partition: "conv-a" } as const;

describe("a follow-up task in the session of a task that opened a pull request", () => {
  it("follows that pull request again, bound to itself, before its run starts", async () => {
    const followed: Array<{ pr: RecordedPullRequest; run: FollowingRun | undefined; session: string }> = [];
    const follower: PullRequestFollower = async (ctx, pr, run) => {
      await run?.patchMetadata?.({ saw: pr.number });
      followed.push({ pr, run, session: ctx.session.identity.id });
    };
    const lab = claimHost({ mode: "claim", script: [{ commits: 1 }, { commits: 1 }], manager: { onPullRequestRecorded: follower } });

    await lab.seed({ ...AT, id: "t-root", goal: "add the feature", input: {} });
    const root = await lab.runAttempt(CONVERSATIONS, "t-root", "conv-a");
    expect(root.result.error, messageOf(root.result.error)).toBeUndefined();
    // The root's own sighting of #7 follows it, for the root.
    expect(followed.map((f) => [f.pr.number, f.run?.taskId])).toEqual([[7, "t-root"]]);
    const session = followed[0]!.session;

    await lab.seed({ ...AT, id: "t-more", goal: "now also handle X", input: {}, followUpOf: "t-root" });
    const claimed = (await lab.act("claim", { ...AT, id: "t-more" })).output as { attempts: number; createdAt: number; goal: string };
    // In the root's session, as a follow-up runs.
    const more = await lab.act(
      "work",
      {
        boardId: CONVERSATIONS,
        assignee: "coder",
        taskId: "t-more",
        attempt: claimed.attempts,
        createdAt: claimed.createdAt,
        session: "conv-a",
        payload: { taskId: "t-more", goal: claimed.goal, attempts: claimed.attempts, input: {}, claim: { collectionId: CONVERSATIONS, session: "conv-a" } },
      },
      session,
      "task",
    );
    expect(more.error, messageOf(more.error)).toBeUndefined();

    // Followed again, for the follow-up, in the same session: its merge reaches the follow-up.
    expect(followed.map((f) => [f.pr.number, f.run?.taskId, f.session])).toEqual([
      [7, "t-root", session],
      [7, "t-more", session],
    ]);
    // Each run could write on its own task, and only there.
    expect((await lab.row(CONVERSATIONS, "t-more", "conv-a")).metadata).toMatchObject({ saw: 7 });
    expect(followed[1]!.pr).toMatchObject({ key: "github.com/acme/app/7", host: "github.com", owner: "acme", name: "app", url: "https://github.com/acme/app/pull/7" });
  }, 60_000);
});
