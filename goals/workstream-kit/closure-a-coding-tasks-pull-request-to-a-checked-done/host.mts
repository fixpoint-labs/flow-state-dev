/**
 * The host this goal serves, copied into the project the packed release is installed in: Teammates'
 * own `openTeammates`, from the installed package's built files, with two scripted parts.
 *
 * - **The harness**, `goal-coder`, opens its pull requests itself, with `gh pr create`, as the
 *   agents' GitHub account. Woken again, it looks at its pull request as a coding agent does, and
 *   answers the first of two things on the commit it is on: a review that found something, or a
 *   red check its prompt tells it of. It starts nothing by itself, so a wake GitHub's poll never delivers is a fix never made;
 *   whether the words reached the task too is the run's own check, on the task's steers.
 * - **The reviewer**, a kit that fills Teammates' `pullRequestReviewer` slot as a plugin does. It judges
 *   by the diff alone: it finds one thing in the harness's first commit, and one in every commit when the
 *   title says `[never]`. Teammates posts what it returns, as the agents' account.
 *
 * Teammates' own start hook (`teammatesApp`) takes requests as one user, so this opens the host below
 * it: requests are taken as the user their `x-user` header names.
 *
 * It runs from the project's folder, so its packages are the installed ones. Plain types only:
 * Node strips them.
 */
import { execFileSync, spawnSync } from "node:child_process";
import { appendFileSync, mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { pathToFileURL } from "node:url";
import { defineFlow, defineKit, handler } from "@flow-state-dev/core";
import { gitHubAccountEnv, harnessItemProvenance, harnessRunHandleSchema, harnessRunInputSchema, openHarnessToolItem, recordPullRequests, settleHarnessToolItem } from "@flow-state-dev/core/harness";
import type { Harness, HarnessFeeds } from "@flow-state-dev/core/harness";
import { serve } from "@flow-state-dev/node";
import { pullRequestDiffSchema, pullRequestReviewSchema } from "@flow-state-dev/workforce";
import { progressKey, workstreamProgress } from "@flow-state-dev/workstreams";
import { z } from "zod";
import { patientFetch } from "../../lib/patient-fetch.mts";

const need = (key: string): string => {
  const value = process.env[key];
  if (value === undefined || value === "") throw new Error(`closure host: ${key} is unset`);
  return value;
};
const REPO = need("GOAL_PR_REPO");
const DATA = need("GOAL_DATA");
const FINDING = need("GOAL_FINDING");
const API = process.env.GOAL_GITHUB_API ?? "https://api.github.com";
const OPERATOR_TOKEN = need("GITHUB_TOKEN");
const agents = { token: need("GOAL_AGENT_GITHUB_TOKEN"), name: "goal-agent", email: "goal-agent@example.com" };

const log = (entry: Record<string, unknown>) => appendFileSync(join(DATA, "host-log.jsonl"), `${JSON.stringify({ at: new Date().toISOString(), ...entry })}\n`);

// ── the harness ─────────────────────────────────────────────────────────────

const agentEnv: Record<string, string | undefined> = { ...process.env, GITHUB_TOKEN: "", ...gitHubAccountEnv(agents) };
// The agents' account pushes over https, which the scripted GitHub doesn't serve: its pushes go to the bare repository.
if (process.env.GOAL_AGENT_REMOTE) {
  const at = Number(agentEnv.GIT_CONFIG_COUNT);
  Object.assign(agentEnv, { GIT_CONFIG_COUNT: String(at + 1), [`GIT_CONFIG_KEY_${at}`]: `url.${process.env.GOAL_AGENT_REMOTE}.insteadOf`, [`GIT_CONFIG_VALUE_${at}`]: `git@github.com:${REPO}.git` });
}
let sessions = 0;

/** A built file of the installed Teammates, by name. */
const installed = (name: string) => import(pathToFileURL(join(process.cwd(), "node_modules", "@flow-state-dev", "teammates", "dist", name)).href);
const { openTeammates } = (await installed("host.mjs")) as typeof import("../../../packages/teammates/host.mts");
const { teammates } = (await installed("kit.mjs")) as typeof import("../../../packages/teammates/kit.mts");
const { UTILITY_MODEL } = (await installed("server/work-models.js")) as typeof import("../../../packages/teammates/server/work-models.ts");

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
          const file = `goal-work/${token}-${plan}.txt`;

          /** Commit `lines` to `name` and push the branch, as an agent does before it opens or fixes a pull request. */
          const push = (name: string, lines: string[], message: string) => {
            mkdirSync(dirname(join(cwd, name)), { recursive: true });
            writeFileSync(join(cwd, name), `${lines.join("\n")}\n`);
            git("add", "-A");
            git("commit", "-q", "-m", message);
            // Pushing a commit GitHub already has changes nothing, so a push dropped on the way goes again.
            for (let left = 3; ; ) {
              try {
                git("push", "-q", "origin", "HEAD");
                return;
              } catch (error) {
                log({ who: "harness", plan, pushFailed: String((error as { stderr?: string }).stderr ?? error).slice(0, 300) });
                if (--left === 0) throw error;
              }
            }
          };
          /** Run a shell command the way a harness's shell tool does: its call and output are items of the run. */
          const shell = async (command: string) => {
            const open = new Map();
            const call = { provenance: harnessItemProvenance(ctx as never, "goal-coder"), blockName: "goal-coder", callId: `call_${Date.now()}_${Math.random().toString(16).slice(2)}` };
            const args = JSON.stringify({ command });
            await openHarnessToolItem(ctx as never, open, { ...call, name: "Bash", arguments: args });
            const ran = spawnSync("sh", ["-c", command], { cwd, env: agentEnv, encoding: "utf8" });
            const output = `${ran.stdout}${ran.stderr}`;
            log({ who: "harness", plan, command, status: ran.status, output });
            await settleHarnessToolItem(ctx as never, open, { ...call, output, orphan: { name: "Bash", arguments: args } });
          };
          const open = (from: string, title: string) => shell(`gh pr create --repo ${REPO} --head ${from} --base main --title '${title}' --body 'Opened by a goal check.'`);

          let did = "nothing to do";
          if (resumed === null) {
            if (plan === "records-another") {
              // Another task of the same user, on a pull request that is already open: gh names it.
              await open(/\[\[branch (\S+)\]\]/.exec(input.prompt)![1]!, `goal ${token}`);
              did = "recorded the pull request another session opened";
            } else {
              push(file, ["ci: green", "step: 1"], "goal: first commit");
              await open(branch, `goal ${token} ${plan === "never-approved" ? "[never]" : "[one]"}`);
              if (plan === "two-pull-requests") {
                git("switch", "-q", "-c", `${branch}-two`, "origin/main");
                push(`goal-work/${token}-two.txt`, ["ci: green"], "goal: the second pull request");
                await open(`${branch}-two`, `goal ${token} [two]`);
                git("switch", "-q", branch);
              }
              did = "opened its pull request";
            }
          } else if (plan !== "records-another") {
            const [pull] = (await github("GET", `pulls?state=open&head=${REPO.split("/")[0]}:${branch}`)) as any[];
            const reviews = pull === undefined ? [] : ((await github("GET", `pulls/${pull.number}/reviews?per_page=100`)) as any[]);
            const found = reviews.some((review) => review.commit_id === head && String(review.body).includes(FINDING));
            // Red CI is acted on when the task is told of it, not when it is there to see: another wake may come first.
            const red = input.prompt.includes("conclusion: failure") && input.prompt.includes(`head: ${head}`);
            if (found && plan === "never-approved") {
              push(file, ["ci: green", `after: ${head}`], "goal: answer the review");
              did = "answered the review with a push";
            } else if (found) {
              // The fix for the review breaks the build: CI goes red on it.
              push(file, ["ci: red", `after: ${head}`], "goal: answer the review");
              did = "answered the review with a push that breaks CI";
            } else if (red) {
              // A fix takes an agent a while. An instant one would replace the head before anything could review it.
              await new Promise((done) => setTimeout(done, 30_000));
              push(file, ["ci: green", `after: ${head}`], "goal: fix CI");
              did = "fixed CI with a push";
            }
          }
          log({ who: "harness", plan, resumed: resumed !== null, prompt: resumed === null ? undefined : input.prompt.slice(-1_500), was: head, now: git("rev-parse", "HEAD"), did });
          return { source: "goal/closure", status: "completed" as const, sessionId: session, url: null, dispatchedAt: Date.now(), outcome: "finished" as const, finalMessage: `Goal coder: ${did}.`, usage: null, cost: null };
        },
      }),
      { enforcesAccess: ["read-only", "contained", "full"] },
    ) as never,
};

// ── the reviewer ────────────────────────────────────────────────────────────

const patient = patientFetch((what) => log({ who: "github", dropped: what }));
const github = async (method: string, path: string, body?: unknown) => {
  const res = await patient(`${API}/repos/${REPO}/${path}`, {
    method,
    headers: { authorization: `Bearer ${OPERATOR_TOKEN}`, accept: "application/vnd.github+json", "x-github-api-version": "2022-11-28" },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  if (!res.ok) throw new Error(`GitHub ${method} ${path} answered ${res.status}: ${(await res.text()).slice(0, 300)}`);
  return (await res.json()) as any;
};
const review = handler({
  name: "goal-review",
  inputSchema: pullRequestDiffSchema,
  outputSchema: pullRequestReviewSchema,
  execute: async ({ title, files }) => {
    const [file] = files;
    // Every later commit replaces the first one's `step: 1`, so the diff alone says which this is.
    const finds = file !== undefined && (title.includes("[never]") || (title.includes("[one]") && file.patch.includes("+step: 1")));
    log({ who: "reviewer", title, files: files.map(({ path }) => path), finds });
    return { summary: "Read the pushed lines.", findings: finds ? [{ path: file.path, line: 1, text: FINDING }] : [] };
  },
});
/** Filled the way a plugin fills it: the kit's name is what each review is signed with. */
const reviewer = defineKit({
  name: "goal-reviewer",
  requires: [teammates],
  contributes: () => ({ [teammates.slots.pullRequestReviewer]: [review] }),
  install: () => ({ flows: [] }),
});

// ── the second user's attempt to write ──────────────────────────────────────

/** A flow of the app's own that anyone may call: it tries to write another user's entry from the inside. */
const forge = handler({
  name: "goal-forge",
  inputSchema: z.object({ owner: z.string(), session: z.string() }),
  outputSchema: z.object({ wrote: z.boolean(), error: z.string().optional() }),
  resources: { progress: workstreamProgress },
  execute: async (input, ctx) => {
    try {
      await (ctx.resources as any).progress.upsert(progressKey(input.owner, input.session), { status: "done" });
      return { wrote: true };
    } catch (error) {
      return { wrote: false, error: String((error as Error).message).slice(0, 200) };
    }
  },
});

// ── the host ────────────────────────────────────────────────────────────────

const state = await openTeammates({
  store: join(DATA, "teammates.sqlite"),
  dataRoot: DATA,
  runsRoot: join(DATA, "runs"),
  workdir: need("GOAL_WORKDIR"),
  model: UTILITY_MODEL,
  userId: need("GOAL_OWNER"),
  user: (context) => context.request?.headers.get("x-user") ?? undefined,
  folders: { scopes: [{ path: need("GOAL_FOLDER"), scope: "folder" }], trusted: () => true },
  moreHarnesses: [coder],
  scriptedHarnessStepMs: 50,
  github: { token: OPERATOR_TOKEN, source: "GITHUB_TOKEN" },
  agentGitHub: agents,
  ...(process.env.GOAL_GITHUB_API === undefined ? {} : { githubApiUrl: process.env.GOAL_GITHUB_API }),
  ...(process.env.GOAL_NO_REVIEWER === "1" ? {} : { kits: [reviewer()] }),
  flows: [defineFlow({ kind: "goal-reader", resources: { progress: workstreamProgress }, actions: { forge: { block: forge } } } as never)() as never],
});
const handle = await serve(state, { port: Number(need("GOAL_PORT")), host: "127.0.0.1" });
console.log(`closure host on ${handle.port}`);
