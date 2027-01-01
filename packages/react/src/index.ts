/**
 * Public React-facing wrappers, render helpers, and context utilities.
 */
export {
  useFlow,
  type UseFlowOptions,
  type UseFlowResult
} from "./hooks/useFlow";

export {
  useSession,
  type SessionItemsOptions,
  type SessionChildSessionsOptions,
  type FollowedRequest,
  type SessionRefreshOptions,
  type SessionView,
  type UseSessionHookOptions
} from "./hooks/useSession";

export {
  useHarnessLines,
  type HarnessLineSendOptions,
  type HarnessLinesView,
  type HarnessWaitingLine,
  type UseHarnessLinesOptions
} from "./hooks/useHarnessLines";

export {
  useClientData,
  type ClientDataScopeSubscribeOptions,
  type ClientDataSubscribeOptions,
  type ClientDataValues,
  type ZodSchemaLike
} from "./hooks/useClientData";

export {
  useResource,
  type UseResourceResult,
  type UseScopeCollectionResult,
  type UseScopeResourceResult
} from "./hooks/useResource";

export {
  useResourceContent,
  type UseResourceContentResult
} from "./hooks/useResourceContent";

export {
  useResourceCollection,
  type CollectionActions,
  type CollectionListOptions,
  type UseResourceCollectionResult
} from "./hooks/useResourceCollection";

export {
  useResourceCollectionList,
  type UseResourceCollectionListResult
} from "./hooks/useResourceCollectionList";

export {
  useCollectionResource,
  type UseCollectionResourceResult
} from "./hooks/useCollectionResource";

export {
  useResourceManifest,
  type UseResourceManifestResult
} from "./hooks/useResourceManifest";

export {
  useAction,
  type UseActionOptions,
  type UseActionResult
} from "./hooks/useAction";

export {
  useContainerItems,
  type ContainerItemsResult
} from "./hooks/useContainerItems";

export {
  useSuspensions,
  resolveSuspension,
  type ResolveSuspensionArgs,
  type SuspensionView,
  type UseSuspensionsOptions,
  type UseSuspensionsResult
} from "./hooks/useSuspensions";

export {
  ApprovalRenderer,
  type ApprovalRendererProps
} from "./components/ApprovalRenderer";
export {
  useApproval,
  resolveApprovalOutcome,
  approveOptionsOf,
  type ApprovalOption,
  type UseApprovalOptions,
  type UseApprovalResult,
  type ApprovalOutcome
} from "./hooks/useApproval";
export {
  useSuspensionForm,
  type UseSuspensionFormOptions,
  type UseSuspensionFormResult
} from "./hooks/useSuspensionForm";
// Moved beside the user-suspension predicate (FIX-2770); still public here.
export {
  suspensionShape,
  type SchemaField,
  type SuspensionValueKind,
  type SuspensionShape
} from "@flow-state-dev/contracts/types/suspension";
export { QuestionRenderer } from "./components/QuestionRenderer";
export { SelectionRenderer } from "./components/SelectionRenderer";
export { SchemaFormRenderer } from "./components/SchemaFormRenderer";
export { type SuspensionFormRendererProps } from "./components/suspensionFormShared";

export {
  useRequestStream,
  type RequestStreamFilter,
  type RequestStreamSource,
  type UseRequestStreamOptions,
  type UseRequestStreamResult
} from "./hooks/useRequestStream";

export {
  ItemRenderer,
  type ItemRendererProps
} from "./components/ItemRenderer";

export {
  ItemsRenderer,
  type ItemsRendererProps
} from "./components/ItemsRenderer";

export {
  conversationItemTypes,
  conversationLines,
  type ActivityItem,
  type ConversationLinesOptions,
  type ItemLine,
  type LineTurn
} from "./components/conversation-lines";

export {
  FlowNavigator,
  type FlowCardinality,
  type FlowNavigatorLeaf,
  type FlowNavigatorLeafState,
  type FlowNavigatorProps,
  type FlowNavigatorRow,
  type FlowNavigatorSection,
  type FlowNavigatorSlots,
  sessionLabel,
  sessionRowState,
  sessionAge,
  type SessionRowState
} from "./components/flow-navigator";

export {
  useJumpToLatest,
  type FeedLineMark,
  type JumpToLatest,
  type JumpToLatestOptions,
  type SentLineMark
} from "./hooks/useJumpToLatest";

// The client the hooks call through, for a call no hook covers.
export { useClient } from "./internal/useClient";

export { useDraft, clearDraft, readDraft, saveDraft } from "./hooks/useDraft";
export {
  useDraftSend,
  type DraftSend,
  type DraftSendAttachments,
  type DraftSendFn
} from "./hooks/useDraftSend";

export { useSubscription, type UseSubscriptionOptions } from "./hooks/useSubscription";
export { useView, type UseViewOptions, type UseViewResult } from "./hooks/useView";
export { useSessionFeed, type UseSessionFeedOptions, type UseSessionFeedResult } from "./hooks/useSessionFeed";
export {
  useSessionList,
  type SessionList,
  type SessionListClient,
  type UseSessionListOptions
} from "./hooks/useSessionList";

export {
  useSubmit,
  type Submit
} from "./hooks/useSubmit";

export {
  isSendKey,
  isTypingTarget,
  type SendKeyEvent,
  type SendKeyOptions
} from "./send-key";

export {
  createInterruptKeys,
  interruptChordLabel,
  useInterruptKeys,
  type InterruptKeyEvent,
  type InterruptKeyResult,
  type InterruptKeysOptions,
  type UseInterruptKeysOptions
} from "./interrupt-keys";

export type {
  BlockComponentType,
  RendererRegistry
} from "./registry/block-renderers";

export {
  FlowProvider,
  useFlowContext,
  type FlowContextValue,
  type FlowProviderProps
} from "./context/FlowContext";

export {
  SuspensionResolverProvider,
  useSuspensionResolver,
  type SuspensionResolver,
  type SuspensionResolverProviderProps
} from "./context/SuspensionResolver";

export {
  useVoice,
  type UseVoiceOptions,
  type VoiceState
} from "./voice/useVoice";
