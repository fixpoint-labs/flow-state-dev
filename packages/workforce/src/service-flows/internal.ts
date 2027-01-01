// FIX-2535.
/**
 * The service-flow names workforce's `/internal` subpath carries: what other
 * FSD packages, goals and scripts share with workforce, not an adopter's surface.
 */
export { DEFAULT_MAX_OWNER_RUNS } from "./service-flow";
// FIX-2630.
export { INTERNAL_PROVIDER, INTERNAL_SERVICE_FLOW, internalThreadKey } from "./internal-events/topics";
