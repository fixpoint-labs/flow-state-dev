/**
 * What `teammates doctor` lists beyond the app kit's own lines (folder, trust, settings, keys): git,
 * which every coding task needs, each coding agent's sign-in, and whether routines can follow pull
 * requests on GitHub. Each is a readiness row (`harnessReadiness`), checked when `doctor` asks.
 */
import { tmpdir } from "node:os";
import { harnessReadiness } from "@flow-state-dev/harness-manager";
import { repositoryTop } from "@flow-state-dev/app/host";
import { errorText } from "@flow-state-dev/core/helpers";
import { readOperatorGitHubToken } from "@flow-state-dev/workforce";
import { codingAgents } from "../src/lib/coding-harnesses.ts";

/** The rows `doctor` prints, in order: git, each coding agent, GitHub. */
export function teammatesReadiness() {
  const agents = Object.fromEntries(
    codingAgents(undefined)
      .harnesses()
      .map((harness) => [harness.id, { label: `Coding agent ${harness.label ?? harness.id}`, check: () => harness.readiness() }]),
  );
  return harnessReadiness({
    git: {
      label: "git",
      check: async () => {
        // The app kit's repository check, asked about a folder no repository holds: it runs the host git
        // (an allowlisted environment, so no LD_* or GIT_* from a folder's .env reaches it), and owns the
        // missing-git message every app's init and start give.
        try {
          await repositoryTop(tmpdir());
          return { ready: true };
        } catch (error) {
          return { ready: false, reason: errorText(error) };
        }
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
