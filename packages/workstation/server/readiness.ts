/**
 * What `flow-state doctor` lists beyond the app kit's own lines (folder, trust, settings, keys): whether
 * coding is on, as `start` resolves it, each coding agent's sign-in, checked with the keys the `pass`
 * setting names, whether Researcher's web search has a provider key, and whether routines can follow pull requests on GitHub
 * and a coding task's push would be let in there. Each is a readiness row (`harnessReadiness`), checked when `doctor` asks.
 */
import { join } from "node:path";
import { harnessReadiness } from "@flow-state-dev/harness-manager";
import { launchEnv } from "@flow-state-dev/app/host";
import { flowStateDataPath } from "@flow-state-dev/core/flow-state-dir";
import { readOperatorGitHubToken } from "@flow-state-dev/github";
import { resolveProvider } from "@flow-state-dev/tools/search";
import { checkPushAccess } from "@flow-state-dev/workspace";
import { codingAgents } from "../src/lib/coding-harnesses.ts";
import { SEARCH_KEYS } from "../src/lib/search-keys.ts";
import { codingState } from "./coding-state.ts";
import { folderSettings } from "./kit.ts";

/**
 * The rows `doctor` prints for `workingRoot`, in order: coding, each coding agent, web search, GitHub. With coding
 * off there are no agent rows: their packages aren't loaded and no agent is checked.
 */
export async function workstationReadiness(workingRoot: string) {
  // The settings and coding state `start` resolves: git, the repository and the `coding` setting. Its refusals
  // (a `.git` above the folder with no git, the home repository, a variable that isn't valid) read as the reason.
  const state = await folderSettings(workingRoot, launchEnv())
    .then(async (settings) => ({ answer: await codingState(workingRoot, settings), pass: settings.pass }))
    .catch((error: unknown) => ({ error }));
  const agents = "answer" in state && state.answer.on
    ? Object.fromEntries(
        (await codingAgents(undefined, state.pass))
          .harnesses()
          .map((harness) => [harness.id, { label: `Coding agent ${harness.label ?? harness.id}`, check: () => harness.readiness() }]),
      )
    : {};
  return harnessReadiness({
    coding: {
      label: "Coding",
      check: async () => {
        if ("error" in state) throw state.error;
        const { answer } = state;
        return answer.on ? { ready: true } : { ready: false, reason: answer.reason, remedy: answer.remedy };
      },
    },
    ...agents,
    // The keys are the ones `doctor` applied from the folder's `.flow-state/.env`; a `.env.local` is read only by `fsdev`.
    webSearch: {
      label: "Web search",
      check: async () => {
        try {
          resolveProvider({});
          return { ready: true };
        } catch {
          return {
            ready: false,
            reason: "no search provider key is set, so Researcher can fetch pages it has an address for but can't search the web",
            remedy: `Set one search provider's key (${Object.keys(SEARCH_KEYS).join(", ")}) in Settings under Accounts, or in .flow-state/.env, then restart`,
          };
        }
      },
    },
    github: {
      label: "GitHub",
      check: async () => {
        const read = readOperatorGitHubToken();
        if (read.token === undefined) return { ready: false, reason: "no GITHUB_TOKEN, so routines that follow pull requests are off", remedy: "Set GITHUB_TOKEN in Settings, or sign in with gh auth login" };
        // That token reads GitHub. A coding task's push signs in with git's own login, unless the agents have an account.
        const repository = "answer" in state && state.answer.on && !process.env.WORKSTATION_AGENT_GITHUB_TOKEN ? state.answer.repository : undefined;
        const refused = repository === undefined ? undefined : await checkPushAccess(join(flowStateDataPath(workingRoot, "workstation"), "runs"), repository);
        return refused === undefined ? { ready: true } : { ready: false, ...refused };
      },
    },
  }).read();
}
