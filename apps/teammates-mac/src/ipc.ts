/**
 * The channels between the app's main process and its windows. The app's own pages (the first run,
 * and the page shown while Teammates starts or after it stops) use the `shell:` ones; the Teammates
 * page the server serves gets only `page:` ones, kit files and screens. The main process checks who
 * sent each `shell:` message, so a kit's screen in the page can't reach them.
 */

/** Main → the Teammates page. */
export const PAGE = {
  kitFile: "page:kit-file",
  openScreen: "page:open-screen",
} as const;

/** The app's own pages → main (invoke), and main → them (`state`). */
export const SHELL = {
  choices: "shell:choices",
  chooseFolder: "shell:choose-folder",
  apply: "shell:apply",
  check: "shell:check",
  finish: "shell:finish",
  status: "shell:status",
  state: "shell:state",
  retry: "shell:retry",
  showLogs: "shell:show-logs",
  openFolder: "shell:open-folder",
} as const;

/** The global the app's own pages call main through. */
export const SHELL_GLOBAL = "teammatesShell";
