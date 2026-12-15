/**
 * The engine's `FlowState`, as the host takes it: read off `isFlowState`'s
 * guard, since the app kit imports the engine only through
 * `@flow-state-dev/engine/host`, which exports the guard and not the type.
 */
import type { isFlowState } from "@flow-state-dev/engine/host";

/** A `createFlowState()` handle: what an app's `start` hook returns and the host serves. */
export type FlowState = typeof isFlowState extends (value: unknown) => value is infer T ? T : never;
