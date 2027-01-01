/**
 * The host the pull request goals serve (`workstation.mts` starts it): Workstation's own
 * `openWorkstation` on its own team, its GitHub at the scripted one, with two scripted parts.
 *
 * - **The harness**, `goal-coder`, commits, pushes and runs `gh pr create` itself, as the coding
 *   agents' account. A task whose goal says `[[goal again <branch>]]` runs it for that branch, which
 *   already has a pull request, so GitHub answers with that one.
 * - **The model**, which answers every call the same way and writes each to `GOAL_MODEL_LOG`.
 *
 * Requests are taken as the user their `x-user` header names, or, with `GOAL_PAGES` (a built pages
 * folder to serve too), all as the owner: a browser sends no such header.
 */
import { execFileSync, spawnSync } from "node:child_process";
import { appendFileSync, mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { handler } from "@flow-state-dev/core";
import { gitHubAccountEnv, harnessItemProvenance, harnessRunHandleSchema, harnessRunInputSchema, openHarnessToolItem, recordPullRequests, settleHarnessToolItem } from "@flow-state-dev/core/harness";
import type { Harness, HarnessFeeds } from "@flow-state-dev/core/harness";
import type { ModelResolver } from "@flow-state-dev/core/types";
import { serve } from "@flow-state-dev/node";
import * as contractModule from "../../../labs/test-support/contract.ts";
import { openWorkstation } from "../../../packages/workstation/host.mts";
import { signedInUser } from "../../workstation-lab/lab.mts";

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
          const [, plan, word] = /\[\[goal (opens|again) (\S+)\]\]/.exec(input.prompt) ?? [];
          if (plan === undefined || word === undefined) throw new Error("goal-coder: the prompt names no plan");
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
            const branch = plan === "opens" ? git("rev-parse", "--abbrev-ref", "HEAD") : word;
            // The call and its output are items of the run, as a harness's shell tool makes them.
            const command = `gh pr create --repo ${REPO} --head ${branch} --base main --title 'goal ${word}' --body 'Opened by a goal check.'`;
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

const scripted = scriptedModels({}, () => ({ text: "ok" }));
const modelResolver = ((model: string, block?: string) => {
  appendFileSync(need("GOAL_MODEL_LOG"), `${JSON.stringify({ model, block })}\n`);
  return scripted(model, block);
}) as ModelResolver;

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
});
const handle = await serve(state, { port: Number(need("GOAL_PORT")), host: "127.0.0.1", ...(pages === "" ? {} : { staticDir: pages, devtoolConfig: { userId: need("GOAL_OWNER") } }), handleSignals: true, shutdownGraceMs: 200 });
console.log(`ready on ${handle.port}`);
