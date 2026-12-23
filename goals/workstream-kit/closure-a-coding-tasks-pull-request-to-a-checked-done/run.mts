/**
 * Goal check, the closure of the Workstream Kit epic: a pull request a coding task opens on its
 * own is reviewed, its fix re-reviewed and its CI watched to a done checked at the merge, and a
 * second user reads every step and can't change it. What each leg proves is `goal.md` beside it.
 *
 * Teammates as a release packs it, npm-installed outside this workspace, its host opened by
 * `host.mts`, against the scratch GitHub repository `GOAL_PR_REPO` names. `GOAL_REHEARSAL=1` runs
 * it against `scripted-github.mts` instead, polled each minute: it shows the check can pass and
 * fail, and is never the closure's verdict.
 *
 * Run: GOAL_PR_REPO=owner/name GITHUB_TOKEN=<operator> GOAL_AGENT_GITHUB_TOKEN=<agents' account> \
 *        pnpm tsx goals/workstream-kit/closure-a-coding-tasks-pull-request-to-a-checked-done/run.mts
 */
import { execFileSync, spawn } from "node:child_process";
import { randomBytes, randomInt } from "node:crypto";
import { copyFileSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { taskActionName, taskListViewRef } from "@flow-state-dev/orchestration/inbox";
import { createWorkforceClient } from "@flow-state-dev/workforce/browser";
import { WORKSTREAM_FLOW, WORKSTREAM_PROGRESS_PATTERN, type WorkstreamProgress } from "@flow-state-dev/workstreams";
import { goal, here, type LegContext } from "../../lib/goal.mts";
import { assertPatched, describePatches, intentFreeEnv, loadFixture, modulePatchEnv, sleep, stopProcessGroup, type ModulePatch } from "../../lib/index.mts";
import { installPackedRelease, installedNotLinked } from "../../lib/packed-install.mts";
import { patientFetch } from "../../lib/patient-fetch.mts";
import { itemsOf, signedInClient } from "../../teammates-lab/lab.mts";
import { scriptedGitHub } from "./scripted-github.mts";

const fixture = loadFixture<{ check: string; filer: string; coder: string; owner: string; member: string; finding: string; stopNote: string }>(import.meta.url);
const REHEARSAL = process.env.GOAL_REHEARSAL === "1";
/** How long one step that waits on a poll may take: a real poll runs each five minutes, and Actions queues. */
const STEP_MS = REHEARSAL ? 4 * 60_000 : 25 * 60_000;
/** Longer than two polls: what an absence is watched for. */
const QUIET_MS = REHEARSAL ? 130_000 : 11 * 60_000;
const BOARD = "tasks";
/** The most rounds of review before the user is asked. */
const ROUNDS = 3;
const STEERER = "workstream:pull-request";
const WORKFLOW = ".github/workflows/goal-ci.yml";

/** `finish` writes done itself: the same early finish the kit's own goal check plants, in the installed build. */
const EARLY_FINISH: ModulePatch = {
  module: "node_modules/@flow-state-dev/workstreams/dist/flow.js",
  from: "return \\{ stopped: read\\(ctx\\)\\.question !== null \\};",
  to: 'await write(ctx, { status: "done", stoppedBecause: "done" }); return { stopped: true };',
};
/** A rehearsal's poll runs each minute; nothing else of the host changes. */
const MINUTE_POLL: ModulePatch[] = [
  { module: "node_modules/@flow-state-dev/workforce/dist/routines/keys.js", from: "ROUTINE_CADENCES = \\[5,", to: "ROUTINE_CADENCES = [1, 5," },
  { module: "node_modules/@flow-state-dev/workforce/dist/routines/routines-options.js", from: "everyMinutes \\?\\? 5", to: "everyMinutes ?? 1" },
];

type Json = Record<string, any>;
type Entry = WorkstreamProgress & { session: string };
type Client = ReturnType<typeof signedInClient>;

/** What a run reaches: GitHub as the operator, the host as each user, and what the second user has read. */
interface Shared {
  github: (method: string, path: string, body?: unknown) => Promise<Json>;
  act: (user: string, flow: string, session: string, action: string, input: unknown) => Promise<any>;
  alice: Client;
  origin: string;
  reads: Array<{ at: number; entry: Entry }>;
  entries: () => Promise<Entry[]>;
  file: (title: string, goal: string) => Promise<string>;
  task: (id: string) => Promise<Json>;
  /** Each review the owner was asked for: the hold's id, and its task. */
  asked: Map<string, string>;
  pullOf: (mark: string) => Promise<Json>;
  main: { task: string; token: string };
  capped: { task: string; token: string };
}

/** Reads that were asked again, GitHub's and the host's. */
const drops: string[] = [];
const patient = patientFetch((what) => {
  drops.push(what);
  console.log(`  asked again: ${new Date().toISOString()} ${what}`);
});

/** GitHub's API as one account. */
const githubAs = (api: string, repo: string, token: string) => async (method: string, path: string, body?: unknown): Promise<Json> => {
  const res = await patient(`${api}${path.startsWith("/") ? path : `/repos/${repo}${path === "" ? "" : `/${path}`}`}`, {
    method,
    headers: { authorization: `Bearer ${token}`, accept: "application/vnd.github+json", "x-github-api-version": "2022-11-28" },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  if (!res.ok) throw new Error(`GitHub ${method} ${path} answered ${res.status}: ${(await res.text()).slice(0, 200)}`);
  return (await res.json()) as Json;
};

/** Everything the scratch repository and the two accounts must be, asked before anything is opened. */
async function preflight(github: Shared["github"], agents: Shared["github"], agentsToken: string): Promise<string[]> {
  const problems: string[] = [];
  const ask = async (what: string, read: () => Promise<string | undefined>) => {
    const problem = await read().catch((error: Error) => error.message);
    if (problem !== undefined) problems.push(`${what}: ${problem}`);
  };
  let operator = "";
  let agent = "";
  await ask("GITHUB_TOKEN", async () => void (operator = (await github("GET", "/user")).login));
  await ask("GOAL_AGENT_GITHUB_TOKEN", async () => void (agent = agentsToken === "" ? "" : (await agents("GET", "/user")).login));
  if (operator === agent) problems.push(`accounts: both tokens are ${operator || "unset"}. With one account, nothing would show that the reviews are posted as the agents' account and not the operator's`);
  for (const [who, login, needs] of [["operator", operator, ["admin"]], ["agents", agent, ["admin", "write"]]] as const) {
    if (login === "") continue; // said above
    await ask(`${who}'s access`, async () => {
      const { permission } = await github("GET", `collaborators/${login}/permission`);
      return (needs as readonly string[]).includes(permission) ? undefined : `${login} has ${permission}, not ${needs.join(" or ")}`;
    });
  }
  await ask("the workflow", async () => void (await github("GET", `contents/${WORKFLOW}`)));
  await ask("the required check", async () => {
    const { contexts } = await github("GET", "branches/main/protection/required_status_checks");
    return (contexts as string[]).includes(fixture.check) ? undefined : `main requires ${JSON.stringify(contexts)}, not ${fixture.check}`;
  });
  return problems;
}

async function setup(ctx: LegContext): Promise<Shared> {
  const { scratch, defer, say, until, control } = ctx;
  const major = Number(process.versions.node.split(".")[0]);
  if (major < 24) throw new Error(`blocked: packed Teammates needs Node 24; this is ${process.versions.node}`);

  // ── GitHub ──
  const rehearsed = REHEARSAL ? await scriptedGitHub(join(scratch, "github"), fixture.check, { "README.md": "# App\n", [WORKFLOW]: readFileSync(here(import.meta.url, "scratch-repository", WORKFLOW), "utf8") }) : undefined;
  if (rehearsed !== undefined) defer(() => rehearsed.close());
  const repo = rehearsed?.repo ?? process.env.GOAL_PR_REPO ?? "";
  if (repo === "") throw new Error("blocked: GOAL_PR_REPO names no scratch repository (GOAL_REHEARSAL=1 runs against a scripted GitHub, which proves nothing about the product on GitHub)");
  const api = rehearsed?.api ?? "https://api.github.com";
  const operatorToken = rehearsed?.operatorToken ?? process.env.GITHUB_TOKEN ?? "";
  const agentToken = rehearsed?.agentToken ?? process.env.GOAL_AGENT_GITHUB_TOKEN ?? "";
  const github = githubAs(api, repo, operatorToken);
  const problems = await preflight(github, githubAs(api, repo, agentToken), agentToken);
  if (problems.length > 0) throw new Error(`blocked: ${repo} can't be used:\n    - ${problems.join("\n    - ")}`);

  // ── the packed release, and the folder it works in ──
  const project = process.env.GOAL_PROJECT ?? installPackedRelease(scratch).project;
  // The install blocked this process for minutes; let it see the connections closed meanwhile, or the next
  // request goes out on a dead one.
  await sleep(500);
  const linked = installedNotLinked(project);
  if (linked.length > 0) throw new Error(`the install is linked to this workspace: ${linked.join("; ")}`);
  // As deep as here, so what the host shares with this script (`../../lib`) is beside it there too.
  const host = join("goal", "closure", "host.mts");
  mkdirSync(join(project, "goal", "closure"), { recursive: true });
  mkdirSync(join(project, "lib"), { recursive: true });
  copyFileSync(here(import.meta.url, "host.mts"), join(project, host));
  for (const shared of ["patient-fetch.mts", "time.mts"]) copyFileSync(here(import.meta.url, "..", "..", "lib", shared), join(project, "lib", shared));
  const home = join(scratch, "home");
  const data = join(scratch, "data");
  mkdirSync(home, { recursive: true });
  mkdirSync(data, { recursive: true });
  if (rehearsed !== undefined) writeFileSync(join(home, ".gitconfig"), rehearsed.gitconfig);
  const gitEnv = { ...process.env, HOME: home, ...(rehearsed === undefined ? {} : { GIT_CONFIG_COUNT: "0", PATH: `${rehearsed.bin}:${process.env.PATH ?? ""}` }) };
  const workdir = join(scratch, "workdir");
  // The coder that runs on the scripted harness: a worker of the folder's own.
  const folder = join(scratch, "folder");
  const worker = join(folder, "workforce", "org", "workers", fixture.coder);
  mkdirSync(worker, { recursive: true });
  writeFileSync(join(worker, "WORKER.md"), "---\ndescription: Runs coding tasks on the scripted harness.\nflow: coder\nharness: goal-coder\n---\n\nYou run coding tasks.\n");
  execFileSync("git", ["clone", "-q", rehearsed?.remote ?? `https://github.com/${repo}.git`, workdir], { env: gitEnv, stdio: "pipe" });

  // ── the host ──
  const patches = [...(REHEARSAL ? MINUTE_POLL : []), ...(control === "finish-writes-done" ? [EARLY_FINISH] : [])];
  const mark = join(scratch, "patched.txt");
  if (patches.length > 0) say(describePatches(patches, project));
  const port = 46_000 + randomInt(0, 9_000);
  const origin = `http://127.0.0.1:${port}`;
  const env = intentFreeEnv(gitEnv, {
    ...(rehearsed === undefined ? {} : { GOAL_GITHUB_API: api, GOAL_AGENT_REMOTE: rehearsed.bare }),
    GOAL_CONTROL: "", GH_TOKEN: "", GITHUB_TOKEN: operatorToken, GOAL_AGENT_GITHUB_TOKEN: agentToken,
    // Nobody is listed: the task hears the app's own reviews without it.
    GITHUB_REVIEWERS: "",
    GOAL_PR_REPO: repo, GOAL_DATA: data, GOAL_WORKDIR: workdir, GOAL_FOLDER: folder, GOAL_PORT: String(port), GOAL_OWNER: fixture.owner, GOAL_FINDING: fixture.finding,
    GOAL_NO_REVIEWER: control === "no-workstream" ? "1" : "",
    AI_GATEWAY_API_KEY: "", OPENAI_API_KEY: "", ANTHROPIC_API_KEY: "", OPENROUTER_API_KEY: "",
    ...(patches.length > 0 ? modulePatchEnv(patches, project, mark) : {}),
  });
  let log = "";
  const child = spawn(process.execPath, [host], { cwd: project, env, detached: true, stdio: ["ignore", "pipe", "pipe"] });
  for (const stream of [child.stdout, child.stderr]) stream.on("data", (chunk: Buffer) => writeFileSync(join(scratch, "host.log"), (log += chunk.toString())));
  defer(() => stopProcessGroup(child));
  const up = await until(() => fetch(`${origin}/api/flows`).then((r) => r.ok, () => child.exitCode !== null), (ok) => ok, { ms: 120_000 });
  if (!up || child.exitCode !== null) throw new Error(`the packed host didn't start; log tail:\n${log.slice(-3000)}`);
  if (patches.length > 0) assertPatched(patches, project, mark);
  say(`packed Teammates on ${origin}, ${repo}; scratch ${scratch}`);

  // ── the two users ──
  const clients = Object.fromEntries([fixture.owner, fixture.member].map((user) => [user, signedInClient(user, origin, patient)]));
  const alice = clients[fixture.owner]!;
  const act: Shared["act"] = async (user, flow, session, action, input) => {
    const fsd = clients[user]!;
    const sent = await fsd.flow(flow).send(action, input as never, { sessionId: session });
    const ended = (await sent.wait()) as { id?: string };
    const found = (await fsd.sessions.requests(session, { limit: 50, includeResultOutput: true })).find((request) => request.id === ended.id);
    return found?.result?.output ?? { error: found?.result?.error ?? "no output" };
  };
  // What the second user reads, through the resource route a browser reads it by. Every read is kept
  // when it says something new: those the legs make, and one each second from start to end.
  const reads: Shared["reads"] = [];
  const last = new Map<string, string>();
  const entries = async (): Promise<Entry[]> => {
    const res = await patient(`${origin}/api/flows/resources/org/${encodeURIComponent(WORKSTREAM_PROGRESS_PATTERN)}/entries?limit=100`, { headers: { "x-user": fixture.member } });
    if (res.status === 404 && control === "no-workstream") return [];
    if (!res.ok) throw new Error(`the second user's read answered ${res.status}: ${(await res.text()).slice(0, 200)}`);
    const now = ((await res.json()) as { items: Array<{ storageKey: string; value: WorkstreamProgress }> }).items.map((item) => ({ session: item.storageKey.split("/").at(-1)!, ...item.value }));
    for (const entry of now) {
      const seen = JSON.stringify([entry.milestone, entry.status, entry.question, entry.history.length]);
      if (last.get(entry.session) === seen) continue;
      last.set(entry.session, seen);
      reads.push({ at: Date.now(), entry });
    }
    return now;
  };
  let reading = true;
  let readError: Error | undefined;
  const reader = (async () => {
    for (; reading; await sleep(1_000)) await entries().catch((error: Error) => (readError = error));
  })();
  defer(async () => {
    reading = false;
    await reader;
    writeFileSync(join(scratch, "member-reads.json"), JSON.stringify(reads, null, 1));
    if (readError !== undefined) say(`the second user's last failed read: ${readError.message}`);
  });

  // ── the tasks ──
  const conversation = await createWorkforceClient(alice).ensureWorkerSession({ worker: fixture.filer });
  const flow = conversation.flowId ?? conversation.flowKind;
  const file: Shared["file"] = async (title, goalText) => {
    const filed = await act(fixture.owner, flow, conversation.id, taskActionName("createTask", BOARD), { assignee: fixture.coder, title, goal: goalText });
    if (filed?.ok !== true) throw new Error(`createTask refused: ${JSON.stringify(filed)}`);
    return filed.taskId as string;
  };
  const task: Shared["task"] = async (id) => {
    const listed = (await alice.view(taskListViewRef(flow, BOARD), {}, { sessionId: conversation.id })).value as Json[];
    const read = await act(fixture.owner, flow, conversation.id, taskActionName("getTask", BOARD), { id });
    return { ...listed.find((row) => row.id === id), ...read?.task };
  };
  // Every commit of every run is on an open pull request, so no run may stop for its owner's accept. Nobody
  // accepts here: a run that asked would leave its task deaf to GitHub, and the ask is kept as evidence.
  const asked: Shared["asked"] = new Map();
  let watching = true;
  const watcher = (async () => {
    for (; watching; await sleep(2_000)) {
      try {
        const rows = (await alice.view(taskListViewRef(flow, BOARD), {}, { sessionId: conversation.id })).value as Json[];
        for (const row of rows) for (const hold of (row.holds ?? []) as Json[]) if (hold.ask?.kind === "review") asked.set(hold.id, row.id);
      } catch (error) {
        say(`reading the tasks' holds: ${(error as Error).message.slice(0, 200)}`);
      }
    }
  })();
  defer(async () => {
    watching = false;
    await watcher;
  });
  const pullOf: Shared["pullOf"] = async (mark) => {
    const found = await until(async () => ((await github("GET", "pulls?state=all&per_page=100")) as unknown as Json[]).find((pr) => pr.title === `goal ${mark}`), (pr) => pr !== undefined, { ms: STEP_MS, every: 3_000 });
    if (found === undefined) throw new Error(`no pull request titled "goal ${mark}" was opened; host log tail:\n${log.slice(-2000)}`);
    return found;
  };
  const begin = async (plan: string, title: string) => {
    const token = randomBytes(4).toString("hex");
    return { task: await file(title, `Do the scripted change. [[goal ${plan} ${token}]]`), token };
  };
  // Close whatever this run opened, on a repository that outlives it.
  const tokens: string[] = [];
  defer(async () => {
    for (const pr of (await github("GET", "pulls?state=open&per_page=100")) as unknown as Json[]) {
      if (tokens.some((token) => String(pr.title).includes(token))) await github("PATCH", `pulls/${pr.number}`, { state: "closed" });
    }
  });
  const main = await begin("two-pull-requests", "Note the ledger's region");
  tokens.push(main.token);
  const capped = control === "" ? await begin("never-approved", "Note the ledger's date") : { task: "", token: "" };
  if (capped.token !== "") tokens.push(capped.token);
  return { github, act, alice, origin, reads, entries, file, task, asked, pullOf, main, capped };
}

/** The workstreams the second user reads for pull request `n`. */
const onPull = (entries: Entry[], n: number) => entries.filter((entry) => entry.key.endsWith(`/${n}`) || entry.key.endsWith(`#${n}`));
/** Which session recorded the pull request a workstream is on: its session's parent. */
const recorderOf = async (alice: Client, session: string) => {
  const read = (await alice.sessions.get(session)) as Json;
  return read.parentSessionId ?? read.parent?.sessionId ?? null;
};
/** Reviews of pull request `n`, as GitHub lists them. */
const reviewsOf = async (github: Shared["github"], n: number) => (await github("GET", `pulls/${n}/reviews?per_page=100`)) as unknown as Json[];
/** Whether `review` is the app's of the commit it is on: signed with it and the reviewer's name, and posted as `account`. */
const isApps = (account: string) => (review: Json) => String(review.body).startsWith(`Review of ${String(review.commit_id).slice(0, 7)} by the goal-reviewer plugin.`) && review.user.login === account;
/** Whether the workstream read `sha` as reviewed: its own line, on the entry the second user reads. */
const counted = (entry: Entry, sha: string) => entry.history.includes(`reviewed: reviewed (head ${sha.slice(0, 7)} is reviewed)`);
/** Every commit GitHub has on the pull request, oldest first: each is one push of the scripted harness. */
const headsOf = async (github: Shared["github"], n: number) => ((await github("GET", `pulls/${n}/commits?per_page=100`)) as unknown as Json[]).map((c) => c.sha as string);

type Leg = LegContext & Shared;

await goal("workstream-kit › closure: a coding task's pull request to a checked done", { model: "n/a", issue: "FIX-3316" })
  .control("no-workstream", { mustFail: ["a:reviewed-every-head", "a:member-reads"], legs: ["a"] })
  .control("finish-writes-done", { mustFail: ["a:done-only-after-merge"], alsoRed: ["a:finish-refused"], legs: ["a"] })
  .control("never-merged", { mustFail: ["a:done-only-after-merge"], alsoRed: ["a:task-done"], legs: ["a"] })
  .setup(setup)
  .leg("a", "the harness's own pull request is reviewed on every head, watched through red CI, and done only at the merge", async (ctx: Leg) => {
    const { github, act, alice, reads, entries, task, pullOf, main, check, over, until, evidence, control } = ctx;
    evidence(REHEARSAL ? "REHEARSAL on a scripted GitHub: not the closure's verdict" : `on ${process.env.GOAL_PR_REPO}`);
    const pr = await pullOf(`${main.token} [one]`);
    const n = pr.number as number;

    // One workstream, opened by nobody here, that the second user can read.
    const opened = await until(async () => onPull(await entries(), n), (found) => found.length > 0, { ms: control === "no-workstream" ? QUIET_MS : STEP_MS, every: 2_000 });
    if (!check("member-reads", opened.length === 1, `the second user reads ${opened.length} workstreams for pull request #${n}, not 1`)) {
      const reviewed = await reviewsOf(github, n);
      check("reviewed-every-head", reviewed.length > 0, `GitHub holds no review of pull request #${n}, ${QUIET_MS / 1_000}s after it opened`);
      return;
    }
    const session = opened[0]!.session;
    const recorder = await recorderOf(alice, session);
    const run = (await task(main.task)).run?.sessionId;
    check("recording-session", recorder !== null && recorder === run, `the workstream's parent is ${recorder}, the task's run is ${run}`);

    // A second session of the same user records the same pull request, from here on beside the first.
    const other = control === "" ? await ctx.file("Look at the ledger's region", `Do the scripted change. [[goal records-another ${main.token}]] [[branch ${pr.head.ref}]]`) : undefined;

    // Three heads: the first, the answer to the review (which breaks CI), and the fix. Each reviewed.
    const at = async (milestone: string) => (await entries()).find((e) => e.session === session && e.milestone === milestone);
    // A head is news to the workstream at the next poll: until then it still waits on the merge of the head before.
    const lastReviewed = (e: Entry) => e.history.some((line) => line.startsWith(`reviewed #${ROUNDS}`));
    const ready = await until(async () => ((await headsOf(github, n)).length >= ROUNDS ? at("merged") : undefined), (e) => e !== undefined && lastReviewed(e), { ms: 6 * STEP_MS, every: 3_000 });
    const heads = over("heads GitHub has", await headsOf(github, n));
    const reviews = over("reviews GitHub has", await reviewsOf(github, n));
    // Every review counts, whichever of the user's sessions it is from: a head gets one from them all.
    const perHead = heads.map((sha) => reviews.filter((r) => r.commit_id === sha).length);
    const others = reviews.filter((r) => !isApps(pr.user.login)(r)).map((r) => `${r.user.login}: ${String(r.body).slice(0, 80)}`);
    const uncounted = heads.filter((sha) => ready === undefined || !counted(ready, sha));
    check("reviewed-every-head", heads.length === ROUNDS && perHead.every((count) => count === 1) && reviews.length === ROUNDS && others.length === 0 && uncounted.length === 0, `reviews per head: ${JSON.stringify(perHead)} on ${heads.length} heads, not one on each of ${ROUNDS}; not the app's as ${pr.user.login}: ${JSON.stringify(others)}; heads the workstream didn't read as reviewed: ${JSON.stringify(uncounted)}`);
    const conclusions = await Promise.all(heads.map(async (sha) => ((await github("GET", `commits/${sha}/check-runs`)).check_runs as Json[]).find((c) => c.name === fixture.check)?.conclusion));
    check("ci-went-red-then-green", conclusions[1] === "failure" && conclusions[2] === "success", `${fixture.check} by head: ${JSON.stringify(conclusions)}`);
    if (!check("waits-for-the-merge", ready?.status === "open", `with every head reviewed and CI green the workstream is at ${JSON.stringify((await entries()).find((e) => e.session === session))}`)) return;
    // Red CI never passed for green: between the second review and the third the history says no green, after the third it does.
    const third = ready!.history.findIndex((line) => line.startsWith("reviewed #3"));
    const second = ready!.history.findIndex((line) => line.startsWith("reviewed #2"));
    const green = (lines: string[]) => lines.some((line) => line.startsWith("checksGreen: green"));
    check("green-after-red", second >= 0 && third > second && !green(ready!.history.slice(second, third)) && green(ready!.history.slice(third)), `the history: ${JSON.stringify(ready!.history)}`);

    // An early finish is refused.
    await act(fixture.owner, WORKSTREAM_FLOW, session, "finish", {});
    const finished = (await entries()).find((e) => e.session === session);
    check("finish-refused", finished?.status === "open", `after an early finish the second user reads ${finished?.status}`);

    // The second user can't write it: not through the resource route, not from inside a flow.
    const before = JSON.stringify((await entries()).find((e) => e.session === session));
    const route = await fetch(`${ctx.origin}/api/flows/resources/org/${encodeURIComponent(WORKSTREAM_PROGRESS_PATTERN)}/actions/upsert`, { method: "POST", headers: { "x-user": fixture.member, "content-type": "application/json" }, body: JSON.stringify({ userId: fixture.member, input: { key: { owner: fixture.owner, session }, state: { status: "done" } } }) });
    const reader = await fetch(`${ctx.origin}/api/flows/goal-reader/sessions`, { method: "POST", headers: { "x-user": fixture.member, "content-type": "application/json" }, body: JSON.stringify({ userId: fixture.member }) }).then((r) => r.json() as Promise<Json>);
    const forged = await act(fixture.member, "goal-reader", reader.session.id, "forge", { owner: fixture.owner, session });
    const after = JSON.stringify((await entries()).find((e) => e.session === session));
    check("member-write-refused", route.status === 403 && forged?.wrote === false && after === before, `the route answered ${route.status}; the flow ${JSON.stringify(forged)}; the entry ${after === before ? "is unchanged" : "changed"}`);

    const accepts = () => [...ctx.asked.values()].filter((id) => id === main.task).length;
    const beforeMerge = accepts();
    check("no-accept-asked", beforeMerge === 0, `the task stopped for its owner's accept ${beforeMerge} times while its pull requests were open`);
    // Not done before the merge; done after it, and the task with it.
    let [asked, merged] = [Number.POSITIVE_INFINITY, "not merged"];
    if (control !== "never-merged") {
      asked = Date.now();
      const [one, two] = [pr, await pullOf(`${main.token} [two]`)];
      for (const p of [two, one]) {
        const sha = (await github("GET", `pulls/${p.number}`)).head.sha;
        // GitHub refuses a merge for a moment after its base moved, which the merge before this one did.
        const refused = await until(() => github("PUT", `pulls/${p.number}/merge`, { sha }).then(() => undefined, (error: Error) => error), (error) => error === undefined, { ms: 60_000, every: 5_000 });
        if (refused !== undefined) throw refused;
      }
      merged = (await github("GET", `pulls/${n}`)).merged_at;
    }
    await until(() => reads.some((r) => r.entry.session === session && r.entry.status !== "open"), (ended) => ended, { ms: control === "" ? STEP_MS : QUIET_MS, every: 2_000 });
    const mine = over("the second user's reads", reads.filter((r) => r.entry.session === session));
    const done = mine.find((r) => r.entry.status !== "open");
    check("done-only-after-merge", done?.entry.status === "done" && merged !== "not merged" && done.at >= asked, `the second user first read ${done === undefined ? "no end" : `${done.entry.status} at ${new Date(done.at).toISOString()}`}; the merge: ${Number.isFinite(asked) ? `asked for at ${new Date(asked).toISOString()}, GitHub's time ${merged}` : merged}`);
    const steps = ["reviewed", "checksGreen", "merged"];
    const history = mine.at(-1)!.entry.history;
    const readOpen = new Set(mine.filter((r) => r.entry.status === "open").map((r) => r.entry.milestone));
    check("member-reads-each-milestone", steps.every((step) => history.some((line) => line.startsWith(`entered ${step}`))) && ["checksGreen", "merged"].every((step) => readOpen.has(step)), `milestones read while open: ${[...readOpen].join(", ")}; history: ${JSON.stringify(history)}`);

    const settled = await until(() => task(main.task), (row) => row.status === "done" || control === "never-merged", { ms: STEP_MS, every: 3_000 });
    check("task-done", settled.status === "done", `after both pull requests merged the task reads ${settled.status}: ${settled.error ?? ""}`);
    // The task heard the first review and red CI from GitHub, once each, no review that found nothing, and nothing from the workstream.
    const steers = over("the task's steers", (settled.steers ?? []) as Json[]);
    if (control !== "") return;
    const fromWorkstream = steers.filter((s) => s.by === STEERER);
    check("workstream-steers-nothing", fromWorkstream.length === 0, `the workstream steered the task: ${JSON.stringify(fromWorkstream.map((s) => s.message.slice(0, 120)))}`);
    const heard = steers.filter((s) => s.message.includes("by the goal-reviewer plugin."));
    const first = heard.filter((s) => s.message.includes(`Review of ${heads[0]!.slice(0, 7)} by`) && s.message.includes(fixture.finding)).length;
    const reds = steers.filter((s) => s.message.includes("conclusion: failure") && s.message.includes(heads[1]!)).length;
    check("heard-github-once", first === 1 && heard.length === 1 && reds === 1, `the first review reached the task ${first} times of ${heard.length} reviews it heard, the red check ${reds} times, in ${steers.length} steers`);
    evidence(`#${n}: one review by ${pr.user.login} on each of ${heads.length} heads, ${fixture.check} ${conclusions.join(" → ")}; ${fixture.member} read ${[...new Set(mine.map((r) => `${r.entry.milestone}/${r.entry.status}`))].join(" → ")}, done at ${new Date(done!.at).toISOString()}, merged at ${merged}; ${steers.length} steers, none from the workstream; ${fixture.owner} accepted nothing, and was asked to ${accepts() - beforeMerge} times after the merge; ${drops.length} reads asked again`);

    if (other !== undefined) {
      // The second session: its own workstream, and neither session's steers or follow in the other.
      const both = over("workstreams on the pull request", onPull(await entries(), n));
      const recorders = await Promise.all(both.map((e) => recorderOf(alice, e.session)));
      const second = await task(other);
      check("second-session-own", both.length === 2 && new Set(recorders).size === 2 && recorders.includes(second.run?.sessionId), `workstreams ${both.map((e) => e.session).join(", ")} recorded by ${recorders.join(", ")}; the second task ran in ${second.run?.sessionId}`);
      const across = ((second.steers ?? []) as Json[]).filter((s) => s.by === STEERER);
      check("second-session-steers-none", across.length === 0, `the second session's task was steered by a workstream: ${JSON.stringify(across.map((s) => s.message.slice(0, 120)))}`);
      evidence(`a second session of ${fixture.owner} on #${n}: a workstream of its own beside the first`);
    }
  })
  .leg("b", "the task's second pull request gets a workstream of its own, and following both again opens nothing", async (ctx: Leg) => {
    const { alice, entries, pullOf, main, check, equal, over, until, evidence, github } = ctx;
    const [one, two] = [await pullOf(`${main.token} [one]`), await pullOf(`${main.token} [two]`)];
    // Each of the task's runs follows both again (`refollowSessionPullRequests`): it ran once per wake.
    const own = async (n: number) => {
      const found = onPull(await entries(), n);
      const recorders = await Promise.all(found.map((e) => recorderOf(alice, e.session)));
      const run = (await ctx.task(main.task)).run?.sessionId;
      return found.filter((_, i) => recorders[i] === run);
    };
    const [first, second] = [over("the first's workstreams", await own(one.number)), over("the second's workstreams", await own(two.number))];
    check("one-each", first.length === 1 && second.length === 1 && first[0]!.session !== second[0]!.session, `the recording session has ${first.length} and ${second.length} workstreams for its two pull requests`);
    for (const [name, entry] of [["first", first[0]], ["second", second[0]]] as const) {
      const requests = (await alice.sessions.requests(entry!.session, { limit: 100, includeResultOutput: true })) as unknown as Json[];
      const opens = requests.filter((r) => r.actionName === "open");
      const ran = opens.filter((r) => r.result?.output?.stoppedBecause !== "already open");
      equal(`${name}-opened-once`, ran.length, 1, `the ${name} workstream's opening turns that ran a round`);
    }
    const reviews = await reviewsOf(github, two.number);
    const pushed = await headsOf(github, two.number);
    equal("second-reviewed-once", reviews.map((r) => r.commit_id), pushed, "the second pull request's reviews, by head");
    check("second-reviewed-by-its-own", reviews.every(isApps(two.user.login)) && pushed.every((sha) => counted(second[0]!, sha)), `its workstream's history: ${JSON.stringify(second[0]!.history)}; the reviews: ${JSON.stringify(reviews.map((r) => String(r.body).slice(0, 80)))}`);
    const end = await until(async () => (await own(two.number))[0]?.status, (status) => status === "done", { ms: STEP_MS, every: 2_000 });
    equal("second-done", end, "done", "the second workstream after its merge");
    evidence(`#${one.number} and #${two.number}: one workstream each, one opening round each across the task's runs`);
  })
  .leg("c", "past the cap the user is asked, and their answer reaches the task once", async (ctx: Leg) => {
    const { alice, entries, github, pullOf, capped, task, check, equal, over, until, evidence } = ctx;
    const pr = await pullOf(`${capped.token} [never]`);
    const n = pr.number as number;
    const entry = async () => onPull(await entries(), n)[0];
    const asked = async () => (await entry())?.question ?? null;
    const first = await until(asked, (question) => question !== null, { ms: 6 * STEP_MS, every: 3_000 });
    const session = (await entry())!.session;
    const reviews = () => reviewsOf(github, n);
    const [atCap, asking] = [await reviews(), (await entry())!];
    check("asked-at-the-cap", first !== null && atCap.length === ROUNDS && atCap.every((r) => isApps(pr.user.login)(r) && counted(asking, r.commit_id)), `the question is ${JSON.stringify(first)} after ${atCap.length} reviews, not a question after ${ROUNDS} of the app's; the history: ${JSON.stringify(asking.history)}`);
    if (first === null) return;
    const fromWorkstream = async () => ((await task(capped.task)).steers as Json[] | undefined ?? []).filter((s) => s.by === STEERER);
    equal("cap-told-once", (await until(fromWorkstream, (told) => told.length > 0, { ms: 30_000 })).length, 1, "the workstream's steers when the user is asked");

    /** Answer the open question on the answer route, as `user`. A message queued behind it is a suspension too, of no kind. */
    const answer = async (user: string, data: Json) => {
      const stop = (await itemsOf(alice, session)).filter((item) => item.type === "suspension" && (item as { kind?: string }).kind === "input").at(-1) as unknown as Json;
      return fetch(`${ctx.origin}/api/flows/${WORKSTREAM_FLOW}/requests/${stop.requestId}/answer`, { method: "POST", headers: { "x-user": user, "content-type": "application/json" }, body: JSON.stringify({ suspensionId: stop.suspensionId, action: "submit", data }) });
    };
    const refused = await answer(fixture.member, { verdict: "stop" });
    check("member-answer-refused", refused.status >= 400 && (await asked()) === first, `the second user's answer got ${refused.status}`);

    // One more round: the waiting head is reviewed, and the task is told once.
    const again = await answer(fixture.owner, { verdict: "push" });
    check("answered", again.ok, `the owner's answer got ${again.status}`);
    await until(reviews, (found) => found.length === ROUNDS + 1, { ms: STEP_MS, every: 2_000 });
    equal("one-more-round", (await reviews()).length, ROUNDS + 1, "reviews after one more round");
    const told = await until(fromWorkstream, (steers) => steers.length >= 2, { ms: 60_000 });
    equal("answer-told-once", told.filter((s) => s.message.includes("asked for one more round")).length, 1, "steers that carry the answer");

    // That review finds something too, so the next push asks again; stop ends it not done, the note with it.
    const second = await until(asked, (question) => question !== null && question !== first, { ms: 2 * STEP_MS, every: 3_000 });
    check("asked-again", second !== null, "the push after the extra round asked nothing");
    if (second === null) return;
    const stopped = await answer(fixture.owner, { verdict: "stop", note: fixture.stopNote });
    check("stop-answered", stopped.ok, `the owner's stop got ${stopped.status}`);
    const ended = await until(entry, (e) => e?.status !== "open", { ms: 60_000 });
    equal("stop-ends-not-done", ended?.status, "ended", "the workstream after stop");
    const all = over("the workstream's steers", await until(fromWorkstream, (steers) => steers.some((s) => s.message.includes(fixture.stopNote)), { ms: 60_000 }));
    equal("note-told-once", all.filter((s) => s.message.includes(fixture.stopNote)).length, 1, "steers that carry the note");
    const total = ((await task(capped.task)).steers as Json[]).length;
    check("under-the-steer-limit", total < 20, `the task took ${total} steers of its 20`);
    evidence(`#${n}: ${ROUNDS} reviews, then asked; one more round reviewed once more; stop ended it; ${all.length} steers from the workstream of ${total}`);
  })
  .run();
