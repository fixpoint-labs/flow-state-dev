// FIX-2534, FIX-2535, epic FIX-2471.
/**
 * Service flows: a provider's flow that routes each of its events to the
 * subscriptions that follow the event's threads, and delivers it to each as
 * the service. `defineSubscriptionServiceFlow` builds one; an ingestion calls
 * the engine's `routeServiceEvent` with the entry `routeSubscriptionEvent`.
 * GitHub's is a package of its own, `@flow-state-dev/github`. Internal events (`internalServiceFlow`) are the
 * third way in: a session publishes on a declared topic with `publishEvent`.
 * Subscriptions themselves live in `../subscriptions`.
 */
export {
  internalServiceFlow,
  type InternalServiceFlow,
  type InternalServiceFlowOptions
} from "./internal-events/service-flow";
export { type PublishOutcome } from "./internal-events/publish";
export { type InternalTopic, type InternalTopics } from "./internal-events/topics";
export {
  DEFAULT_SUBSCRIPTION_CAP_PER_HOUR,
  defineSubscriptionServiceFlow,
  deliveryMessageId,
  deliveryText,
  unheard,
  type Routed,
  type SubscriptionServiceOptions
} from "./service-flow";
