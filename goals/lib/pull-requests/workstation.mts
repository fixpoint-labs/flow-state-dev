/**
 * Workstation's own host over a scripted GitHub (`../scripted-github.mts`), with a scripted coder that
 * opens pull requests itself: what a goal about pull requests and the tasks on them is set up with.
 * The one change to the host is its poll's interval: a minute, not five.
 */
import { execFileSync, spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { Client } from "@flow-state-dev/client";
import { codingBoardViewRef } from "@flow-state-dev/harness-manager/browser";
import { taskActionName } from "@flow-state-dev/orchestration/inbox";
import { createWorkforceClient } from "@flow-state-dev/workforce/browser";
import { signedInClient } from "../../workstation-lab/lab.mts";
import { here, type LegContext } from "../goal.mts";
import { assertPatched, freePort, intentFreeEnv, modulePatchEnv, REPO_ROOT, repoPath, stopProcessGroup, type ModulePatch } from "../index.mts";
import { scriptedGitHub } from "../scripted-github.mts";
import type { PlantedChange } from "./planted.mts";

/** Longer than two polls: what an absence is watched for. */
export const QUIET_MS = 130_000;
/** How long a step may take: a run, or a poll and the look it brings. */
export const STEP_MS = 4 * 60_000;
const BOARD = "tasks";

/** The host's poll runs each minute, not each five; nothing else of it changes. */
const MINUTE_POLL: ModulePatch[] = [
  { module: "packages/workforce/src/routines/keys.ts", from: "ROUTINE_CADENCES = \\[5,", to: "ROUTINE_CADENCES = [1, 5," },
  { module: "packages/workforce/src/routines/routines-options.ts", from: "everyMinutes \\?\\? 5", to: "everyMinutes ?? 1" },
];

type Json = Record<string, any>;
/** The words of a goal's tasks, and the workers they go between. */
export interface PullRequestFixture {
  filer: string;
  coder: string;
  owner: string;
  task: { title: string; goal: string };
}
export interface Filed {
  task: string;
  /** What the task's pull request title ends with. */
  word: string;
}

/** A model that plays the reviewer plugin, and the files its tasks change, by word. */
export interface Reviewed {
  /** The model the plugin runs on, or undefined to leave the plugin out. */
  readonly model: string | undefined;
  readonly changes: Readonly<Record<string, PlantedChange>>;
  /** Whether the teammates answer on that model too, and not with one scripted word. */
  readonly lead?: boolean;
}

export const word = () => randomBytes(4).toString("hex");

/**
 * Serve it under `scratch`, `patches` made to the host beside its poll. With `pages` (a built pages
 * folder) it serves those too, and takes every request as the owner. With `reviewed`, its tasks can open
 * a pull request with a planted fault, and the reviewer plugin reads it.
 */
export async function pullRequestHost({ scratch, defer, say, until }: LegContext, fixture: PullRequestFixture, { patches: more = [], pages, reviewed }: { patches?: readonly ModulePatch[]; pages?: string; reviewed?: Reviewed } = {}) {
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
  const gitEnv = { ...process.env, HOME: home, GIT_CONFIG_COUNT: "0", PATH: `${gh.bin}:${process.env.PATH ?? ""}` };
  execFileSync("git", ["clone", "-q", `https://github.com/${gh.repo}.git`, workdir], { env: gitEnv, stdio: "pipe" });

  const port = await freePort();
  const origin = `http://127.0.0.1:${port}`;
  const mark = join(scratch, "patched.txt");
  const modelLog = join(scratch, "models.jsonl");
  const changesFile = join(scratch, "changes.json");
  if (reviewed !== undefined) writeFileSync(changesFile, JSON.stringify(reviewed.changes));
  const patches = [...MINUTE_POLL, ...more];
  const env = intentFreeEnv(gitEnv, {
    GOAL_CONTROL: "", GOAL_PAGES: pages ?? "", GH_TOKEN: "",
    GITHUB_TOKEN: gh.operatorToken, GOAL_AGENT_GITHUB_TOKEN: gh.agentToken, GITHUB_REVIEWERS: gh.operator, GOAL_GITHUB_API: gh.api, GOAL_PR_REPO: gh.repo,
    GOAL_DATA: data, GOAL_WORKDIR: workdir, GOAL_FOLDER: folder, GOAL_PORT: String(port), GOAL_OWNER: fixture.owner, GOAL_MODEL_LOG: modelLog,
    GOAL_CHANGES: reviewed === undefined ? "" : changesFile, GOAL_REVIEWER: reviewed?.model ?? "", GOAL_LEAD: reviewed?.lead === true ? "real" : "",
    AI_GATEWAY_API_KEY: reviewed?.model === undefined ? "" : (process.env.AI_GATEWAY_API_KEY ?? ""), OPENAI_API_KEY: "", ANTHROPIC_API_KEY: "", OPENROUTER_API_KEY: "",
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
  const workforce = createWorkforceClient(alice);
  const main = await workforce.ensureWorkerSession({ worker: fixture.filer });
  const flow = main.flowId ?? main.flowKind;
  const act = async (action: Parameters<typeof taskActionName>[0], input: unknown, conversation = main.id): Promise<any> => {
    const sent = await alice.flow(flow).send(taskActionName(action, BOARD), input as never, { sessionId: conversation });
    const done = (await sent.wait()) as { id?: string };
    return (await alice.sessions.requests(conversation, { limit: 50, includeResultOutput: true })).find((request) => request.id === done.id)?.result?.output;
  };
  const task = async (id: string, conversation = main.id): Promise<Json> => ((await alice.view(codingBoardViewRef(), { sessionId: conversation })).value as Json[]).find((entry) => entry.id === id) ?? {};
  const file = async (plan: "opens" | "again" | "change" | "draft", about: string, conversation = main.id): Promise<Filed> => {
    const filed = await act("createTask", { assignee: fixture.coder, title: fixture.task.title, goal: `${fixture.task.goal} [[goal ${plan} ${about}]]` }, conversation);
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
    gh, checks, mergedAtOnce, alice: alice as Client, origin, main: main.id, file, task, entries,
    /** Another conversation with the same teammate. */
    converse: async (): Promise<string> => (await workforce.startSession(fixture.filer)).id,
    opens: () => file("opens", word()),
    cancel: (id: string, conversation?: string) => act("updateTask", { id, status: "cancelled" }, conversation),
    retry: (id: string, conversation?: string) => act("retryTask", { id }, conversation),
    /** The number of the pull request `filed` opened, once it's there. */
    pullOf: async (filed: Filed): Promise<number> => {
      const found = await until(() => gh.pulls().find((pr) => pr.title.endsWith(filed.word)), (pr) => pr !== undefined, { ms: STEP_MS, every: 1_000 });
      if (found === undefined) throw new Error(`no pull request "${filed.word}" was opened; host log tail:\n${log.slice(-2000)}`);
      return found.number;
    },
    /** How many times the scripted coder ran. */
    coderRuns: () => log.split(/^goal-coder /m).length - 1,
    /** How many times the scripted coder resolved a conflict. */
    resolved: () => log.split("goal-coder resolved a conflict").length - 1,
    modelCalls: (): Json[] => (existsSync(modelLog) ? readFileSync(modelLog, "utf8").trim().split("\n").filter(Boolean).map((line) => JSON.parse(line) as Json) : []),
  };
}
