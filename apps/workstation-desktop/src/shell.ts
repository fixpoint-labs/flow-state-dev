/**
 * The channels between the main process and the app's own pages (`pages/`, loaded from disk): the
 * first run and the status page. The Workstation page the server serves gets none of them, and the
 * main process checks who sent each one.
 */
import type { ServerState } from "./server.ts";

/** The app's own pages → main (invoke), and main → them (`state`). */
export const SHELL = {
  current: "shell:current",
  state: "shell:state",
  chooseFolder: "shell:choose-folder",
  useFolder: "shell:use-folder",
  answerTrust: "shell:answer-trust",
  startAgain: "shell:start-again",
  showLogs: "shell:show-logs",
  openFolder: "shell:open-folder",
} as const;

/** Main → the Workstation page, over its one receive-only bridge: a pack's file name and bytes. */
export const PAGE_PACK = "page:pack";

/** The global the app's own pages call main through. */
export const SHELL_GLOBAL = "workstationShell";

/** Where the first run is: the folder offered, `init` working, trust's question, or a failure. */
export type FirstRunStep =
  | { readonly step: "folder"; readonly folder: string }
  | { readonly step: "working"; readonly folder: string }
  | { readonly step: "trust"; readonly folder: string; readonly question: string; readonly said: readonly string[] }
  | { readonly step: "failed"; readonly folder: string; readonly log: string };

/** What the app's own pages are told. */
export interface ShellState {
  readonly step: FirstRunStep;
  readonly server: ServerState;
  /** The team folder, once the first run finished. */
  readonly folder: string | null;
}
