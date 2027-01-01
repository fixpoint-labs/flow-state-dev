/**
 * The client's handles on the coding board, recorded work and run changes views: each
 * flow's address and view name, typed by the view through a type import.
 * Hold no block, so they are safe in a browser bundle.
 */
import { ClientHttpError, viewRef, type Client } from "@flow-state-dev/client";
import { oneOffSessionId } from "@flow-state-dev/core/helpers";
import { CODER_FLOW } from "./coder-flow-name";
import type { CodingBoardView } from "./kit/coding-board";
import type { HarnessModelsViewDefinition } from "./kit/models-view";
import type { RecordedWorkView } from "./recorded-work-view";
import type { harnessRunChangesView } from "./run-changes";

/** The flow the harness kit serves its views on. */
export const HARNESSES_FLOW = "harnesses";
/** The coding board view's name on {@link HARNESSES_FLOW}. */
export const CODING_BOARD_VIEW = "codingBoard";
/** The harnesses' models view's name on {@link HARNESSES_FLOW}. */
export const HARNESS_MODELS_VIEW = "models";
// FIX-3442.
/**
 * The action on {@link HARNESSES_FLOW} that reads every pull request the
 * user's run sessions still record as open again from GitHub, and writes what
 * became of each back: `refreshPullRequests(client)` sends it.
 */
export const REFRESH_PULL_REQUESTS = "refreshPullRequests";
/** The recorded work view's name on the coding worker flow. */
export const RECORDED_WORK_VIEW = "recordedWork";
/** The run changes view's name on the coding worker flow. */
export const RUN_CHANGES_VIEW = "changes";

/** How long {@link refreshPullRequests} waits for the pass: the server's own bound on GitHub's answers, and a margin. */
const REFRESH_WAIT_MS = 75_000;

/**
 * Read every pull request the caller's run sessions still record as open again
 * from GitHub ({@link REFRESH_PULL_REQUESTS}), in a run of its own. Resolves to
 * how many were read and how many GitHub couldn't be asked about, or `null`
 * when another of the caller's passes (another tab's) is already running; the
 * coding board view hears each write, so a screen reading it updates by itself.
 * Rejects when the pass fails.
 */
export async function refreshPullRequests(client: Pick<Client, "flow">): Promise<{ read: number; unreadable: number } | null> {
  const sent = await client
    .flow(HARNESSES_FLOW)
    .send(REFRESH_PULL_REQUESTS, {}, { sessionId: oneOffSessionId() })
    .catch((error: unknown) => {
      if (error instanceof ClientHttpError && error.status === 409) return null;
      throw error;
    });
  if (sent === null) return null;
  const settled = await sent.result({ timeoutMs: REFRESH_WAIT_MS });
  if (settled.status !== "completed") throw new Error(settled.error?.message ?? `The pull requests' refresh ended ${settled.status}.`);
  return settled.output as { read: number; unreadable: number };
}

/** A conversation's coding board: `useView(codingBoardViewRef(), { sessionId })`, at user scope. */
export const codingBoardViewRef = () => viewRef<CodingBoardView>(HARNESSES_FLOW, CODING_BOARD_VIEW);

/** The models each coding harness offers, at user scope: `useView(harnessModelsViewRef())`. Each read asks every harness again, so don't poll it. */
export const harnessModelsViewRef = () => viewRef<HarnessModelsViewDefinition>(HARNESSES_FLOW, HARNESS_MODELS_VIEW);

/** A run's plan and pull requests, a session view on the coding worker flow: `useView(recordedWorkViewRef(), { requestId }, { sessionId })`. */
export const recordedWorkViewRef = (flow: string = CODER_FLOW) => viewRef<RecordedWorkView>(flow, RECORDED_WORK_VIEW);

/**
 * What a run changed, a session view on the coding worker flow (harness-manager's `harnessRunChangesView`):
 * `client.view(runChangesViewRef(), { path }, { sessionId })` answers one file's patch; without `path`,
 * the files and commits (`uncommitted: true` adds the working tree's, for a run still working).
 */
export const runChangesViewRef = (flow: string = CODER_FLOW) => viewRef<ReturnType<typeof harnessRunChangesView>>(flow, RUN_CHANGES_VIEW);
