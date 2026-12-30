/**
 * The desktop goal's controls, each a build that must fail its named signal: one list, read by the
 * build (`build.mjs --control`), packaging (`dist.mts --control`) and the tests. Never shipped.
 *
 * - `trust-healthz`: the window picks the port and loads it on a `/healthz` 200 (fails `a:never-the-stand-in`).
 * - `no-secret-header`: the main process never adds the start secret (fails `d:preview-opened`, `d:staged`).
 * - `system-node`: the packaged app runs the server on the first `node` on `PATH` (fails `a:bundled-node`).
 * - `leave-host`: Quit closes the window only; the app and its server keep running (fails `e:no-process`, `e:port-closed`).
 */
// The goal: goals/workstation-desktop/a-clean-machine-opens-the-app (FIX-3156).
/** Each control, and the signal its run must fail. */
export const CONTROL_SIGNALS = {
  "trust-healthz": "a:never-the-stand-in",
  "no-secret-header": "d:preview-opened",
  "system-node": "a:bundled-node",
  "leave-host": "e:no-process",
};

export const CONTROLS = Object.keys(CONTROL_SIGNALS);
