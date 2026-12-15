/**
 * What a window opened (or opened again, from the Dock) shows: Teammates' page once its server
 * reported ready, the app's status page once a team folder is set, and the first run before
 * that, so a window closed mid-setup comes back to it rather than blank.
 */
export function pageOnOpen(state: { readonly serverReady: boolean; readonly folderSet: boolean }): "teammates" | "status.html" | "first-run.html" {
  if (state.serverReady) return "teammates";
  if (state.folderSet) return "status.html";
  return "first-run.html";
}
