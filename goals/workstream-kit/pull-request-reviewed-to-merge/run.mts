/**
 * Goal check for FIX-3315: a pull request a coding task's harness opens on its own is reviewed, its
 * fix re-reviewed and its CI watched to a done checked at the merge, by one workstream in the
 * session that recorded it, which tells the task only what GitHub can't. Legs, signal and the
 * control are in goal.md.
 *
 * Workstation's own host (`host.mts`) over HTTP, with a scripted harness and reviewer, against a
 * scripted GitHub (`scripted-github.mts`) it hears by its own poll. The one change to the host is
 * the poll's interval: a minute, not five.
 *
 * Run: pnpm tsx goals/workstream-kit/pull-request-reviewed-to-merge/run.mts
 */
import { execFileSync, spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { appendFileSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { createInboxClient, inboxItems, taskActionName, taskListViewRef, type InboxHold, type InboxTaskInput } from "@flow-state-dev/orchestration/inbox";
import { createWorkforceClient } from "@flow-state-dev/workforce/browser";
import { WORKSTREAM_FLOW, WORKSTREAM_PROGRESS_PATTERN, type WorkstreamProgress } from "@flow-state-dev/workstreams";
import { goal, here, type LegContext } from "../../lib/goal.mts";
import { assertPatched, freePort, intentFreeEnv, loadFixture, modulePatchEnv, REPO_ROOT, repoPath, sleep, stopProcessGroup, type ModulePatch } from "../../lib/index.mts";
import { itemsOf, signedInClient } from "../../workstation-lab/lab.mts";
import { scriptedGitHub, type ScriptedGitHub } from "./scripted-github.mts";

const fixture = loadFixture<{ checks: [string, string]; filer: string; coder: string; owner: string; member: string; thread: string }>(import.meta.url);
/** How long a step that waits on polls may take: a review, the task's run and its push, and the next review are three. */
const STEP_MS = 6 * 60_000;
/** Longer than two polls: what an absence is watched for. */
const QUIET_MS = 130_000;
/** The most rounds of review before the user is asked. */
const ROUNDS = 3;
/** The steers a task takes before it fails. */
const MAX_STEERS = 20;
const STEERER = "workstream:pull-request";
const BOARD = "tasks";

/** The host's poll runs each minute, not each five; nothing else of it changes. */
const MINUTE_POLL: ModulePatch[] = [
  { module: "packages/workforce/src/routines/keys.ts", from: "ROUTINE_CADENCES = \\[5,", to: "ROUTINE_CADENCES = [1, 5," },
  { module: "packages/workforce/src/routines/routines-options.ts", from: "everyMinutes \\?\\? 5", to: "everyMinutes ?? 1" },
];

type Json = Record<string, any>;
type Entry = WorkstreamProgress & { session: string };
interface Filed {
  task: string;
  token: string;
}
interface Shared {
  gh: ScriptedGitHub;
  origin: string;
  alice: ReturnType<typeof signedInClient>;
  /** The workstreams the second user reads for pull request `n`, as the entries say now. */
  readBy: (n: number) => Promise<Entry[]>;
  /** When the second user first read each session's workstream as no longer open, and as what. */
  ended: Map<string, { at: number; status: string }>;
  task: (id: string) => Promise<Json>;
  cancel: (id: string) => Promise<unknown>;
  /** Where a task that stopped moving stands: its status, what holds it, and what it was told last. */
  stuck: (id: string) => Promise<string>;
  /** The number of the pull request whose title starts `goal <mark> `, once it is open. */
  pullOf: (mark: string) => Promise<number>;
  main: Filed;
  capped: Filed;
  dropped: Filed;
}

async function setup({ scratch, defer, say, until, control }: LegContext): Promise<Shared> {
  const gh = await scriptedGitHub(join(scratch, "github"), fixture.checks, { "README.md": "# App\n" });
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
  const env = intentFreeEnv(gitEnv, {
    GOAL_CONTROL: "", GH_TOKEN: "", PATH: `${gh.bin}:${process.env.PATH ?? ""}`,
    GITHUB_TOKEN: gh.operatorToken, GOAL_AGENT_GITHUB_TOKEN: gh.agentToken, GITHUB_REVIEWERS: gh.operator, GOAL_GITHUB_API: gh.api, GOAL_PR_REPO: gh.repo,
    GOAL_DATA: data, GOAL_WORKDIR: workdir, GOAL_FOLDER: folder, GOAL_PORT: String(port), GOAL_OWNER: fixture.owner, GOAL_THREAD: fixture.thread,
    GOAL_NO_WORKSTREAM: control === "no-workstream" ? "1" : "",
    AI_GATEWAY_API_KEY: "", OPENAI_API_KEY: "", ANTHROPIC_API_KEY: "", OPENROUTER_API_KEY: "",
    ...modulePatchEnv(MINUTE_POLL, REPO_ROOT, mark),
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
  assertPatched(MINUTE_POLL, REPO_ROOT, mark);
  say(`Workstation on ${origin}, GitHub on ${gh.api}; scratch ${scratch}`);

  const alice = signedInClient(fixture.owner, origin);

  // What the second user reads, through the resource route a browser reads it by, each second.
  const ended: Shared["ended"] = new Map();
  const entries = async (): Promise<Entry[]> => {
    const res = await fetch(`${origin}/api/flows/resources/org/${encodeURIComponent(WORKSTREAM_PROGRESS_PATTERN)}/entries?limit=100`, { headers: { "x-user": fixture.member } });
    if (res.status === 404 && control === "no-workstream") return [];
    if (!res.ok) throw new Error(`the second user's read answered ${res.status}: ${(await res.text()).slice(0, 200)}`);
    const now = ((await res.json()) as { items: Array<{ storageKey: string; value: WorkstreamProgress }> }).items.map((item) => ({ session: item.storageKey.split("/").at(-1)!, ...item.value }));
    for (const entry of now) if (entry.status !== "open" && !ended.has(entry.session)) ended.set(entry.session, { at: Date.now(), status: entry.status });
    return now;
  };
  const readBy: Shared["readBy"] = async (n) => (await entries()).filter((entry) => entry.key.endsWith(`/${n}`) || entry.key.endsWith(`#${n}`));

  // ── the tasks ──
  const conversation = await createWorkforceClient(alice).ensureWorkerSession({ worker: fixture.filer });
  const flow = conversation.flowId ?? conversation.flowKind;
  const act = async (action: Parameters<typeof taskActionName>[0], input: unknown): Promise<any> => {
    const sent = await alice.flow(flow).send(taskActionName(action, BOARD), input as never, { sessionId: conversation.id });
    const done = (await sent.wait()) as { id?: string };
    return (await alice.sessions.requests(conversation.id, { limit: 50, includeResultOutput: true })).find((request) => request.id === done.id)?.result?.output;
  };
  const rows = async () => (await alice.view(taskListViewRef(flow, BOARD), {}, { sessionId: conversation.id })).value as Json[];
  const begin = async (plan: string): Promise<Filed> => {
    const token = randomBytes(4).toString("hex");
    const filed = await act("createTask", { assignee: fixture.coder, title: `Goal ${plan}`, goal: `Do the scripted change. [[goal ${plan} ${token}]]` });
    if (filed?.ok !== true) throw new Error(`setup: createTask refused: ${JSON.stringify(filed)}`);
    return { task: filed.taskId as string, token };
  };

  // A Workstation coding run that committed stops until its owner accepts it, though its pull request
  // is open; what GitHub says waits behind that stop. So the owner accepts each, as the Inbox does.
  const inbox = createInboxClient(alice);
  const answered = new Set<string>();
  let running = true;
  const background = (async () => {
    for (; running; await sleep(1_000)) {
      try {
        await entries();
        for (const row of await rows()) {
          if (!(row.holds ?? []).some((h: Json) => h.source?.kind === "suspension" && h.ask?.kind === "review" && !answered.has(h.id))) continue;
          const run = (await alice.sessions.get(row.run.sessionId)) as Json;
          const input = { ...row, board: conversation.id, holder: { sessionId: conversation.id, action: taskActionName("updateTask", BOARD) } } as unknown as InboxTaskInput;
          const [item] = inboxItems({ rows: [input], suspensions: [], flowOf: (s) => (s === conversation.id ? flow : (run.flowId ?? run.flowKind)) });
          const hold = item?.holds.find((h) => h.ask.kind === "review") as InboxHold | undefined;
          if (hold === undefined || answered.has(hold.id)) continue;
          await inbox.answerOne(hold, { value: { verdict: "accepted" } });
          answered.add(hold.id);
        }
      } catch (error) {
        say(`reading and accepting: ${(error as Error).message.slice(0, 200)}`);
      }
    }
  })();
  defer(async () => {
    running = false;
    await background;
  });

  const pullOf: Shared["pullOf"] = async (mark) => {
    const found = await until(() => gh.pulls().find((pr) => pr.title.startsWith(`goal ${mark} `)), (pr) => pr !== undefined, { ms: STEP_MS, every: 1_000 });
    if (found === undefined) throw new Error(`no pull request "goal ${mark}" was opened; host log tail:\n${log.slice(-2000)}`);
    return found.number;
  };
  const none: Filed = { task: "", token: "" };
  const task: Shared["task"] = async (id) => ({ ...(await rows()).find((row) => row.id === id), ...(await act("getTask", { id }))?.task });
  return {
    gh, origin, alice, readBy, ended, pullOf, task,
    stuck: async (id) => {
      const row = await task(id);
      const last = (row.steers ?? []).at(-1);
      return `it reads ${row.status}, holds ${JSON.stringify((row.holds ?? []).map((h: Json) => h.ask?.kind))}, ${(row.steers ?? []).length} steers, the last ${JSON.stringify(String(last?.message ?? "none").split("\n").slice(1, 3).join(" ").slice(0, 160))}`;
    },
    cancel: (id) => act("updateTask", { id, status: "cancelled" }),
    main: await begin("two-pull-requests"),
    capped: control === "" ? await begin("never-converges") : none,
    dropped: control === "" ? await begin("cancelled") : none,
  };
}

type Leg = LegContext & Shared;
/** How many of a task's steers carry `text`. */
const carrying = (steers: Json[], text: string) => steers.filter((s) => String(s.message).includes(text)).length;
const byWorkstream = (steers: Json[]) => steers.filter((s) => s.by === STEERER);

/** One review by `session` on each of pull request `n`'s heads, and nobody else's. */
const reviewsPerHead = (gh: ScriptedGitHub, n: number, session: string) =>
  gh.heads(n).map((sha) => gh.pull(n).reviews.filter((r) => r.commit_id === sha).map((r) => String(r.body).includes(`GOAL-REVIEW ${sha} by workstream ${session}.`)));

await goal("workstream-kit › a coding task's pull request is reviewed to its merge", { model: "n/a", issue: "FIX-3315" })
  .control("no-workstream", { mustFail: ["a:review-on-the-pushed-head"], alsoRed: ["a:one-workstream"], legs: ["a"] })
  .setup(setup)
  .leg("a", "each pull request a harness opens gets one workstream that reviews every head, waits for every required check, and is done only at the merge", async (ctx: Leg) => {
    const { gh, alice, readBy, ended, task, stuck, pullOf, main, check, equal, over, until, evidence, control } = ctx;
    const [test, lint] = fixture.checks;
    const n = await pullOf(main.token);
    const second = await pullOf(`${main.token} second`);
    const reviewsOn = (sha: string) => gh.pull(n).reviews.filter((r) => r.commit_id === sha).length;
    const first = gh.heads(n)[0]!;

    // Without the workstream a person reviews the first head by hand: the task still fixes on that.
    if (control === "no-workstream") gh.review(n, `GOAL-REVIEW ${first} by hand.`, `${fixture.thread} GOAL-THREAD ${first}`);

    // The task answers the review with a push. No check and no review follows it: only the poll says it was pushed.
    const pushed = (await until(() => gh.heads(n), (heads) => heads.length >= 2, { ms: STEP_MS, every: 1_000 }))[1];
    if (pushed === undefined) return ctx.fail("task-answers-the-review", `the task never pushed a fix for the review of ${first.slice(0, 7)}: ${await stuck(main.task)}`);
    await until(() => reviewsOn(pushed), (count) => count > 0, { ms: control === "" ? STEP_MS : QUIET_MS, every: 1_000 });
    const reviewed = check("review-on-the-pushed-head", reviewsOn(pushed) === 1, `GitHub holds ${reviewsOn(pushed)} reviews of ${pushed.slice(0, 7)}, the head the task pushed to answer the review of ${first.slice(0, 7)}`);
    const opened = await readBy(n);
    if (!check("one-workstream", opened.length === 1, `the second user reads ${opened.length} workstreams for pull request #${n}`) || !reviewed) return;
    const session = opened[0]!.session;
    const now = async () => (await readBy(n)).find((e) => e.session === session)!;
    const green = async () => (await now()).milestone === "merged";
    const run = (await task(main.task)).run?.sessionId;
    const read = (await alice.sessions.get(session)) as Json;
    equal("in-the-recording-session", read.parentSessionId ?? read.parent?.sessionId, run, "the session the workstream was opened in");

    // Red CI is the task's to hear and fix.
    gh.check(pushed, test, "failure");
    const fixed = (await until(() => gh.heads(n), (heads) => heads.length >= 3, { ms: STEP_MS, every: 1_000 }))[2];
    if (fixed === undefined) return ctx.fail("task-answers-red", `the task never pushed a fix for the red check on ${pushed.slice(0, 7)}: ${await stuck(main.task)}`);
    await until(() => reviewsOn(fixed), (count) => count > 0, { ms: STEP_MS, every: 1_000 });

    // One required check passed and the other runs: it stays, for longer than two polls. Then both.
    gh.check(fixed, test, "success");
    gh.check(fixed, lint);
    check("waits-for-both-checks", !(await until(green, (is) => is, { ms: QUIET_MS, every: 1_000 })), `with ${lint} still running it moved on: ${JSON.stringify((await now()).history)}`);
    gh.check(fixed, lint, "success");
    check("green-when-both-pass", await until(green, (is) => is, { ms: STEP_MS, every: 1_000 }), `with both required checks passed it reads ${JSON.stringify(await now())}`);

    // The task never fixes its second pull request's CI, so a red check there stays: nothing but the failure holds
    // its workstream, which is past its review and has every other required check. The first, green, waits for its merge.
    const secondHead = gh.heads(second)[0]!;
    const secondAt = async () => (await readBy(second))[0]?.milestone;
    await until(secondAt, (at) => at === "checksGreen", { ms: STEP_MS, every: 1_000 });
    gh.check(secondHead, test, "failure");
    gh.check(secondHead, lint, "success");
    await sleep(QUIET_MS);
    equal("red-is-not-green", await secondAt(), "checksGreen", `where the second workstream stands with ${lint} passed and ${test} failed`);
    gh.check(secondHead, test, "success");
    equal("green-once-red-passes", await until(secondAt, (at) => at === "merged", { ms: STEP_MS, every: 1_000 }), "merged", `where it stands once ${test} passes too`);

    // It waits for the merge, and is done only after it.
    check("open-until-the-merge", (await now()).status === "open" && !ended.has(session), `before the merge the second user reads ${JSON.stringify(ended.get(session))}`);
    const asked = Date.now();
    gh.merge(n);
    gh.merge(second);
    await until(() => ended.has(session), (is) => is, { ms: STEP_MS, every: 1_000 });
    const end = ended.get(session);
    check("done-after-the-merge", end?.status === "done" && end.at >= asked, `after the merge the second user reads ${JSON.stringify(await now())}`);
    const settled = await until(() => task(main.task), (row) => row.status === "done", { ms: STEP_MS, every: 2_000 });
    equal("task-done", settled.status, "done", `the task after both merges (${settled.error ?? "no error"})`);

    // One workstream a pull request, across every run of the task that followed both again.
    const [ones, twos] = [over("the first's workstreams", await readBy(n)), over("the second's workstreams", await readBy(second))];
    check("one-each", ones.length === 1 && twos.length === 1 && ones[0]!.session !== twos[0]!.session, `${ones.length} and ${twos.length} workstreams for the task's two pull requests`);
    const every = over("heads", reviewsPerHead(gh, n, session));
    equal("one-review-per-head", every, [[true], [true], [true]], "this workstream's reviews on each head");
    equal("second-reviewed-once", reviewsPerHead(gh, second, twos[0]!.session), [[true]], "the second workstream's reviews on each head");

    // The task heard each review and the red check from GitHub, once, and nothing from the workstream.
    const steers = over("the task's steers", (settled.steers ?? []) as Json[]);
    equal("workstream-steers-nothing", byWorkstream(steers).map((s) => s.message), [], "what the workstream told the task");
    equal("heard-the-review-once", carrying(steers, `GOAL-REVIEW ${first}`), 1, "steers that carry the first head's review");
    equal("heard-red-once", steers.filter((s) => s.message.includes("conclusion: failure") && s.message.includes(pushed)).length, 1, "steers that carry the red check");
    const doubled = gh.heads(n).filter((sha) => carrying(steers, `GOAL-REVIEW ${sha}`) > 1);
    equal("nothing-heard-twice", doubled, [], "heads whose review reached the task more than once");
    evidence(`#${n} and #${second}: one workstream each; three heads reviewed once; done ${end!.at - asked}ms after the merge; ${steers.length} steers, none from the workstream`);
  })
  .leg("b", "past three rounds the user is asked, and the task is told the cap and the answer once each", async (ctx: Leg) => {
    const { gh, origin, alice, readBy, task, pullOf, capped, check, equal, over, until, evidence } = ctx;
    const n = await pullOf(capped.token);
    const entry = async () => (await readBy(n))[0];
    const question = await until(async () => (await entry())?.question ?? null, (q) => q !== null, { ms: 3 * STEP_MS, every: 2_000 });
    if (question === null) return ctx.fail("asked-after-three", `after ${gh.pull(n).reviews.length} reviews nobody was asked: ${await ctx.stuck(capped.task)}`);
    equal("asked-after-three", gh.pull(n).reviews.length, ROUNDS, "the reviews when the user was asked");
    const session = (await entry())!.session;
    const stop = (await itemsOf(alice, session)).filter((item) => item.type === "suspension" && (item as { kind?: string }).kind === "input").at(-1) as unknown as Json;
    const answer = await fetch(`${origin}/api/flows/${WORKSTREAM_FLOW}/requests/${stop.requestId}/answer`, {
      method: "POST",
      headers: { "x-user": fixture.owner, "content-type": "application/json" },
      body: JSON.stringify({ suspensionId: stop.suspensionId, action: "submit", data: { verdict: "push" } }),
    });
    check("answered", answer.ok, `the owner's answer got ${answer.status}`);
    // One more round reviews the waiting head, and that review leaves no thread, so it converges.
    await until(() => gh.pull(n).reviews.length, (count) => count > ROUNDS, { ms: STEP_MS, every: 1_000 });
    equal("one-more-round", reviewsPerHead(gh, n, session), Array.from({ length: ROUNDS + 1 }, () => [true]), "this workstream's reviews on each head");
    for (const name of fixture.checks) gh.check(gh.pull(n).head, name, "success");
    gh.merge(n);
    const settled = await until(() => task(capped.task), (row) => row.status === "done", { ms: STEP_MS, every: 2_000 });
    equal("done-at-the-merge", [(await until(entry, (e) => e?.status !== "open", { ms: STEP_MS, every: 1_000 }))?.status, settled.status], ["done", "done"], "the workstream and the task after the merge");

    const steers = over("the task's steers", (settled.steers ?? []) as Json[]);
    const told = byWorkstream(steers).map((s) => String(s.message));
    check("cap-and-answer-once", told.length === 2 && told[0]!.includes(`its cap of ${ROUNDS} rounds`) && told[1]!.includes("asked for one more round"), `the workstream told the task ${JSON.stringify(told)}`);
    const heard = gh.heads(n).slice(0, ROUNDS).map((sha) => carrying(steers, `GOAL-REVIEW ${sha}`));
    equal("each-review-heard-once", heard, [1, 1, 1], "steers that carry each head's review");
    check("steers-have-room", steers.length <= MAX_STEERS - 5, `the task took ${steers.length} of its ${MAX_STEERS} steers`);
    evidence(`#${n}: asked after ${ROUNDS} reviews, reviewed once more, done; ${steers.length} of ${MAX_STEERS} steers, ${told.length} from the workstream`);
  })
  .leg("c", "a cancelled task's workstream ends, not done", async (ctx: Leg) => {
    const { gh, readBy, pullOf, dropped, cancel, check, equal, until, evidence } = ctx;
    const n = await pullOf(dropped.token);
    const entry = async () => (await readBy(n))[0];
    const before = await until(entry, (e) => e?.milestone === "checksGreen", { ms: STEP_MS, every: 1_000 });
    if (!check("open-before", before?.status === "open", `before the cancel the second user reads ${JSON.stringify(before)}`)) return;
    await cancel(dropped.task);
    const after = await until(entry, (e) => e?.status !== "open", { ms: 60_000, every: 1_000 });
    equal("ended-not-done", [after?.status, gh.pull(n).state], ["ended", "open"], "the workstream after the cancel, and its pull request");
    evidence(`#${n}: ${after?.history.at(-1)}`);
  })
  .run();
