/**
 * Goal check for FIX-3483: a pull request a task records has one work item, which says what GitHub
 * says after every task on it is cancelled, and which only GitHub's merge or close ends. Legs,
 * signal and the controls are in goal.md.
 *
 * Workstation's own host (`goals/lib/pull-requests`) over HTTP, with a scripted harness, against a scripted GitHub
 * (`goals/lib/scripted-github.mts`) it hears by its own poll. The one change to the host is the
 * poll's interval: a minute, not five.
 *
 * Run: pnpm tsx goals/work-items/a-pull-request-closes-only-when-github-says/run.mts
 */
import type { PullRequestFacts } from "@flow-state-dev/github/browser";
import { lookAtWorkItem, workItemView, type WorkItem } from "@flow-state-dev/work-items/browser";
import { goal, type LegContext } from "../../lib/goal.mts";
import { loadFixture, sleep, type ModulePatch } from "../../lib/index.mts";
import { pullRequestHost, QUIET_MS, STEP_MS, word, type PullRequestFixture } from "../../lib/pull-requests/workstation.mts";
import type { ScriptedGitHub } from "../../lib/scripted-github.mts";

const fixture = loadFixture<PullRequestFixture>(import.meta.url);
const PULL_REQUEST = "pull-request";
const ITEM_FOLLOW = "packages/github/src/pull-request-item.ts";
/** What each control changes in the host, beside the poll. */
const CONTROLS: Record<string, ModulePatch[]> = {
  "": [],
  // The item's follow names the task that recorded the pull request, as the old workstream's did.
  "follow-names-task": [
    { module: "packages/github/src/follow-pull-request.ts", from: "await openWorkItem\\(ctx", to: "await (globalThis.goalTask = run?.taskId, openWorkItem)(ctx" },
    { module: ITEM_FOLLOW, from: "hearsClose: true, readsSource: true", to: "hearsClose: true, readsSource: true, taskId: globalThis.goalTask" },
  ],
  // The item's follow is refused once it has heard a close, as the task's own is.
  "never-after-close": [{ module: ITEM_FOLLOW, from: "hearsClose: true, readsSource: true", to: "hearsClose: true, readsSource: true, notAfterClose: true" }],
};

type Json = Record<string, any>;
type Item = WorkItem<PullRequestFacts>;

const keyOf = (gh: ScriptedGitHub, n: number) => `github.com/${gh.repo}/${n}`;

async function setup(ctx: LegContext) {
  const host = await pullRequestHost(ctx, fixture, { patches: CONTROLS[ctx.control]! });
  return {
    ...host,
    /** Pull request `n`'s item as a screen reads it, which looks at nothing. */
    item: async (n: number): Promise<Item | null> => (await host.alice.view(workItemView<PullRequestFacts>(), { type: PULL_REQUEST, key: keyOf(host.gh, n) })).value,
    /** Whether an item's own follow of pull request `n` is on. */
    followed: async (n: number): Promise<boolean> =>
      (await host.entries(`resources/user/${encodeURIComponent("workforce/subscriptions/*")}/entries?limit=100`)).some((entry) => entry.readsSource === true && entry.enabled === true && String(entry.thread).endsWith(`#${n}`)),
    /** What legs a and b leave for c. */
    shared: { n: 0, tasks: [] as string[] },
  };
}
type Leg = LegContext & Awaited<ReturnType<typeof setup>>;

/** What GitHub was set to about `n`'s checks and reviews, against what its item says. */
const said = (item: Item | null) => (item?.facts == null ? null : { state: item.facts.state, checks: item.facts.checks, reviews: item.facts.reviews });

await goal("work-items › a pull request closes only when GitHub says", { model: "n/a", issue: "FIX-3483" })
  .control("follow-names-task", { mustFail: ["c:check-arrived"], legs: ["a", "b", "c"] })
  .control("never-after-close", { mustFail: ["d:check-arrived"], legs: ["d"] })
  .setup(setup)
  .leg("a", "a pull request a task records has an item that says its checks and its reviews", async (ctx: Leg) => {
    const { gh, checks, opens, pullOf, item, shared, check, equal, until, evidence } = ctx;
    const filed = await opens();
    const n = (shared.n = await pullOf(filed));
    shared.tasks.push(filed.task);
    const made = await until(() => item(n), (now) => now?.facts != null, { ms: STEP_MS, every: 1_000 });
    if (!check("made", made?.facts != null, `pull request #${n}'s item reads ${JSON.stringify(made)}`)) return;
    equal("says-github", [made!.status, made!.outcome, made!.facts!.title, made!.facts!.url, made!.facts!.head], ["inProgress", null, gh.pull(n).title, `https://github.com/${gh.repo}/pull/${n}`, gh.pull(n).head], "the item");

    const reviewer = `reviewer-${word()}`;
    gh.review(n, reviewer, "APPROVED");
    gh.check(gh.pull(n).head, checks[0], "success");
    gh.check(gh.pull(n).head, checks[1]);
    const running = { state: "open", checks: "running", reviews: { said: "approved", by: [{ login: reviewer, said: "approved", onHead: true }] } };
    const now = await until(() => item(n), (it) => it?.facts?.reviews.said === "approved" && it.facts.checks === "running", { ms: STEP_MS, every: 1_000 });
    equal("checks-and-reviews", said(now), running, "the item with one check passed, one running and one approval");
    evidence(`#${n}: ${JSON.stringify(said(now))}, read ${now?.lookedAt}`);
  })
  .leg("b", "a second task's session records the same pull request and finds the same item", async (ctx: Leg) => {
    const { gh, file, task, shared, item, check, equal, until, evidence } = ctx;
    const before = await item(shared.n);
    const second = await file("again", gh.pull(shared.n).branch);
    shared.tasks.push(second.task);
    const ran = await until(() => task(second.task), (entry) => entry.run?.sessionId !== undefined && !["queued", "running"].includes(entry.status), { ms: STEP_MS, every: 1_000 });
    const first = await task(shared.tasks[0]!);
    if (!check("two-sessions", ran.run?.sessionId !== undefined && ran.run.sessionId !== first.run?.sessionId, `the tasks ran in ${first.run?.sessionId} and ${ran.run?.sessionId}`)) return;
    // Each session's own record of the pull requests it opened.
    const keys = (entry: Json) => ((entry.recordedPullRequests ?? []) as Json[]).map((pr) => pr.url);
    const url = `https://github.com/${gh.repo}/pull/${shared.n}`;
    equal("both-recorded", [keys(first), keys(ran)], [[url], [url]], "what each task's session recorded");
    equal("one-pull-request", gh.pulls().filter((pr) => pr.branch === gh.pull(shared.n).branch).length, 1, "pull requests on the branch");
    const after = await item(shared.n);
    equal("same-item", [after?.key, after?.forUser, after?.facts], [before?.key, before?.forUser, before?.facts], "the item after the second task");
    evidence(`sessions ${first.run.sessionId} and ${ran.run.sessionId}, one item ${after?.key}; the second task reads ${ran.status}`);
  })
  .leg("c", "with both tasks cancelled, a check that fails reaches the item with nothing pressed and no model", async (ctx: Leg) => {
    const { gh, checks, cancel, task, shared, item, followed, modelCalls, check, equal, over, until, evidence } = ctx;
    for (const id of shared.tasks) await cancel(id);
    const statuses = await until(async () => Promise.all(shared.tasks.map(async (id) => (await task(id)).status)), (all) => all.every((status) => ["cancelled", "done"].includes(status)), { ms: 60_000, every: 1_000 });
    if (!check("cancelled", statuses.every((status) => status === "cancelled"), `the tasks read ${statuses.join(", ")}`)) return;
    // A poll already under way can still bring what the tasks' follows were owed.
    await sleep(QUIET_MS);
    const calls = over("the model's calls while the tasks worked", modelCalls()).length;
    const before = await item(shared.n);
    equal("still-open", [before?.status, before?.facts?.checks], ["inProgress", "running"], "the item after both cancels");
    const reviewer = `reviewer-${word()}`;
    gh.check(gh.pull(shared.n).head, checks[1], "failure");
    gh.review(shared.n, reviewer, "CHANGES_REQUESTED");
    const now = await until(() => item(shared.n), (it) => it?.facts?.checks === "red" && it.facts.reviews.said === "changes-requested", { ms: STEP_MS, every: 1_000 });
    if (!check("check-arrived", now?.facts?.checks === "red", `with ${checks[1]} failed and both tasks cancelled the item reads ${JSON.stringify(said(now))}; followed: ${await followed(shared.n)}`)) return;
    equal("review-arrived", now?.facts?.reviews.by.find((by) => by.login === reviewer), { login: reviewer, said: "changes-requested", onHead: true }, "what the item says the new reviewer said");
    equal("no-model", modelCalls().slice(calls), [], "model calls made for the item's events");
    evidence(`#${shared.n}: ${JSON.stringify(said(now))} with both tasks cancelled; ${calls} model calls before, ${modelCalls().length - calls} for the item`);
  })
  .leg("d", "a merge closes one as merged; another closes unmerged, reopens, is open after one look, and hears its next check", async (ctx: Leg) => {
    const { gh, checks, opens, pullOf, item, followed, alice, control, check, equal, until, evidence } = ctx;
    const [merged, reopened] = [await pullOf(await opens()), await pullOf(await opens())];
    for (const n of [merged, reopened]) await until(() => item(n), (now) => now?.facts != null, { ms: STEP_MS, every: 1_000 });
    await until(async () => (await followed(merged)) && (await followed(reopened)), (is) => is, { ms: 30_000, every: 1_000 });
    gh.merge(merged);
    gh.closeUnmerged(reopened);
    const outcomeOf = async (n: number) => {
      const now = await until(() => item(n), (it) => it?.status === "done", { ms: STEP_MS, every: 1_000 });
      return [now?.status, now?.outcome, now?.facts?.state, now?.facts?.checks];
    };
    equal("merged", await outcomeOf(merged), ["done", "merged", "merged", null], "the merged one's item");
    equal("closed", await outcomeOf(reopened), ["done", "closed", "closed", null], "the closed one's item");
    // The follow ends a poll after the close it brought.
    const quiet = await until(async () => !(await followed(merged)) && !(await followed(reopened)), (is) => is, { ms: STEP_MS, every: 1_000 });
    check("stops-following", quiet, "an item still follows its pull request after GitHub closed it");

    gh.reopen(reopened);
    const looked = await lookAtWorkItem<PullRequestFacts>(alice, { type: PULL_REQUEST, key: keyOf(gh, reopened) });
    equal("open-after-one-look", [looked?.status, looked?.outcome, looked?.facts?.state, looked?.lookFailed], ["inProgress", null, "open", null], "the reopened one's item after one look");
    gh.check(gh.pull(reopened).head, checks[0], "failure");
    const now = await until(() => item(reopened), (it) => it?.facts?.checks === "red", { ms: control === "" ? STEP_MS : QUIET_MS, every: 1_000 });
    check("check-arrived", now?.facts?.checks === "red", `with ${checks[0]} failed after the reopen the item reads ${JSON.stringify(said(now))}; followed: ${await followed(reopened)}`);
    evidence(`#${merged} merged; #${reopened} closed, reopened and ${JSON.stringify(said(now))}`);
  })
  .leg("e", "one recorded already merged is closed from the start, and never followed", async (ctx: Leg) => {
    const { gh, mergedAtOnce, file, pullOf, item, followed, check, equal, until, evidence } = ctx;
    const n = await pullOf(await file("opens", mergedAtOnce));
    equal("merged-first", gh.pull(n).mergedAt !== null, true, "GitHub merged it as it was opened");
    let everFollowed = false;
    const seen: string[] = [];
    await until(async () => {
      everFollowed ||= await followed(n);
      const now = await item(n);
      if (now?.facts != null && seen.at(-1) !== `${now.status} ${now.outcome}`) seen.push(`${now.status} ${now.outcome}`);
      return false;
    }, (over) => over, { ms: QUIET_MS, every: 500 });
    equal("closed-from-the-start", seen, ["done merged"], "every state the item was read in");
    check("never-followed", !everFollowed, "the item followed a pull request that was already merged");
    evidence(`#${n}: ${seen.join(", ")}, watched for ${QUIET_MS / 1_000}s`);
  })
  .run();
