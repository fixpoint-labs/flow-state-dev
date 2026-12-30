/**
 * The goal's control, fixed when the app is built (`scripts/build.mjs --control <name>`), never read
 * from the environment: a build anyone runs holds none, so no variable can switch off a check.
 * The controls, and the signal each must fail, are listed in `scripts/controls.mjs`.
 */
// The goal: goals/workstation-desktop/a-clean-machine-opens-the-app (FIX-3156).
declare const __GOAL_CONTROL__: string;

/** The control this build was made with, or `""`. */
export const GOAL_CONTROL: string = __GOAL_CONTROL__;
