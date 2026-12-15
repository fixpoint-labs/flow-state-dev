/**
 * The goal's control, fixed when the app is built (`scripts/build.mjs --control <name>`), never read
 * from the environment: a build anyone runs holds none, so no variable can switch off a check.
 * `trust-healthz`: the window picks the port and loads it once `/healthz` answers, instead of
 * waiting for `start`'s report (the desktop goal must see that fail). `no-secret-header`: the main
 * process never adds the start secret, so the page's upload of a pack is refused.
 */
// The goal: goals/teammates-desktop/a-clean-machine-opens-the-app (FIX-3156).
declare const __GOAL_CONTROL__: string;

/** The control this build was made with, or `""`. */
export const GOAL_CONTROL: string = __GOAL_CONTROL__;
