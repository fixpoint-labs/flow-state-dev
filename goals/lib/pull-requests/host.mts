/**
 * The host the pull request goals serve (`workstation.mts` starts it): Workstation's own
 * `openWorkstation` on its own team, its GitHub at the scripted one, with two scripted parts.
 *
 * - **The harness**, `goal-coder`, commits, pushes and runs `gh pr create` itself, as the coding
 *   agents' account. A task whose goal says `[[goal again <branch>]]` runs it for that branch, which
 *   already has a pull request, so GitHub answers with that one. Woken by a conflict, it merges `main`
 *   in, keeps its own side and pushes. `GOAL_RESOLVE=commit` resolves it in an ordinary commit, for a
 *   machine whose `git` on `PATH` is a wrapper that can't read a merge's own changes for the harness.
 *   A task whose goal says `[[goal change <word>]]` (or `draft`) commits that word's file from
 *   `GOAL_CHANGES` as it says it, fault and all. Told of a review, it mends the fault only when the
 *   review names its line. For any other finding it pushes an empty commit: it looked, and there was nothing to change.
 * - **The model**, which answers every call the same way and writes each to `GOAL_MODEL_LOG`.
 *
 * With `GOAL_REVIEWER`, `plugins/pull-request-reviewer` is packed, added to a folder and loaded, as a
 * user adds it, and its own calls go to that model, which is real. With `GOAL_LEAD` too, so do the teammates' own, and the check on text from outside.
 *
 * Requests are taken as the user their `x-user` header names, or, with `GOAL_PAGES` (a built pages
 * folder to serve too), all as the owner: a browser sends no such header.
 */
import { execFileSync, spawnSync } from "node:child_process";
import { appendFileSync, cpSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { addPlugin, checkPlugin, grantTrust, packPlugin, pluginKits, readEnables } from "@flow-state-dev/app/host";
import { handler, type KitInstance } from "@flow-state-dev/core";
import { gitHubAccountEnv, harnessItemProvenance, harnessRunHandleSchema, harnessRunInputSchema, openHarnessToolItem, recordPullRequests, settleHarnessToolItem } from "@flow-state-dev/core/harness";
import type { Harness, HarnessFeeds } from "@flow-state-dev/core/harness";
import { createModelResolver } from "@flow-state-dev/core/models";
import type { ModelResolver } from "@flow-state-dev/core/types";
import { serve } from "@flow-state-dev/node";
import * as contractModule from "../../../labs/test-support/contract.ts";
import { openWorkstation } from "../../../packages/workstation/host.mts";
import { signedInUser } from "../../workstation-lab/lab.mts";
import { namesFault, type PlantedChange } from "./planted.mts";

// `contract.ts` sits under no `type: module` package, so tsx loads it as CommonJS: its functions
// are then on the default export, not named ones.
const { scriptedModels } = ((contractModule as { default?: typeof contractModule }).default ?? contractModule) as typeof contractModule;

const need = (key: string): string => {
  const value = process.env[key];
  if (value === undefined || value === "") throw new Error(`goal host: ${key} is unset`);
  return value;
};
const REPO = need("GOAL_PR_REPO");
const DATA = need("GOAL_DATA");
const agents = { token: need("GOAL_AGENT_GITHUB_TOKEN"), name: "goal-agent", email: "goal-agent@example.com" };
const changes = (): Record<string, PlantedChange> => JSON.parse(readFileSync(need("GOAL_CHANGES"), "utf8")) as Record<string, PlantedChange>;
const agentEnv = { ...process.env, GITHUB_TOKEN: "", ...gitHubAccountEnv(agents) };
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
          if (resumed !== null && input.prompt.includes("Check merge conflicts: failure")) {
            // As a coding agent does on reading it. The time is for a page to be read in before the fix.
            await new Promise((done) => setTimeout(done, 20_000));
            git("fetch", "-q", "origin", "main");
            if (process.env.GOAL_RESOLVE === "commit") {
              // `main`'s side of each file it also changed, and the task's own beside it: clean to merge, with no merge commit.
              for (const file of git("diff", "--name-only", "origin/main...HEAD").split("\n").filter((name) => !name.endsWith(".kept"))) {
                writeFileSync(join(cwd, `${file}.kept`), git("show", `HEAD:${file}`));
                git("checkout", "-q", "origin/main", "--", file);
              }
              git("add", "-A");
              git("commit", "-q", "-m", "goal: keep both sides");
            } else git("merge", "-q", "--no-edit", "-X", "ours", "origin/main");
            git("push", "-q", "origin", "HEAD");
            console.log("goal-coder resolved a conflict");
            return { source: "goal/pull-requests", status: "completed" as const, sessionId: session, url: null, dispatchedAt: Date.now(), outcome: "finished" as const, finalMessage: "Goal coder: merged main in and pushed.", usage: null, cost: null };
          }
          if (/Review of [0-9a-f]{7} by |what the last review of /.test(input.prompt) && existsSync(process.env.GOAL_CHANGES ?? "")) {
            // Woken, it goes by what it was told. A new task is told only where to read it.
            let review = input.prompt.slice(input.prompt.lastIndexOf("Review of "));
            let to = "HEAD";
            if (resumed === null) {
              const [, n] = /what the last review of https:\/\/github\.com\/\S+\/pull\/(\d+)/.exec(input.prompt) ?? [];
              const [, branch] = /git push \S+ HEAD:([^\s`]+)/.exec(input.prompt) ?? [];
              if (n === undefined || branch === undefined) throw new Error(`goal-coder: the prompt doesn't say which pull request: ${input.prompt}`);
              const res = await fetch(`${need("GOAL_GITHUB_API")}/repos/${REPO}/pulls/${n}/reviews`, { headers: { authorization: `Bearer ${agents.token}` } });
              review = ((await res.json()) as { body: string }[]).at(-1)!.body;
              to = `HEAD:${branch}`;
            }
            const change = Object.values(changes()).find(({ path }) => existsSync(join(cwd, path)));
            const file = change === undefined ? "" : join(cwd, change.path);
            const mends = change !== undefined && namesFault(review, change) && readFileSync(file, "utf8").includes(change.faulty);
            if (mends) {
              writeFileSync(file, readFileSync(file, "utf8").replace(change.faulty, change.fixed));
              git("add", "-A");
            }
            git("commit", "-q", ...(mends ? [] : ["--allow-empty"]), "-m", mends ? "goal: fix what the review found" : "goal: nothing to change");
            git("push", "-q", "origin", to);
            const did = mends ? "mended what the review named" : "found nothing to change";
            console.log(`goal-coder ${did}`);
            return { source: "goal/pull-requests", status: "completed" as const, sessionId: session, url: null, dispatchedAt: Date.now(), outcome: "finished" as const, finalMessage: `Goal coder: ${did}.`, usage: null, cost: null };
          }
          const [, plan, word] = /\[\[goal (opens|again|change|draft) (\S+)\]\]/.exec(input.prompt) ?? [];
          if (resumed === null && (plan === undefined || word === undefined)) throw new Error("goal-coder: the prompt names no plan");
          let did = "nothing to do";
          if (resumed === null) {
            if (plan === "opens") {
              const file = join(cwd, "goal-work", `${word}.txt`);
              mkdirSync(dirname(file), { recursive: true });
              writeFileSync(file, `${word}\n`);
              git("add", "-A");
              git("commit", "-q", "-m", `goal: ${word}`);
              git("push", "-q", "origin", "HEAD");
            }
            const change = plan === "change" || plan === "draft" ? changes()[word!] : undefined;
            if (change !== undefined) {
              mkdirSync(dirname(join(cwd, change.path)), { recursive: true });
              writeFileSync(join(cwd, change.path), change.text);
              git("add", "-A");
              git("commit", "-q", "-m", change.title);
              git("push", "-q", "origin", "HEAD");
            }
            const branch = plan !== "again" ? git("rev-parse", "--abbrev-ref", "HEAD") : word!;
            // The call and its output are items of the run, as a harness's shell tool makes them.
            const command = `gh pr create --repo ${REPO} --head ${branch} --base main --title '${change?.title ?? "goal"} ${word}' --body 'Opened by a goal check.'${plan === "draft" ? " --draft" : ""}`;
            const items = new Map();
            const call = { provenance: harnessItemProvenance(ctx as never, "goal-coder"), blockName: "goal-coder", callId: `call_${session}` };
            const args = JSON.stringify({ command });
            await openHarnessToolItem(ctx as never, items, { ...call, name: "Bash", arguments: args });
            const ran = spawnSync("sh", ["-c", command], { cwd, env: agentEnv, encoding: "utf8" });
            await settleHarnessToolItem(ctx as never, items, { ...call, output: `${ran.stdout}${ran.stderr}`, orphan: { name: "Bash", arguments: args } });
            did = `ran gh pr create for ${branch}`;
          }
          console.log(`goal-coder ${plan} ${word}: ${did}`);
          return { source: "goal/pull-requests", status: "completed" as const, sessionId: session, url: null, dispatchedAt: Date.now(), outcome: "finished" as const, finalMessage: `Goal coder: ${did}.`, usage: null, cost: null };
        },
      }),
      { enforcesAccess: ["read-only", "contained", "full"] },
    ) as never,
};

/** The plugin's name, its reviewer's, and so its generator's. */
const REVIEWER = "pull-request-reviewer";
const reviewerModel = process.env.GOAL_REVIEWER ?? "";
const real = createModelResolver();
const scripted = scriptedModels({}, () => ({ text: "ok" }));
const modelResolver = ((model: string, block?: string) => {
  appendFileSync(need("GOAL_MODEL_LOG"), `${JSON.stringify({ model, block })}\n`);
  return (block === REVIEWER || (block === "agent-answer" && process.env.GOAL_LEAD === "real")) && reviewerModel !== "" ? real(reviewerModel, block) : scripted(model, block);
}) as ModelResolver;
// The check on text from outside, too: without it, each text says that it couldn't be checked.
if (process.env.GOAL_LEAD === "real") Object.assign(modelResolver, { resolveEvaluationModel: real.resolveEvaluationModel });

/** The reviewer plugin as a user gets it: packed, added to a folder, and loaded from its bundle. */
async function reviewerPlugin(): Promise<KitInstance[]> {
  if (reviewerModel === "") return [];
  const root = join(DATA, "plugin");
  const scope = join(root, ".flow-state");
  mkdirSync(root, { recursive: true });
  execFileSync("git", ["init", "-q", root], { stdio: "pipe" });
  const source = join(root, REVIEWER);
  cpSync(resolve(import.meta.dirname, "../../../plugins", REVIEWER), source, { recursive: true });
  const packed = await packPlugin(source, join(root, "packed"));
  await grantTrust(root, []);
  const added = await addPlugin(packed.file, { workingRoot: root, scope: "folder", principals: "single", allow: () => true });
  if (!added.added) throw new Error(`goal host: the reviewer wasn't added: ${JSON.stringify(added)}`);
  const loaded = await pluginKits({ scopes: [{ path: scope, scope: "folder" }], trusted: (path) => path === scope, enables: readEnables, plugin: checkPlugin });
  return loaded.map(({ kit }) => kit({}) as KitInstance);
}

const pages = process.env.GOAL_PAGES ?? "";
const state = await openWorkstation({
  store: join(DATA, "workstation.sqlite"),
  dataRoot: DATA,
  runsRoot: join(DATA, "runs"),
  workdir: need("GOAL_WORKDIR"),
  model: "test/scripted",
  modelResolver,
  userId: need("GOAL_OWNER"),
  ...(pages === "" ? { user: signedInUser } : {}),
  folders: { scopes: [{ path: need("GOAL_FOLDER"), scope: "folder" }], trusted: () => true },
  moreHarnesses: [coder],
  scriptedHarnessStepMs: 50,
  github: { token: need("GITHUB_TOKEN"), source: "GITHUB_TOKEN" },
  agentGitHub: agents,
  githubApiUrl: need("GOAL_GITHUB_API"),
  kits: await reviewerPlugin(),
});
const handle = await serve(state, { port: Number(need("GOAL_PORT")), host: "127.0.0.1", ...(pages === "" ? {} : { staticDir: pages, devtoolConfig: { userId: need("GOAL_OWNER") } }), handleSignals: true, shutdownGraceMs: 200 });
console.log(`ready on ${handle.port}`);
