/**
 * `@flow-state-dev/fsdev/internal`: what only our own packages share with fsdev,
 * never an adopter's surface.
 *
 * `devHostOptions` is fsdev's half of an app host (a Lab's runtime, the DevTool
 * beside it), for a command that serves a Lab through the app kit's host
 * (`runAppHost` from `@flow-state-dev/app/host`).
 */
export { devHostOptions } from "./commands/dev";
