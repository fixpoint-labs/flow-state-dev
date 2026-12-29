/**
 * Goal check for FIX-3353: someone who installs Teammates, adds the pull request reviewer plugin and has a
 * coding task open a pull request gets a real review on each head, and the task acts on it, with one
 * GitHub account and no code of their own. What each leg proves is `goal.md` beside it.
 *
 * Teammates as a release packs it, npm-installed outside this workspace, `teammates start` on a clone of the
 * scratch GitHub repository `GOAL_PR_REPO` names, with its plugins packed and added by its own commands:
 * the reviewer, `coder-plugin/`, the scripted coding agent, and in one leg `second-reviewer-plugin/`.
 * `GOAL_REHEARSAL=1` runs it against a scripted GitHub, polled each minute: it shows the check can pass and
 * fail, and is never the verdict.
 *
 * Run: GOAL_PR_REPO=owner/name GITHUB_TOKEN=<token> AI_GATEWAY_API_KEY=<key> \
 *        pnpm tsx goals/workstream-kit/reviewer-plugin-from-an-install/run.mts
 */
import { execFileSync, spawnSync } from "node:child_process";
import { randomBytes, randomInt } from "node:crypto";
import { cpSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { createClient } from "@flow-state-dev/client";
import { taskActionName, taskListViewRef } from "@flow-state-dev/orchestration/inbox";
import { createWorkforceClient } from "@flow-state-dev/workforce/browser";
import { WORKSTREAM_PROGRESS_PATTERN, type WorkstreamProgress } from "@flow-state-dev/workstreams";
import { goal, here, type LegContext } from "../../lib/goal.mts";
import { assertPatched, describePatches, loadFixture, modulePatchEnv, repoPath, sleep, stopProcessGroup, type ModulePatch } from "../../lib/index.mts";
import { installPackedRelease, installedNotLinked } from "../../lib/packed-install.mts";
import { patientFetch } from "../../lib/patient-fetch.mts";
import { onTerminal } from "../../lib/terminal.mts";
import { installedTeammatesBin, serveTeammatesFolder, teammatesFolder } from "../../teammates-lab/lab.mts";
import { scriptedGitHub } from "../pull-request-reviewed-to-merge/scripted-github.mts";

const fixture = loadFixture<{ filer: string; coder: string; path: string; lines: string[]; defect: number; comment: string; second: { path: string; lines: string[]; defect: number } }>(import.meta.url, `${process.env.GOAL_INPUT ?? "input"}.json`);
const REHEARSAL = process.env.GOAL_REHEARSAL === "1";
/** How long one step that waits on a poll may take: a real poll runs each five minutes. */
const STEP_MS = REHEARSAL ? 5 * 60_000 : 25 * 60_000;
/** Longer than two polls: what an absence is watched for. */
const QUIET_MS = REHEARSAL ? 130_000 : 11 * 60_000;
const USER = "alice";
const BOARD = "tasks";
const REVIEWER = repoPath("plugins", "pull-request-reviewer");
const CODER = here(import.meta.url, "coder-plugin");
const SECOND = here(import.meta.url, "second-reviewer-plugin");

const WORKFORCE = "node_modules/@flow-state-dev/workforce/dist";
/** A rehearsal's poll runs each minute; nothing else of Teammates changes. */
const MINUTE_POLL: ModulePatch[] = [
  { module: `${WORKFORCE}/routines/keys.js`, from: "ROUTINE_CADENCES = \\[5,", to: "ROUTINE_CADENCES = [1, 5," },
  { module: `${WORKFORCE}/routines/routines-options.js`, from: "everyMinutes \\?\\? 5", to: "everyMinutes ?? 1" },
];
/** The review is posted and put on record, and no screen is told that it is the app's. */
const UNRECOGNISED: ModulePatch = {
  module: `${WORKFORCE}/subscriptions/app-reviews.js`,
  from: "return users\\.has\\(entry\\.userId\\) && entry\\.hearsClose === true \\? \\{ appReview: true \\} : \\{\\};",
  to: "return {};",
};

type Json = Record<string, any>;
interface Lab {
  /** File the task that writes the fixture's file, and the second reviewer's when it is there. Its id, and the title of the pull request it opens. */
  file: () => Promise<{ task: string; title: string }>;
  steers: (task: string) => Promise<Json[]>;
  /** The workstream of pull request `n`, as its progress reads now. */
  workstream: (n: number) => Promise<WorkstreamProgress | undefined>;
  log: () => string;
}
interface Shared {
  github: (method: string, path: string, body?: unknown) => Promise<any>;
  login: string;
  /** Install Teammates in a folder of its own, a clone of the repository, and start it. */
  serve: (name: string, options: { reviewer: boolean; second?: boolean; keys: boolean }) => Promise<Lab>;
}

const drops: string[] = [];
const patient = patientFetch((what) => {
  drops.push(what);
  console.error(`  asked again: ${new Date().toISOString()} ${what}`);
});

/** Whether a variable holds a model provider's key. */
const modelKey = (name: string) => /_API_KEY$/.test(name) && !/^(LINEAR|CURSOR|CODEX)_/.test(name);

async function setup(ctx: LegContext): Promise<Shared> {
  const { scratch, defer, say, control } = ctx;
  const major = Number(process.versions.node.split(".")[0]);
  if (major < 24) throw new Error(`blocked: packed Teammates needs Node 24; this is ${process.versions.node}`);
  if (!Object.entries(process.env).some(([name, value]) => modelKey(name) && value)) throw new Error("blocked: no model provider's key is set, and the review is a real model's (AI_GATEWAY_API_KEY, OPENAI_API_KEY or ANTHROPIC_API_KEY)");

  // ── GitHub, as the one account ──
  const rehearsed = REHEARSAL ? await scriptedGitHub(join(scratch, "github"), [], { "README.md": "# App\n", ".gitignore": ".flow-state/\n" }) : undefined;
  if (rehearsed !== undefined) defer(() => rehearsed.close());
  const repo = rehearsed?.repo ?? process.env.GOAL_PR_REPO ?? "";
  if (repo === "") throw new Error("blocked: GOAL_PR_REPO names no scratch repository (GOAL_REHEARSAL=1 runs against a scripted GitHub, which proves nothing about the product on GitHub)");
  const api = rehearsed?.api ?? "https://api.github.com";
  const token = rehearsed?.operatorToken ?? process.env.GITHUB_TOKEN ?? "";
  if (token === "") throw new Error("blocked: GITHUB_TOKEN is unset");
  const github: Shared["github"] = async (method, path, body) => {
    const res = await patient(`${api}${path.startsWith("/") ? path : `/repos/${repo}/${path}`}`, {
      method,
      headers: { authorization: `Bearer ${token}`, accept: "application/vnd.github+json", "x-github-api-version": "2022-11-28" },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    if (!res.ok) throw new Error(`GitHub ${method} ${path} answered ${res.status}: ${(await res.text()).slice(0, 200)}`);
    return res.json();
  };
  const { login } = await github("GET", "/user").catch((error: Error) => {
    throw new Error(`blocked: ${error.message}`);
  });
  const { permission } = await github("GET", `collaborators/${login}/permission`);
  if (permission !== "admin" && permission !== "write") throw new Error(`blocked: ${login} has ${permission} on ${repo}, and it opens the pull requests`);

  // ── the packed release, and the plugins its own command packs ──
  const project = process.env.GOAL_PROJECT ?? installPackedRelease(scratch).project;
  // The install blocked this process for minutes; let it see the connections closed meanwhile.
  await sleep(500);
  const linked = installedNotLinked(project);
  if (linked.length > 0) throw new Error(`the install is linked to this workspace: ${linked.join("; ")}`);
  const bin = installedTeammatesBin(project);
  const pack = (dir: string) => {
    // From a copy: packing builds the plugin's bundle beside its source.
    const copy = join(scratch, "plugins", dir.split("/").at(-1)!);
    cpSync(dir, copy, { recursive: true });
    const packed = spawnSync(process.execPath, [bin, "pack", copy, "--out", join(scratch, "packed")], { encoding: "utf8" });
    const file = /^Packed .*: (.+\.fsd-plugin)$/m.exec(packed.stdout)?.[1];
    if (packed.status !== 0 || file === undefined) throw new Error(`setup: teammates pack ${dir} exited ${packed.status}: ${packed.stdout}${packed.stderr}`);
    return file;
  };
  const plugins = { reviewer: pack(REVIEWER), coder: pack(CODER), second: pack(SECOND) };

  // ── the machine: signed in to git as the one account ──
  const home = join(scratch, "home");
  mkdirSync(home, { recursive: true });
  writeFileSync(
    join(home, ".gitconfig"),
    rehearsed?.gitconfig ?? `[user]\n\tname = ${login}\n\temail = ${login}@users.noreply.github.com\n[credential "https://github.com"]\n\thelper = "!f() { test \\"$1\\" = get && echo username=x-access-token && echo password=$GITHUB_TOKEN; }; f"\n`,
  );
  const patches = [...(REHEARSAL ? MINUTE_POLL : []), ...(control === "unrecognised" ? [UNRECOGNISED] : [])];
  if (patches.length > 0) say(describePatches(patches, project));
  const redirect = join(scratch, "github-api.mjs");
  writeFileSync(redirect, `const real = globalThis.fetch;\nglobalThis.fetch = (input, init) => real(typeof input === "string" ? input.replace("https://api.github.com", ${JSON.stringify(api)}) : input, init);\n`);

  const tokens: string[] = [];
  if (!REHEARSAL)
    defer(async () => {
      // A repository that outlives the run: close what it opened.
      for (const pr of (await github("GET", "pulls?state=open&per_page=100")) as Json[]) if (tokens.some((each) => pr.title === `goal ${each}`)) await github("PATCH", `pulls/${pr.number}`, { state: "closed" });
    });

  const serve: Shared["serve"] = async (name, { reviewer, second = false, keys }) => {
    const dir = join(scratch, name);
    const workdir = join(dir, "app");
    mkdirSync(dir, { recursive: true });
    const base: Record<string, string> = {
      HOME: home, GITHUB_TOKEN: token, GH_TOKEN: "", TEAMMATES_USER: USER,
      ...(rehearsed === undefined ? {} : { GIT_CONFIG_COUNT: "0", PATH: `${rehearsed.bin}:${process.env.PATH ?? ""}` }),
      ...(keys ? {} : Object.fromEntries(Object.keys(process.env).filter(modelKey).map((key) => [key, ""]))),
    };
    execFileSync("git", ["clone", "-q", rehearsed?.remote ?? `https://github.com/${repo}.git`, workdir], { env: { ...process.env, ...base }, stdio: "pipe" });
    const env = teammatesFolder(workdir, home, base, bin);
    for (const file of [plugins.coder, ...(reviewer ? [plugins.reviewer] : []), ...(second ? [plugins.second] : [])]) {
      const added = await onTerminal([process.execPath, bin, "add", file], { cwd: workdir, env });
      if (added.code !== 0 || !added.output.includes("Added ")) throw new Error(`setup: teammates add ${file} exited ${added.code}: ${added.output.slice(-2000)}`);
    }
    const mark = join(dir, "patched.txt");
    const patched = patches.length > 0 ? modulePatchEnv(patches, project, mark) : {};
    const nodeOptions = [patched.NODE_OPTIONS ?? process.env.NODE_OPTIONS ?? "", ...(REHEARSAL ? [`--import ${pathToFileURL(redirect).href}`] : [])].join(" ").trim();
    const lab = await serveTeammatesFolder({ workdir, env: { ...env, ...patched, ...(nodeOptions === "" ? {} : { NODE_OPTIONS: nodeOptions }) }, port: 46_000 + randomInt(0, 9_000), bin, log: join(dir, "server.log") });
    defer(() => stopProcessGroup(lab.child));
    if (lab.exited !== undefined) throw new Error(`setup: teammates start exited (${lab.exited}); log tail:\n${lab.log().slice(-3000)}`);
    if (patches.length > 0) assertPatched(patches, project, mark);
    say(`teammates start on ${lab.origin} in ${workdir}, ${repo}${reviewer ? "" : ", no reviewer plugin"}${second ? ", a second reviewer" : ""}${keys ? "" : ", no model key"}`);

    const alice = createClient({ userId: USER, baseUrl: lab.origin, fetcher: patient });
    const conversation = await createWorkforceClient(alice).ensureWorkerSession({ worker: fixture.filer });
    const flow = conversation.flowId ?? conversation.flowKind;
    const act = async (action: Parameters<typeof taskActionName>[0], input: unknown): Promise<any> => {
      const sent = await alice.flow(flow).send(taskActionName(action, BOARD), input as never, { sessionId: conversation.id });
      const ended = (await sent.wait()) as { id?: string };
      const found = (await alice.sessions.requests(conversation.id, { limit: 50, includeResultOutput: true })).find((request) => request.id === ended.id);
      return found?.result?.output ?? { error: found?.result?.error ?? "no output" };
    };
    return {
      log: lab.log,
      file: async () => {
        const mine = randomBytes(4).toString("hex");
        tokens.push(mine);
        const spec = Buffer.from(JSON.stringify({ token: mine, repo, files: [fixture, ...(second ? [fixture.second] : [])].map(({ path, lines }) => ({ path, lines })) })).toString("base64");
        const filed = await act("createTask", { assignee: fixture.coder, title: `Add ${fixture.path}`, goal: `Add the file this spells out. [[goal ${spec}]]` });
        if (filed?.ok !== true) throw new Error(`setup: createTask refused: ${JSON.stringify(filed)}`);
        return { task: filed.taskId as string, title: `goal ${mine}` };
      },
      steers: async (id) => {
        const listed = ((await alice.view(taskListViewRef(flow, BOARD), {}, { sessionId: conversation.id })).value as Json[]).find((each) => each.id === id);
        if (listed === undefined) throw new Error(`the board lists no task ${id}`);
        return ((await act("getTask", { id }))?.task?.steers ?? []) as Json[];
      },
      workstream: async (n) => {
        const res = await patient(`${lab.origin}/api/flows/resources/org/${encodeURIComponent(WORKSTREAM_PROGRESS_PATTERN)}/entries?limit=100`);
        if (res.status === 404 && !reviewer) return undefined;
        if (!res.ok) throw new Error(`the workstreams' progress answered ${res.status}: ${(await res.text()).slice(0, 200)}`);
        return ((await res.json()) as { items: Array<{ value: WorkstreamProgress }> }).items.map((item) => item.value).find((entry) => entry.key.endsWith(`/${n}`) || entry.key.endsWith(`#${n}`));
      },
    };
  };
  return { github, login, serve };
}

type Leg = LegContext & Shared;
const FIRST_PARTY = "the pull-request-reviewer plugin";
const ALSO = "the goal-second-reviewer plugin";
/** How the review of `sha` starts, as Teammates writes it. */
const reviewOf = (sha: string) => `Review of ${sha.slice(0, 7)} by `;
/** Whether `body` is the one review of `sha`, naming every reviewer there is and no other. Plugins load in the order their folders are listed, so either name may come first. */
const byAll = (body: string, sha: string, both: boolean) =>
  (both ? [`${FIRST_PARTY} and ${ALSO}`, `${ALSO} and ${FIRST_PARTY}`] : [FIRST_PARTY]).some((names) => body.startsWith(`${reviewOf(sha)}${names}.`));
/** The pull request titled `title`, once the coding task opened it. */
async function opened({ github, until }: Leg, lab: Lab, title: string): Promise<Json> {
  const found = await until(async () => ((await github("GET", "pulls?state=all&per_page=100")) as Json[]).find((pr) => pr.title === title), (pr) => pr !== undefined, { ms: STEP_MS, every: 3_000 });
  if (found === undefined) throw new Error(`no pull request titled "${title}" was opened; log tail:\n${lab.log().slice(-3000)}`);
  return found;
}

/** Legs a and c: each head gets one review, by the reviewer or by it and the second (`both`), and the task fixes what the first one names. */
async function reviewed(ctx: Leg, name: string, both: boolean): Promise<void> {
  const { github, login, serve, until, check, equal, over, evidence, control } = ctx;
  const lab = await serve(name, { reviewer: control !== "plugin-off", second: both, keys: true });
  const { task, title } = await lab.file();
  const { number: n, head, user } = await opened(ctx, lab, title);
  const first = head.sha as string;
  // Posted before the review is heard, and worded as a finding: a poll that brings the review brings this too.
  const comment = `- P0 \`${fixture.path}:1\`: ${fixture.comment}`;
  await github("POST", `issues/${n}/comments`, { body: comment });
  const reviews = async (): Promise<Json[]> => github("GET", `pulls/${n}/reviews?per_page=100`);
  const on = async (sha: string) => (await reviews()).filter((review) => review.commit_id === sha);
  const isOurs = (review: Json, sha: string) => review.state === "COMMENTED" && review.user.login === login && user.login === login && byAll(String(review.body), sha, both);

  // One real model call; no poll is waited on. A question instead of a review is this check's failure, so it isn't waited out.
  await until(async () => (await on(first)).length > 0 || ((await lab.workstream(n))?.question ?? null) !== null, (done) => done, { ms: control === "plugin-off" ? QUIET_MS : STEP_MS, every: 3_000 });
  const got = await on(first);
  if (!check("review-on-head-1", got.length === 1 && isOurs(got[0]!, first), `GitHub holds ${JSON.stringify(got.map((r) => [r.user.login, r.state, String(r.body).slice(0, 200)]))} on ${first.slice(0, 7)}; the workstream reads ${JSON.stringify(await lab.workstream(n))}`)) return;
  const body = String(got[0]!.body);
  // With one reviewer the first line says whose a finding is; with two, each finding does.
  const named = (at: { path: string; defect: number }, by: string) => body.includes(`\`${at.path}:${at.defect}\`${both ? ` (${by})` : ""}:`);
  const names = check("names-the-defect", named(fixture, FIRST_PARTY), `the first review doesn't name ${fixture.path}:${fixture.defect}:\n${body}`);
  if (both) check("names-the-second-defect", named(fixture.second, ALSO), `the first review doesn't name ${fixture.second.path}:${fixture.second.defect} as the second reviewer's:\n${body}`);

  // The coder deletes only the lines it is told of, so a second head is the review's words at work.
  const carrying = async (text: string) => (await lab.steers(task)).filter((steer) => String(steer.message).includes(text)).length;
  await until(() => carrying(reviewOf(first)), (count) => count > 0, { ms: control === "unrecognised" ? QUIET_MS : STEP_MS, every: 5_000 });
  const woken = (await carrying(reviewOf(first))) > 0;
  const headNow = async () => (await github("GET", `pulls/${n}`)).head.sha as string;
  const second = await until(headNow, (sha) => sha !== first, { ms: woken ? STEP_MS : 5_000, every: 3_000 });
  if (check("fix-pushed", second !== first, `the task pushed nothing after the review; it was sent ${JSON.stringify((await lab.steers(task)).map((s) => String(s.message).slice(0, 200)))}`)) {
    await until(() => on(second), (all) => all.length > 0, { ms: STEP_MS, every: 3_000 });
    const again = await on(second);
    check("review-on-head-2", again.length === 1 && isOurs(again[0]!, second), `GitHub holds ${JSON.stringify(again.map((r) => [r.user.login, r.state, String(r.body).slice(0, 200)]))} on ${second.slice(0, 7)}`);
  }
  // Two more polls: a second wake, or the comment heard late, would have come by then.
  await sleep(QUIET_MS);
  equal("wakes-the-task-once", await carrying(reviewOf(first)), 1, "steers that carry the first head's review");
  if (woken) {
    const steers = over("the task's steers", await lab.steers(task));
    equal("comment-unheard", steers.filter((steer) => String(steer.message).includes(fixture.comment)).length, 0, "steers that carry the account's own comment");
  }
  equal("one-review-a-head", (await on(first)).length, 1, `reviews on ${first.slice(0, 7)} at the end`);
  evidence(`#${n} by ${login}: ${(await reviews()).map((r) => `${String(r.commit_id).slice(0, 7)} ${r.state}`).join(", ")}; the first ${names ? "named" : "missed"} ${fixture.path}:${fixture.defect}; ${drops.length} reads asked again`);
  evidence(`the first review:\n${body.replace(/^/gm, "    ")}`);
}

await goal("workstream-kit › a reviewer plugin, from an install", { model: "the install's default", issue: "FIX-3353" })
  .control("plugin-off", { mustFail: ["a:review-on-head-1"], legs: ["a"] })
  .control("unrecognised", { mustFail: ["a:wakes-the-task-once"], alsoRed: ["a:fix-pushed"], legs: ["a"] })
  .setup(setup)
  .leg("a", "each head gets one review, and the task fixes what the first one names", (ctx: Leg) => reviewed(ctx, "a", false))
  .leg("b", "with no model key, no review is posted, the head isn't counted, and the question says why", async (ctx: Leg) => {
    const { github, serve, until, check, equal, evidence } = ctx;
    const lab = await serve("b", { reviewer: true, keys: false });
    const { title } = await lab.file();
    const { number: n, head } = await opened(ctx, lab, title);
    const asked = await until(() => lab.workstream(n), (entry) => (entry?.question ?? null) !== null, { ms: STEP_MS, every: 2_000 });
    const question = JSON.stringify(asked?.question ?? null);
    check("asks-with-the-reason", question.includes(`couldn't review head ${String(head.sha).slice(0, 7)}`) && /key|credential/i.test(question), `the user is asked ${question}`);
    equal("not-counted", asked?.milestone, "reviewed", "the milestone the workstream still waits to pass");
    equal("nothing-posted", ((await github("GET", `pulls/${n}/reviews?per_page=100`)) as Json[]).length, 0, "reviews on the pull request");
    evidence(`#${n}: ${question}`);
  })
  .leg("c", "with a second reviewer plugin each head still gets one review, which says who found what", (ctx: Leg) => reviewed(ctx, "c", true))
  .run();
