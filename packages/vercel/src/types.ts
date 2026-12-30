/**
 * Type definitions for the Vercel deployment adapter.
 *
 * Provides the configuration surface for `createVercelHandler`.
 */

import type { FlowApiRouter } from "@flow-state-dev/engine/host";

/**
 * Accepted input for `createVercelHandler`. Either a pre-built router or a
 * factory function that lazily creates one (useful when store initialization
 * is async, e.g. Postgres pool creation).
 */
export type VercelHandlerInput =
  | FlowApiRouter
  | (() => FlowApiRouter | Promise<FlowApiRouter>);

/**
 * Configuration options for `createVercelHandler`.
 */
export type VercelHandlerOptions = {
  /** Explicitly permit flows that trust a caller-supplied userId. */
  allowUnauthenticated?: boolean;
};
