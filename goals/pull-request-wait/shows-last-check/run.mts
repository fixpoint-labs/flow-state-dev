/** What this run proves is `goal.md` beside this file. */
import { at, moveTo } from "../../webhook-routing/polls-each-event-once-without-a-webhook/clock.mts";
import { Window } from "happy-dom";
import * as React from "react";
import { createElement } from "react";
import { createRoot } from "react-dom/client";
import { createClient, type Client } from "@flow-state-dev/client";
import { watchView } from "@flow-state-dev/client/internal";
import { followPullRequest } from "@flow-state-dev/github";
import { serve } from "@flow-state-dev/node";
import type { WorkerInstallation } from "@flow-state-dev/workforce";
import { sleep } from "../../lib/time.mts";
import { goal } from "../../lib/goal.mts";
import { ORG } from "../../../packages/workforce/test/conversation-board-harness.ts";
import { bootSubscriptionsHost, github, pollTimeline, type SubscriptionsHost } from "../../../packages/workforce/test/subscriptions-harness.ts";
import { routinesView } from "../../../packages/workforce/src/routines/routines-view-ref.ts";
import { followsOfTask, pullRequestCheck } from "../../../packages/workforce/src/routines/pull-request-check.ts";
import { SUBSCRIPTION_POLLS_PATTERN } from "../../../packages/workforce/src/subscriptions/keys.ts";
import type { ViewedRoutine } from "../../../packages/workforce/src/routines/listed-routine.ts";
import { PullRequestCheckLine } from "../../../packages/workforce/src/react/components/PullRequestCheckLine.ts";

const MINUTE = 60_000;
const T0 = Date.parse("2026-11-30T10:00:00Z");
const TASK = "task-412";
/** The package's own follower, in place of the harness's stand-in for it. */
const follower = (installation: WorkerInstallation) => followPullRequest({ providers: [github], installation });
const UNFOLLOWED = "task-none";

// A DOM for react-dom only: fetch and WebSocket stay Node's own.
const happy = new Window();
Object.assign(globalThis, { window: happy, document: happy.document, IS_REACT_ACT_ENVIRONMENT: false, React });

/** `userId`'s client against a served host, over Node's fetch and WebSocket, counting its view calls. */
function servedClient(base: string, userId: string): { client: Client; viewCalls: string[] } {
  const viewCalls: string[] = [];
  const client = createClient({
    userId,
    baseUrl: base,
    fetcher: (input, init) => {
      const url = String(input instanceof Request ? input.url : input);
      if (url.includes("/views/")) viewCalls.push(url);
      return fetch(input, { ...init, headers: { ...(init?.headers as Record<string, string>), "x-user": userId, "x-org": ORG } });
    },
  });
  return { client, viewCalls };
}

/** `taskId`'s follows in the routines view of `host`, read once through an in-process client as alice. */
async function viewedFollows(host: SubscriptionsHost, taskId: string): Promise<ViewedRoutine[]> {
  const client = createClient({
    userId: "alice",
    fetcher: async (input: RequestInfo | URL, init?: RequestInit) => {
      const request = new Request(new URL(String(input instanceof Request ? input.url : input), "http://localhost"), init);
      request.headers.set("x-user", "alice");
      request.headers.set("x-org", ORG);
      const path = new URL(request.url).pathname.replace(/^\/api\/flows\//, "").split("/").map(decodeURIComponent);
      const router = await host.router();
      return request.method === "GET" ? router.GET(request, { params: { path } }) : router.POST(request, { params: { path } });
    },
  });
  return followsOfTask((await client.view(routinesView, {})).value.routines as ViewedRoutine[], taskId);
}

/** A coding run working `taskId`, its message `message`: `[follow-pr:412]` follows PR #412 as harness-manager's follower does. */
async function runFor(host: SubscriptionsHost, taskId: string, message: string) {
  const session = await host.follower("alice");
  await host.act("alice", session, "respond", { message: `${message} [run-task:${taskId}]` }, "follower");
  return session;
}

await goal("pull-request-wait › it shows when the pull request was last checked", { model: "n/a", issue: "FIX-2901" })
  .control("stamp-on-change", {
    // The poll stamps only when an answer has events: an unchanged answer keeps the last time.
    patches: [
      {
        module: "packages/workforce/src/service-flows/service-flow.ts",
        from: String.raw`await pollRef\.setState\(\{ \.\.\.poll, input: rest \}\);`,
        to: "await pollRef.setState({ ...poll, input: { ...rest, checkedAt: input.checkedAt } as PollScheduleInput });",
      },
    ],
    mustFail: ["a:checked-time"],
    // The line's first read is then ten minutes old, so already late.
    alsoRed: ["e:first-read"],
  })
  .control("static-age", {
    // The line works its age out once, when it mounts: it never ticks.
    patches: [
      {
        module: "packages/workforce/src/react/components/PullRequestCheckLine.ts",
        from: String.raw`setInterval\(\(\) => setNow\(clock\(\)\), PULL_REQUEST_CHECK_TICK_MS\)`,
        to: "setInterval(() => undefined, PULL_REQUEST_CHECK_TICK_MS)",
      },
    ],
    mustFail: ["e:late"],
    alsoRed: [],
  })
  .setup(async ({ defer, until, check }) => {
    pollTimeline.events = [];
    pollTimeline.calls = [];
    pollTimeline.failWith = undefined;
    moveTo(T0);
    const host = bootSubscriptionsHost({ poll: {}, follower });
    defer(() => host.dispose());
    const handle = await serve((await host.router()) as never, { port: 0, host: "127.0.0.1", handleSignals: false, shutdownGraceMs: 200 });
    defer(() => handle.close());

    const watcher = servedClient(`http://127.0.0.1:${handle.port}`, "alice");
    const seen: ViewedRoutine[][] = [];
    defer(watchView<{ routines: ViewedRoutine[] }>(watcher.client, routinesView, {}, { onValue: (value) => seen.push(value.routines) }, { pollIntervalMs: null }));
    const latest = () => seen.at(-1) ?? [];
    /** Whether the watched answer satisfies `match` within 5 s. */
    const watched = async (match: (routines: ViewedRoutine[]) => boolean) => match(await until(latest, match, { ms: 5_000, every: 25 }));

    // The clock and what leg (a) saw, which the later legs build on.
    const run = { minute: 0, follow: undefined as ViewedRoutine | undefined, checkedAt: undefined as number | undefined };
    /** Move the clock a minute and run the app's own schedule tick. */
    const beat = async () => {
      run.minute += 1;
      moveTo(T0 + run.minute * MINUTE);
      await host.tick();
    };

    const session = await runFor(host, TASK, "opened it [follow-pr:412]");
    check("listed", await watched((r) => followsOfTask(r, TASK).length === 1), "the watched routines never listed the task's follow");
    return { host, session, watcher, seen, latest, watched, run, beat };
  })
  .leg("a", "two fires five minutes apart; the second, unchanged, answer is the time the watch shows", async ({ host, watcher, latest, watched, run, beat, over, check, equal, evidence }) => {
    const fireTimes: number[] = [];
    while (fireTimes.length < 2 && run.minute < 15) {
      const before = host.fires.length;
      await beat();
      if (host.fires.length > before) fireTimes.push(host.fires.at(-1)!.at);
    }
    over("poll fires", fireTimes);
    const answers = pollTimeline.calls.length;
    const second = fireTimes[1] ?? Infinity;
    const shown = await watched((r) => {
      const stamp = followsOfTask(r, TASK)[0]?.follow?.poll?.checkedAt;
      return stamp != null && Date.parse(stamp) >= second;
    });
    run.follow = followsOfTask(latest(), TASK)[0];
    const poll = run.follow?.follow?.poll;
    run.checkedAt = poll?.checkedAt == null ? undefined : Date.parse(poll.checkedAt);
    over("the watched follow", run.follow === undefined ? [] : [run.follow]);

    check("fires", fireTimes.length === 2 && fireTimes[1]! - fireTimes[0]! === 5 * MINUTE, `expected two fires five minutes apart, got ${JSON.stringify(fireTimes.map((t) => new Date(t).toISOString()))}`);
    equal("answers", answers, 2, "answers from GitHub");
    const inMinute = shown && run.checkedAt !== undefined && run.checkedAt >= second && run.checkedAt < second + MINUTE;
    if (check("checked-time", inMinute, `the watched follow's checked time is ${poll?.checkedAt ?? "none"}, not the second fire's (${new Date(fireTimes[1] ?? 0).toISOString()})`)) {
      equal("interval", poll?.everyMinutes, 5, "the watched follow's interval");
    }
    evidence(
      `fires ${fireTimes.map((t) => new Date(t).toISOString().slice(11, 16)).join(", ")}, the second unchanged; the watch heard checked ${poll?.checkedAt?.slice(11, 19)} · every ${poll?.everyMinutes} ` +
        `through the watch alone (${watcher.viewCalls.length} view call(s) in all, each the watch's own; its poll off, nothing called it)`,
    );
  })
  .leg("d", "a fetch that throws leaves the time at the last good answer", async ({ host, run, beat, over, equal, evidence }) => {
    // Leg a records the watched follow; run alone (GOAL_LEGS), this leg has nothing to compare against.
    if (over("leg a's watched follow", run.follow === undefined ? [] : [run.follow]).length === 0) return;
    pollTimeline.failWith = "Bad credentials";
    const warn = console.warn;
    console.warn = () => undefined;
    const fired = host.fires.length;
    for (let i = 0; i < 5; i += 1) await beat();
    console.warn = warn;
    pollTimeline.failWith = undefined;
    const failedFires = host.fires.length - fired;
    over("failing fires", failedFires > 0 ? [failedFires] : []);
    const fresh = (await viewedFollows(host, TASK))[0]?.follow?.poll?.checkedAt;
    equal("checked-time", fresh, run.follow?.follow?.poll?.checkedAt, "after a failed fetch, the checked time (the last good answer's)");
    evidence(`a failed fetch left checked at ${fresh?.slice(11, 19)}`);
  })
  .leg("e", "the shared line, from the watched answer, on the run's clock, ages with no new answer", async ({ latest, seen, run, over, check, equal, evidence }) => {
    // Leg a records the watched follow; run alone (GOAL_LEGS), this leg has nothing to compare against.
    if (over("leg a's checked time", run.checkedAt === undefined ? [] : [run.checkedAt]).length === 0) return;
    const container = happy.document.createElement("div");
    const root = createRoot(container as unknown as Element);
    root.render(createElement(PullRequestCheckLine, { follows: followsOfTask(latest(), TASK), clock: at }));
    await sleep(100);
    const lineText = () => container.querySelector("[data-pull-request-check]")?.textContent ?? "";
    const first = lineText();
    const valuesBefore = seen.length;
    // Eleven minutes after the last good answer, and one tick of the line's own timer later.
    moveTo(run.checkedAt! + 11 * MINUTE); // guarded at the top of the leg
    await sleep(16_000);
    const later = lineText();
    root.unmount();
    over("the line's text", [first, later].filter((t) => t !== ""));
    check("no-new-answer", seen.length === valuesBefore, "the watched answer changed while the line aged, so the age isn't the line's own");
    check("first-read", /^Checked \d+ min ago · every 5 min$/.test(first), `the line first read "${first}"`);
    equal("late", later, "Checked 11 min ago · every 5 min · late", "eleven minutes after the last answer, the line");
    evidence(`"${first}" → "${later}" with no new answer`);
  })
  .leg("b", "a task nothing follows reads unfollowed before and after a message wakes it; a paused follow reads paused", async ({ host, session, latest, watched, run, over, check, evidence }) => {
    // Leg a records the watched follow; run alone (GOAL_LEGS), this leg has nothing to compare against.
    if (over("leg a's watched follow", run.follow === undefined ? [] : [run.follow]).length === 0) return;
    const before = followsOfTask(latest(), UNFOLLOWED).length;
    await runFor(host, UNFOLLOWED, "merged? check it");
    await sleep(500);
    const after = followsOfTask(latest(), UNFOLLOWED).length;
    const line = pullRequestCheck(followsOfTask(latest(), UNFOLLOWED), at());
    over("routines watched", latest());
    check("unfollowed", before === 0 && after === 0 && line.status === "unfollowed", `a task nothing follows read ${before}/${after} follows, "${line.text}"`);

    await host.act("alice", session, "pauseRoutine", { id: run.follow?.id ?? "", paused: true }, "follower");
    const paused = await watched((r) => followsOfTask(r, TASK)[0]?.paused === true);
    const pausedLine = pullRequestCheck(followsOfTask(latest(), TASK), at());
    check("paused", paused && pausedLine.status === "paused", `a paused follow reads "${pausedLine.text}"`);
    await host.act("alice", session, "pauseRoutine", { id: run.follow?.id ?? "", paused: false }, "follower");
    evidence(`unfollowed "${line.text}" before and after a message; paused "${pausedLine.text}"`);
  })
  .leg("c", "a follow whose poll record is gone reads not being checked; on a host that never polls, not on a schedule", async ({ host, over, equal, evidence, defer }) => {
    const runtime = await host.state.getRuntime();
    const cell = `alice:~org:${ORG}`;
    const polls = Object.keys(await runtime.stores.resourceState.getByPrefix("user", cell, SUBSCRIPTION_POLLS_PATTERN.replace("*", "")));
    over("poll records", polls);
    for (const key of polls) await runtime.stores.resourceState.delete("user", cell, key, "any");
    const gone = pullRequestCheck(await viewedFollows(host, TASK), at());
    equal("stopped", gone.status, "stopped", `with its poll record gone, the follow ("${gone.text}")`);

    const plain = bootSubscriptionsHost({ follower });
    defer(() => plain.dispose());
    await runFor(plain, TASK, "opened it [follow-pr:412]");
    const follows = over("follows on a host that never polls", await viewedFollows(plain, TASK));
    const line = pullRequestCheck(follows, at());
    equal("unscheduled", line.status, "unscheduled", `an app that never polls ("${line.text}")`);
    evidence(`poll record gone → "${gone.text}"; never polls → "${line.text}"`);
  })
  .run();
