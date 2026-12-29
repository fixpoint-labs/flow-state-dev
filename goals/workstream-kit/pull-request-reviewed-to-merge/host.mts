/**
 * The host this goal serves: Teammates' own `openTeammates` on its own team, its GitHub at the
 * scripted one, with two scripted parts.
 *
 * - **The harness**, `goal-coder`, opens its pull requests itself, with `gh pr create`, as the coding
 *   agents' account; no flow of ours opens one. Woken again, it looks at its pull request as a
 *   coding agent does, and answers the first of two things it finds on the commit it is on: a review
 *   that found something, or a red check. It starts nothing by itself, so a wake that never comes is a fix never
 *   made; that the words reached the task is the run's own check, on the task's steers.
 * - **The reviewer**, a kit that fills Teammates' `pullRequestReviewer` slot as a plugin does. It reads
 *   only the diff it is given: a file the harness pushed says which push it is, and how many of a pull
 *   request's pushes have something to fix. Teammates posts what it returns.
 *
 * Requests are taken as the user their `x-user` header names.
 */
import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { defineKit, handler } from "@flow-state-dev/core";
import { gitHubAccountEnv, harnessItemProvenance, harnessRunHandleSchema, harnessRunInputSchema, openHarnessToolItem, recordPullRequests, settleHarnessToolItem } from "@flow-state-dev/core/harness";
import type { Harness, HarnessFeeds } from "@flow-state-dev/core/harness";
import { serve } from "@flow-state-dev/node";
import { pullRequestDiffSchema, pullRequestReviewSchema } from "@flow-state-dev/workforce";
import { openTeammates } from "../../../packages/teammates/host.mts";
import { teammates } from "../../../packages/teammates/kit.mts";
import { UTILITY_MODEL } from "../../../packages/teammates/server/work-models.ts";
import { signedInUser } from "../../teammates-lab/lab.mts";

const need = (key: string): string => {
  const value = process.env[key];
  if (value === undefined || value === "") throw new Error(`goal host: ${key} is unset`);
  return value;
};
const REPO = need("GOAL_PR_REPO");
const DATA = need("GOAL_DATA");
const API = need("GOAL_GITHUB_API");
const FINDING = need("GOAL_FINDING");
/** The last push of each plan's pull request that the reviewer finds something in. */
const FAULTY_UNTIL: Record<string, number> = { "two-pull-requests": 1, "never-converges": 3 };
const OPERATOR_TOKEN = need("GITHUB_TOKEN");
const agents = { token: need("GOAL_AGENT_GITHUB_TOKEN"), name: "goal-agent", email: "goal-agent@example.com" };

const github = async (method: string, path: string, body?: unknown) => {
  const res = await fetch(`${API}/repos/${REPO}/${path}`, { method, headers: { authorization: `Bearer ${OPERATOR_TOKEN}` }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
  if (!res.ok) throw new Error(`GitHub ${method} ${path} answered ${res.status}: ${(await res.text()).slice(0, 300)}`);
  return (await res.json()) as any;
};

const agentEnv: Record<string, string | undefined> = { ...process.env, GITHUB_TOKEN: "", ...gitHubAccountEnv(agents) };
// The agents' account pushes over https, which the scripted GitHub doesn't serve: its pushes go to the bare repository.
if (process.env.GOAL_AGENT_REMOTE) {
  const at = Number(agentEnv.GIT_CONFIG_COUNT);
  Object.assign(agentEnv, { GIT_CONFIG_COUNT: String(at + 1), [`GIT_CONFIG_KEY_${at}`]: `url.${process.env.GOAL_AGENT_REMOTE}.insteadOf`, [`GIT_CONFIG_VALUE_${at}`]: `git@github.com:${REPO}.git` });
}
let sessions = 0;

const coder: Harness = {
  id: "goal-coder",
  label: "Goal coder",
  readiness: async () => ({ ready: true }),
  pass: [],
  agent: (feeds: HarnessFeeds) =>
    Object.assign(
      handler({
        name: "goal-coder",
        inputSchema: harnessRunInputSchema,
        outputSchema: harnessRunHandleSchema,
        execute: async (input, ctx) => {
          recordPullRequests(ctx as never);
          const cwd = await feeds.cwd(ctx as never);
          const resumed = await feeds.resume(ctx as never);
          const session = resumed ?? `goal_coder_${++sessions}`;
          await feeds.onSession(session, ctx as never);
          const git = (...args: string[]) => execFileSync("git", args, { cwd, env: agentEnv, encoding: "utf8", stdio: "pipe" }).trim();
          const [, plan, token] = /\[\[goal ([a-z-]+) ([0-9a-f]+)\]\]/.exec(input.prompt) ?? [];
          if (plan === undefined || token === undefined) throw new Error("goal-coder: the prompt names no plan");
          const branch = git("rev-parse", "--abbrev-ref", "HEAD");
          const head = git("rev-parse", "HEAD");

          /** Commit a file and push the branch, as an agent does before it opens or fixes a pull request. */
          const push = (name: string, line: string) => {
            const file = join(cwd, "goal-work", `${token}-${name}.txt`);
            mkdirSync(dirname(file), { recursive: true });
            const pushes = existsSync(file) ? Number(/^push (\d+)/.exec(readFileSync(file, "utf8"))![1]) : 0;
            writeFileSync(file, `push ${pushes + 1}, faulty until ${FAULTY_UNTIL[name] ?? 0}: ${line}\n`);
            git("add", "-A");
            git("commit", "-q", "-m", `goal: ${line}`);
            git("push", "-q", "origin", "HEAD");
          };
          /** `gh pr create` the way a harness's shell tool runs it: the call and its output are items of the run. */
          const open = async (from: string, title: string) => {
            const command = `gh pr create --repo ${REPO} --head ${from} --base main --title '${title}' --body 'Opened by a goal check.'`;
            const items = new Map();
            const call = { provenance: harnessItemProvenance(ctx as never, "goal-coder"), blockName: "goal-coder", callId: `call_${from}` };
            const args = JSON.stringify({ command });
            await openHarnessToolItem(ctx as never, items, { ...call, name: "Bash", arguments: args });
            const ran = spawnSync("sh", ["-c", command], { cwd, env: agentEnv, encoding: "utf8" });
            await settleHarnessToolItem(ctx as never, items, { ...call, output: `${ran.stdout}${ran.stderr}`, orphan: { name: "Bash", arguments: args } });
          };

          let did = "nothing to do";
          if (resumed === null) {
            push(plan, "the first commit");
            await open(branch, `goal ${token}`);
            if (plan === "two-pull-requests") {
              git("switch", "-q", "-c", `${branch}-two`, "origin/main");
              push("second", "the second pull request");
              await open(`${branch}-two`, `goal ${token} second`);
              git("switch", "-q", branch);
            }
            did = "opened its pull request";
          } else {
            const [pull] = (await github("GET", `pulls?state=open&head=${REPO.split("/")[0]}:${branch}`)) as any[];
            const reviews = pull === undefined ? [] : ((await github("GET", `pulls/${pull.number}/reviews?per_page=100`)) as any[]);
            const red = ((await github("GET", `commits/${head}/check-runs`)).check_runs as any[]).some((run) => run.conclusion === "failure");
            if (reviews.some((r) => r.commit_id === head && String(r.body).includes(FINDING))) {
              push(plan, `answer the review of ${head}`);
              did = "answered the review with a push";
            } else if (red) {
              push(plan, `fix the check on ${head}`);
              did = "fixed CI with a push";
            }
          }
          console.log(`goal-coder ${plan} ${resumed === null ? "started" : "resumed"} on ${head}: ${did}`);
          return { source: "goal/pull-request-reviewed-to-merge", status: "completed" as const, sessionId: session, url: null, dispatchedAt: Date.now(), outcome: "finished" as const, finalMessage: `Goal coder: ${did}.`, usage: null, cost: null };
        },
      }),
      { enforcesAccess: ["read-only", "contained", "full"] },
    ) as never,
};

const review = handler({
  name: "goal-review",
  inputSchema: pullRequestDiffSchema,
  outputSchema: pullRequestReviewSchema,
  execute: async ({ files }) => ({
    summary: "Read the pushed lines.",
    findings: files.flatMap(({ path, patch }) => {
      const [, push, faulty] = /^\+push (\d+), faulty until (\d+)/m.exec(patch) ?? [];
      return push !== undefined && Number(push) <= Number(faulty) ? [{ priority: "P1" as const, path, line: 1, text: FINDING }] : [];
    }),
  }),
});
/** Filled the way a plugin fills it: the kit's name is what the review is signed with. */
const reviewer = defineKit({
  name: "goal-reviewer",
  requires: [teammates],
  contributes: () => ({ [teammates.slots.pullRequestReviewer]: [review] }),
  install: () => ({ flows: [] }),
});

const state = await openTeammates({
  store: join(DATA, "teammates.sqlite"),
  dataRoot: DATA,
  runsRoot: join(DATA, "runs"),
  workdir: need("GOAL_WORKDIR"),
  model: UTILITY_MODEL,
  userId: need("GOAL_OWNER"),
  user: signedInUser,
  folders: { scopes: [{ path: need("GOAL_FOLDER"), scope: "folder" }], trusted: () => true },
  moreHarnesses: [coder],
  scriptedHarnessStepMs: 50,
  github: { token: OPERATOR_TOKEN, source: "GITHUB_TOKEN" },
  agentGitHub: agents,
  githubApiUrl: API,
  ...(process.env.GOAL_NO_WORKSTREAM === "1" ? {} : { kits: [reviewer()] }),
});
const handle = await serve(state, { port: Number(need("GOAL_PORT")), host: "127.0.0.1", handleSignals: true, shutdownGraceMs: 200 });
console.log(`ready on ${handle.port}`);
