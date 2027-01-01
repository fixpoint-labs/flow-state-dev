/**
 * Internal-only items API. Not part of the public surface — accessible via
 * `@flow-state-dev/contracts/items/internal` (re-exported from
 * `@flow-state-dev/core/internal`). Carries the `ref` BlockValue case
 * and the runtime item union (public `OutputItem` plus the four trace types)
 * used by the executor, persistence layer, and observability surfaces.
 * `RuntimeItem` alone is also public, re-exported from the items barrel and
 * the `@flow-state-dev/core` root, because public signatures return it.
 */
import type {
  BlockTraceItem,
  GeneratorStepItem,
  OutputItem,
  RouterDecisionItem,
  StateSnapshotItem
} from "./types";

export type { BlockValueInternal } from "./types";
export { refBlockValue, resolveBlockValueInternal } from "./resolve-value";
// Re-exported here so browser bundles (e.g. the DevTool) can parse a
// blockInstanceId's structural path without importing the root barrel, which
// drags in non-browser-safe modules. `block-instance-id` is a pure,
// dependency-free string helper.
export { parseBlockInstanceId } from "../block-instance-id";
export { OUTSIDE_TURN, withoutOutsideTurns } from "./outside-turn";

/**
 * Runtime item union. Public `OutputItem` is the 10 client-visible types;
 * runtime buffers, the trace channel, and devtool consumers carry the
 * additional trace types (`block_trace`, `router_decision`, `state_snapshot`,
 * and the replay-only `generator_step`). Use this alias when narrowing items
 * that may be either kind.
 */
export type RuntimeItem =
  | OutputItem
  | BlockTraceItem
  | RouterDecisionItem
  | StateSnapshotItem
  | GeneratorStepItem;

