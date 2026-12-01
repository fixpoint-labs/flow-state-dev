/** What this run proves is `goal.md` beside this file. */
import { at, moveTo } from "../../webhook-routing/polls-each-event-once-without-a-webhook/clock.mts";
import { Window } from "happy-dom";
import * as React from "react";
import { createElement } from "react";
import { createRoot } from "react-dom/client";
import { createClient, type Client } from "@flow-state-dev/client";
import { watchView } from "@flow-state-dev/client/internal";
import { serve, type ServeHandle } from "@flow-state-dev/node";
import { goalTmpDir, runGoal, runPatchedGoal, type ModulePatch } from "../../lib/index.mts";
import { sleep } from "../../lib/time.mts";
import { ORG } from "../../../packages/workforce/test/conversation-board-harness.ts";
import { bootSubscriptionsHost, pollTimeline, type SubscriptionsHost } from "../../../packages/workforce/test/subscriptions-harness.ts";
import { routinesView } from "../../../packages/workforce/src/routines/routines-view-ref.ts";
import { followsOfTask, pullRequestCheck } from "../../../packages/workforce/src/routines/pull-request-check.ts";
import { SUBSCRIPTION_POLLS_PATTERN } from "../../../packages/workforce/src/subscriptions/keys.ts";
import type { ViewedRoutine } from "../../../packages/workforce/src/routines/listed-routine.ts";
import { PullRequestCheckLine } from "../../../packages/workforce/src/react/components/PullRequestCheckLine.ts";

const CONTROL = process.env.GOAL_CONTROL ?? "";
const SCRATCH = process.env.GOAL_SCRATCH ?? goalTmpDir("pull-request-wait-last-check");
const MINUTE = 60_000;
const T0 = Date.parse("2026-11-30T10:00:00Z");
const TASK = "task-412";
const UNFOLLOWED = "task-none";

const PATCHES: Record<string, ModulePatch[]> = {
  // The poll stamps only when an answer has events: an unchanged answer keeps the last time.
  "stamp-on-change": [
    {
      module: "packages/workforce/src/service-flows/service-flow.ts",
      from: String.raw`await pollRef\.setState\(\{ \.\.\.poll, input: rest \}\);`,
      to: "await pollRef.setState({ ...poll, input: { ...rest, checkedAt: input.checkedAt } as PollScheduleInput });"
    }
  ],
  // The line works its age out once, when it mounts: it never ticks.
  "static-age": [
    {
      module: "packages/workforce/src/react/components/PullRequestCheckLine.ts",
      from: String.raw`setInterval\(\(\) => setNow\(clock\(\)\), PULL_REQUEST_CHECK_TICK_MS\)`,
      to: "setInterval(() => undefined, PULL_REQUEST_CHECK_TICK_MS)"
    }
  ]
};

if (CONTROL !== "" && PATCHES[CONTROL] === undefined) {
  console.error(`unknown GOAL_CONTROL "${CONTROL}"; known: ${Object.keys(PATCHES).join(", ")}`);
  process.exit(2);
}
if (PATCHES[CONTROL] !== undefined && process.env.GOAL_MODULE_PATCH === undefined) {
  process.exit(runPatchedGoal({ patches: PATCHES[CONTROL]!, scratch: SCRATCH, label: `control ${CONTROL}:`, env: { GOAL_SCRATCH: SCRATCH } }).status);
}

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
    }
  });
  return { client, viewCalls };
}

/** A client of `host` in process, for a one-off read. */
function inProcessClient(host: SubscriptionsHost, userId: string): Client {
  return createClient({
    userId,
    fetcher: async (input: RequestInfo | URL, init?: RequestInit) => {
      const request = new Request(new URL(String(input instanceof Request ? input.url : input), "http://localhost"), init);
      request.headers.set("x-user", userId);
      request.headers.set("x-org", ORG);
      const path = new URL(request.url).pathname.replace(/^\/api\/flows\//, "").split("/").map(decodeURIComponent);
      const router = await host.router();
      return request.method === "GET" ? router.GET(request, { params: { path } }) : router.POST(request, { params: { path } });
    }
  });
}

/** A coding run working `taskId`, its message `message`: `[follow-pr:412]` follows PR #412 as harness-manager's follower does. */
async function runFor(host: SubscriptionsHost, taskId: string, message: string) {
  const session = await host.follower("alice");
  await host.act("alice", session, "respond", { message: `${message} [run-task:${taskId}]` }, "follower");
  return session;
}

await runGoal(async (failures, tell) => {
  const evidence: string[] = [];
  pollTimeline.events = [];
  pollTimeline.calls = [];
  pollTimeline.failWith = undefined;
  moveTo(T0);
  const host = bootSubscriptionsHost({ poll: {} });
  let handle: ServeHandle | undefined;
  const stops: Array<() => void> = [];
  try {
    handle = await serve((await host.router()) as never, { port: 0, host: "127.0.0.1", handleSignals: false, shutdownGraceMs: 200 });
    const watcher = servedClient(`http://127.0.0.1:${handle.port}`, "alice");
    const seen: Array<{ at: number; routines: ViewedRoutine[] }> = [];
    stops.push(
      watchView<{ routines: ViewedRoutine[] }>(watcher.client, routinesView, {}, { onValue: (value) => seen.push({ at: Date.now(), routines: value.routines }) }, { pollIntervalMs: null })
    );
    const latest = () => seen.at(-1)?.routines ?? [];
    /** Wait up to 5 s for the watched answer to satisfy `match`. */
    const watched = async (match: (routines: ViewedRoutine[]) => boolean) => {
      for (const deadline = Date.now() + 5_000; Date.now() < deadline; await sleep(25)) if (match(latest())) return true;
      return match(latest());
    };

    const session = await runFor(host, TASK, "opened it [follow-pr:412]");
    if (!(await watched((r) => followsOfTask(r, TASK).length === 1))) failures.push("setup: the watched routines never listed the task's follow");

    // ---- (a) two fires five minutes apart; the second, unchanged, answer is the time shown
    const fireTimes: number[] = [];
    let minute = 0;
    while (fireTimes.length < 2 && minute < 15) {
      minute += 1;
      moveTo(T0 + minute * MINUTE);
      const before = host.fires.length;
      await host.tick();
      if (host.fires.length > before) fireTimes.push(host.fires.at(-1)!.at);
    }
    tell.over("a · poll fires", fireTimes);
    const answers = pollTimeline.calls.length;
    const callsBefore = watcher.viewCalls.length;
    const shown = await watched((r) => {
      const at2 = followsOfTask(r, TASK)[0]?.follow?.poll?.checkedAt;
      return at2 != null && Date.parse(at2) >= (fireTimes[1] ?? Infinity);
    });
    const follow = followsOfTask(latest(), TASK)[0];
    const checkedAt = follow?.follow?.poll?.checkedAt == null ? undefined : Date.parse(follow.follow.poll.checkedAt);
    tell.over("a · the watched follow", follow === undefined ? [] : [follow]);
    if (fireTimes.length !== 2 || fireTimes[1]! - fireTimes[0]! !== 5 * MINUTE) failures.push(`a: expected two fires five minutes apart, got ${JSON.stringify(fireTimes.map((t) => new Date(t).toISOString()))}`);
    if (answers !== 2) failures.push(`a: expected two answers from GitHub, got ${answers}`);
    if (!shown || checkedAt === undefined || checkedAt < fireTimes[1]! || checkedAt >= fireTimes[1]! + MINUTE) {
      failures.push(`a: the watched follow's checked time is ${follow?.follow?.poll?.checkedAt ?? "none"}, not the second fire's (${new Date(fireTimes[1] ?? 0).toISOString()})`);
    } else if (follow?.follow?.poll?.everyMinutes !== 5) {
      failures.push(`a: the watched follow's interval is ${follow?.follow?.poll?.everyMinutes}, not 5`);
    } else {
      evidence.push(`a: fires ${fireTimes.map((t) => new Date(t).toISOString().slice(11, 16)).join(", ")}, the second unchanged; the watch heard checked ${new Date(checkedAt).toISOString().slice(11, 19)} · every 5 on its own: ${watcher.viewCalls.length - callsBefore} view call(s), each the watch's re-read on a notice (its poll off, no reload)`);
    }

    // ---- (d) a fetch that throws leaves the time at the last good answer
    pollTimeline.failWith = "Bad credentials";
    const warn = console.warn;
    console.warn = () => undefined;
    const fired = host.fires.length;
    for (let i = 0; i < 5; i += 1) {
      minute += 1;
      moveTo(T0 + minute * MINUTE);
      await host.tick();
    }
    console.warn = warn;
    pollTimeline.failWith = undefined;
    const failedFires = host.fires.length - fired;
    tell.over("d · failing fires", failedFires > 0 ? [failedFires] : []);
    const fresh = followsOfTask((await inProcessClient(host, "alice").view(routinesView, {})).value.routines as ViewedRoutine[], TASK)[0];
    if (fresh?.follow?.poll?.checkedAt !== follow?.follow?.poll?.checkedAt) failures.push(`d: after a failed fetch the checked time is ${fresh?.follow?.poll?.checkedAt}, not the last good ${follow?.follow?.poll?.checkedAt}`);
    else evidence.push(`d: a failed fetch left checked at ${fresh?.follow?.poll?.checkedAt?.slice(11, 19)}`);

    // ---- (e) the shared line, from the watched answer, on the run's clock: it ages with no new answer
    const container = happy.document.createElement("div");
    const root = createRoot(container as unknown as Element);
    root.render(createElement(PullRequestCheckLine, { follows: followsOfTask(latest(), TASK), clock: at }));
    await sleep(100);
    const lineText = () => container.querySelector("[data-pull-request-check]")?.textContent ?? "";
    const first = lineText();
    const valuesBefore = seen.length;
    // Eleven minutes after the last good answer, and one tick of the line's own timer later.
    moveTo(checkedAt === undefined ? at() : checkedAt + 11 * MINUTE);
    await sleep(16_000);
    const later = lineText();
    root.unmount();
    tell.over("e · the line's text", [first, later].filter((t) => t !== ""));
    if (seen.length !== valuesBefore) failures.push("e: the watched answer changed while the line aged, so the age isn't the line's own");
    if (!/^Checked \d+ min ago · every 5 min$/.test(first)) failures.push(`e: the line first read "${first}"`);
    if (later !== "Checked 11 min ago · every 5 min · late") failures.push(`e: eleven minutes after the last answer the line reads "${later}", not late`);
    else evidence.push(`e: "${first}" → "${later}" with no new answer`);

    // ---- (b) a task nothing follows, before and after a message wakes it; a paused follow
    const unfollowedBefore = followsOfTask(latest(), UNFOLLOWED).length;
    await runFor(host, UNFOLLOWED, "merged? check it");
    await sleep(500);
    const unfollowedAfter = followsOfTask(latest(), UNFOLLOWED).length;
    const line = pullRequestCheck(followsOfTask(latest(), UNFOLLOWED), at());
    tell.over("b · routines watched", latest());
    if (unfollowedBefore !== 0 || unfollowedAfter !== 0 || line.state !== "unfollowed") failures.push(`b: a task nothing follows read ${unfollowedBefore}/${unfollowedAfter} follows, "${line.text}"`);
    await host.act("alice", session, "pauseRoutine", { id: follow?.id ?? "", paused: true }, "follower");
    const paused = await watched((r) => followsOfTask(r, TASK)[0]?.paused === true);
    const pausedLine = pullRequestCheck(followsOfTask(latest(), TASK), at());
    if (!paused || pausedLine.state !== "paused") failures.push(`b: a paused follow reads "${pausedLine.text}"`);
    else evidence.push(`b: unfollowed "${line.text}" before and after a message; paused "${pausedLine.text}"`);
    await host.act("alice", session, "pauseRoutine", { id: follow?.id ?? "", paused: false }, "follower");

    // ---- (c) the app polls, but the poll record is gone: not being checked
    const runtime = await host.state.getRuntime();
    const cell = `alice:~org:${ORG}`;
    const polls = Object.keys(await runtime.stores.resourceState.getByPrefix("user", cell, SUBSCRIPTION_POLLS_PATTERN.replace("*", "")));
    tell.over("c · poll records", polls);
    for (const key of polls) await runtime.stores.resourceState.delete("user", cell, key, "any");
    const gone = pullRequestCheck(followsOfTask((await inProcessClient(host, "alice").view(routinesView, {})).value.routines as ViewedRoutine[], TASK), at());
    if (gone.state !== "stopped") failures.push(`c: with its poll record gone, the follow reads "${gone.text}"`);
    else evidence.push(`c: poll record gone → "${gone.text}"`);
  } finally {
    for (const stop of stops) stop();
    await handle?.close();
    await host.dispose();
  }

  // ---- (c) an app that never polls: not on a schedule
  const plain = bootSubscriptionsHost();
  try {
    await runFor(plain, TASK, "opened it [follow-pr:412]");
    const follows = followsOfTask((await inProcessClient(plain, "alice").view(routinesView, {})).value.routines as ViewedRoutine[], TASK);
    tell.over("c · follows on a host that never polls", follows);
    const line = pullRequestCheck(follows, at());
    if (line.state !== "unscheduled") failures.push(`c: an app that never polls reads "${line.text}"`);
    else evidence.push(`c: never polls → "${line.text}"`);
  } finally {
    await plain.dispose();
  }

  return { failures, evidence: evidence.join(" · ") };
});
