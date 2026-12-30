/**
 * What `flow-state doctor` lists beyond the app kit's own lines (folder, trust, settings, keys): whether
 * coding is on, as `start` resolves it, each coding agent's sign-in, checked with the keys the `pass`
 * setting names, and whether routines can follow pull requests on GitHub. Each is a readiness row
 * (`harnessReadiness`), checked when `doctor` asks.
 */
import { harnessReadiness } from "@flow-state-dev/harness-manager";
import { launchEnv } from "@flow-state-dev/app/host";
import { readOperatorGitHubToken } from "@flow-state-dev/workforce";
import { codingAgents } from "../src/lib/coding-harnesses.ts";
import { codingState } from "./coding-state.ts";
import { folderSettings } from "./kit.ts";

/**
 * The rows `doctor` prints for `workingRoot`, in order: coding, each coding agent, GitHub. With coding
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
    github: {
      label: "GitHub",
      check: async () => {
        const read = readOperatorGitHubToken();
        return read.token !== undefined
          ? { ready: true }
          : { ready: false, reason: "no GITHUB_TOKEN, so routines that follow pull requests are off", remedy: "Set GITHUB_TOKEN in Settings, or sign in with gh auth login" };
      },
    },
  }).read();
}
