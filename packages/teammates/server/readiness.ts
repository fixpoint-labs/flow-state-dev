/**
 * What `teammates doctor` lists beyond the app kit's own lines (folder, trust, settings, keys): whether
 * coding is on, as `start` resolves it, each coding agent's sign-in, and whether routines can follow
 * pull requests on GitHub. Each is a readiness row (`harnessReadiness`), checked when `doctor` asks.
 */
import { harnessReadiness } from "@flow-state-dev/harness-manager";
import { launchEnv } from "@flow-state-dev/app/host";
import { readOperatorGitHubToken } from "@flow-state-dev/workforce";
import { codingAgents } from "../src/lib/coding-harnesses.ts";
import { folderCodingState } from "./coding-state.ts";

/** The rows `doctor` prints for `workingRoot`, in order: coding, each coding agent, GitHub. */
export function teammatesReadiness(workingRoot: string) {
  const agents = Object.fromEntries(
    codingAgents(undefined)
      .harnesses()
      .map((harness) => [harness.id, { label: `Coding agent ${harness.label ?? harness.id}`, check: () => harness.readiness() }]),
  );
  return harnessReadiness({
    // The coding state `start` resolves: git, the repository and the `coding` setting. Its refusals
    // (a `.git` above the folder with no git, the home repository) read as the reason.
    coding: {
      label: "Coding",
      check: async () => {
        const state = await folderCodingState(workingRoot, launchEnv());
        return state.on ? { ready: true } : { ready: false, reason: state.reason, remedy: state.remedy };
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
  });
}
