/**
 * Goal check for FIX-3483: a pull request a task records has one work item, which says what GitHub
 * says after every task on it is cancelled, and which only GitHub's merge or close ends. Legs,
 * signal and the controls are in goal.md.
 *
 * Workstation's own host (`host.mts`) over HTTP, with a scripted harness, against a scripted GitHub
 * (`goals/lib/scripted-github.mts`) it hears by its own poll. The one change to the host is the
 * poll's interval: a minute, not five.
 *
 * Run: pnpm tsx goals/work-items/a-pull-request-closes-only-when-github-says/run.mts
 */
import { execFileSync, spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { PullRequestFacts } from "@flow-state-dev/github/browser";
import { codingBoardViewRef } from "@flow-state-dev/harness-manager/browser";
import { taskActionName } from "@flow-state-dev/orchestration/inbox";
import { lookAtWorkItem, workItemView, type WorkItem } from "@flow-state-dev/work-items/browser";
import { createWorkforceClient } from "@flow-state-dev/workforce/browser";
import { goal, here, type LegContext } from "../../lib/goal.mts";
import { assertPatched, freePort, intentFreeEnv, loadFixture, modulePatchEnv, REPO_ROOT, repoPath, sleep, stopProcessGroup, type ModulePatch } from "../../lib/index.mts";
import { scriptedGitHub, type ScriptedGitHub } from "../../lib/scripted-github.mts";
import { signedInClient } from "../../workstation-lab/lab.mts";

const fixture = loadFixture<{ filer: string; coder: string; owner: string; task: { title: string; goal: string } }>(import.meta.url);
/** How long a step may take: a run, or a poll and the look it brings. */
const STEP_MS = 4 * 60_000;
/** Longer than two polls: what an absence is watched for. */
const QUIET_MS = 130_000;
const BOARD = "tasks";
const PULL_REQUEST = "pull-request";

/** The host's poll runs each minute, not each five; nothing else of it changes. */
const MINUTE_POLL: ModulePatch[] = [
  { module: "packages/workforce/src/routines/keys.ts", from: "ROUTINE_CADENCES = \\[5,", to: "ROUTINE_CADENCES = [1, 5," },
  { module: "packages/workforce/src/routines/routines-options.ts", from: "everyMinutes \\?\\? 5", to: "everyMinutes ?? 1" },
];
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
interface Filed {
  task: string;
  /** What the task's pull request title ends with. */
  word: string;
}

const word = () => randomBytes(4).toString("hex");
const keyOf = (gh: ScriptedGitHub, n: number) => `github.com/${gh.repo}/${n}`;

async function setup({ scratch, defer, say, until, control }: LegContext) {
  const checks = [`ci / ${word()}`, `ci / ${word()}`] as const;
  const mergedAtOnce = `at-once-${word()}`;
  const gh = await scriptedGitHub(join(scratch, "github"), checks, { "README.md": "# App\n" }, (title) => title.endsWith(mergedAtOnce));
  defer(() => gh.close());
  const [home, data, workdir, folder] = [join(scratch, "home"), join(scratch, "data"), join(scratch, "workdir"), join(scratch, "folder")];
  mkdirSync(home, { recursive: true });
  mkdirSync(data, { recursive: true });
  // The coder that runs on the scripted harness: a worker of the folder's own.
  const worker = join(folder, "workforce", "org", "workers", fixture.coder);
  mkdirSync(worker, { recursive: true });
  writeFileSync(join(worker, "WORKER.md"), "---\ndescription: Runs coding tasks on the scripted harness.\nflow: coder\nharness: goal-coder\n---\n\nYou run coding tasks.\n");
  writeFileSync(join(home, ".gitconfig"), gh.gitconfig);
  const gitEnv = { ...process.env, HOME: home, GIT_CONFIG_COUNT: "0" };
  execFileSync("git", ["clone", "-q", `https://github.com/${gh.repo}.git`, workdir], { env: gitEnv, stdio: "pipe" });

  const port = await freePort();
  const origin = `http://127.0.0.1:${port}`;
  const mark = join(scratch, "patched.txt");
  const modelLog = join(scratch, "models.jsonl");
  const patches = [...MINUTE_POLL, ...CONTROLS[control]!];
  const env = intentFreeEnv(gitEnv, {
    GOAL_CONTROL: "", GH_TOKEN: "", PATH: `${gh.bin}:${process.env.PATH ?? ""}`,
    GITHUB_TOKEN: gh.operatorToken, GOAL_AGENT_GITHUB_TOKEN: gh.agentToken, GITHUB_REVIEWERS: gh.operator, GOAL_GITHUB_API: gh.api, GOAL_PR_REPO: gh.repo,
    GOAL_DATA: data, GOAL_WORKDIR: workdir, GOAL_FOLDER: folder, GOAL_PORT: String(port), GOAL_OWNER: fixture.owner, GOAL_MODEL_LOG: modelLog,
    AI_GATEWAY_API_KEY: "", OPENAI_API_KEY: "", ANTHROPIC_API_KEY: "", OPENROUTER_API_KEY: "",
    ...modulePatchEnv(patches, REPO_ROOT, mark),
  });
  let log = "";
  const child = spawn(repoPath("node_modules", ".bin", "tsx"), [here(import.meta.url, "host.mts")], { cwd: workdir, env, detached: true, stdio: ["ignore", "pipe", "pipe"] });
  for (const stream of [child.stdout, child.stderr]) stream.on("data", (chunk: Buffer) => {
    log += chunk.toString();
    appendFileSync(join(scratch, "host.log"), chunk);
  });
  defer(() => stopProcessGroup(child));
  await until(() => child.exitCode !== null || fetch(`${origin}/api/flows`).then((r) => r.ok, () => false), (up) => up, { ms: 120_000 });
  if (child.exitCode !== null || !log.includes("ready on")) throw new Error(`setup: the host didn't start; log tail:\n${log.slice(-3000)}`);
  assertPatched(patches, REPO_ROOT, mark);
  say(`Workstation on ${origin}, GitHub on ${gh.api}; scratch ${scratch}`);

  const alice = signedInClient(fixture.owner, origin);
  const conversation = await createWorkforceClient(alice).ensureWorkerSession({ worker: fixture.filer });
  const flow = conversation.flowId ?? conversation.flowKind;
  const act = async (action: Parameters<typeof taskActionName>[0], input: unknown): Promise<any> => {
    const sent = await alice.flow(flow).send(taskActionName(action, BOARD), input as never, { sessionId: conversation.id });
    const done = (await sent.wait()) as { id?: string };
    return (await alice.sessions.requests(conversation.id, { limit: 50, includeResultOutput: true })).find((request) => request.id === done.id)?.result?.output;
  };
  const task = async (id: string): Promise<Json> => ((await alice.view(codingBoardViewRef(), { sessionId: conversation.id })).value as Json[]).find((entry) => entry.id === id) ?? {};
  const file = async (plan: "opens" | "again", about: string): Promise<Filed> => {
    const filed = await act("createTask", { assignee: fixture.coder, title: fixture.task.title, goal: `${fixture.task.goal} [[goal ${plan} ${about}]]` });
    if (filed?.ok !== true) throw new Error(`createTask refused: ${JSON.stringify(filed)}`);
    return { task: filed.taskId as string, word: about };
  };
  /** Every entry of one of the caller's own resources, through the route a browser reads it by. */
  const entries = async (path: string): Promise<Json[]> => {
    const res = await fetch(`${origin}/api/flows/${path}`, { headers: { "x-user": fixture.owner } });
    if (!res.ok) throw new Error(`${path} answered ${res.status}: ${(await res.text()).slice(0, 200)}`);
    return ((await res.json()) as { items: Array<{ value: Json }> }).items.map((entry) => entry.value);
  };

  return {
    gh, checks, mergedAtOnce, alice, file, task,
    opens: () => file("opens", word()),
    cancel: (id: string) => act("updateTask", { id, status: "cancelled" }),
    /** The number of the pull request `filed` opened, once it's there. */
    pullOf: async (filed: Filed): Promise<number> => {
      const found = await until(() => gh.pulls().find((pr) => pr.title.endsWith(filed.word)), (pr) => pr !== undefined, { ms: STEP_MS, every: 1_000 });
      if (found === undefined) throw new Error(`no pull request "${filed.word}" was opened; host log tail:\n${log.slice(-2000)}`);
      return found.number;
    },
    /** Pull request `n`'s item as a screen reads it, which looks at nothing. */
    item: async (n: number): Promise<Item | null> => (await alice.view(workItemView<PullRequestFacts>(), { type: PULL_REQUEST, key: keyOf(gh, n) })).value,
    /** Whether an item's own follow of pull request `n` is on. */
    followed: async (n: number): Promise<boolean> =>
      (await entries(`resources/user/${encodeURIComponent("workforce/subscriptions/*")}/entries?limit=100`)).some((entry) => entry.readsSource === true && entry.enabled === true && String(entry.thread).endsWith(`#${n}`)),
    modelCalls: (): Json[] => (existsSync(modelLog) ? readFileSync(modelLog, "utf8").trim().split("\n").filter(Boolean).map((line) => JSON.parse(line) as Json) : []),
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
