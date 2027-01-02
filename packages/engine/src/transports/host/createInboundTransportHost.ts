/**
 * The `InboundTransportHost` every transport adapter consumes: principal
 * resolution and action dispatch. Adapters never call `runAction` directly.
 *
 * In-process callers are resolved by the same code
 * (`resolveInProcessPrincipal`), the only place `source: "cli"` is produced.
 */
import {
  installBuiltIns,
  DEFAULT_WRITE_FLOW,
  isServerResourceSend,
  isWriteSessionId,
  ReservedSessionIdError
} from "../../resources/default-write-flow";
import type { FlowInstance } from "@flow-state-dev/core/types";
import { isScheduleSessionId, ScheduleSessionIdError } from "../scheduled/schedule-session-id";
import { SessionCreateRefusedError } from "../../context/session-birth";
import type { FlowRegistry } from "../../registry/flow-registry";
import type { RequestRecord, SessionRecord, StoreRegistry } from "../../stores/types";
import type { ExecutionResult } from "../../execution/types";
import type { RuntimeConfig } from "../../runtime-config";
import { createLiveRequestStream } from "../../streaming/live-stream";
import { createResponseEmitter } from "../../streaming/response-emitter";
import {
  continueRequest as continueRequestImpl,
  type ContinueRequestResult
} from "../../execution/request-continuation";
import {
  isSameSession,
  resolveRequestIncarnation,
  resolveSessionStorageKey,
  tenantMatches
} from "../../stores/scope-keys";
import { settleUnstartedRequest } from "../../execution/settle-unstarted-request";
import { createInitialRequestRecord } from "../../context/initial-request-record";
import {
  assertSessionAdmitted,
  FlowInstanceBindingMismatchError,
  OrgBindingMismatchError,
  RequestOwnerMismatchError,
  UserBindingMismatchError
} from "../../context/binding-errors";
import { isOrgAttributed, UnattributedOrgError } from "../../context/org-attribution";
import { assertRequestOwner, claimRequestRecord } from "../../context/request-principal";
import { pinRejectsCaller, UnknownFlowError } from "../../context/instance-pin";
import { foreignRecordRefusal, ownsRecord } from "../../context/record-owner";
import {
  DEFAULT_RUNTIME_LOGGER,
  logRuntimeEvent,
  summarizeForLog
} from "../../execution/logging";
import {
  deregisterAbortController,
  registerAbortController,
  replaceAbortController,
  tagAbortController,
  wasFiredOnlyFenced
} from "../../execution/abort-registry";
import { generateId } from "../../utils/generate-id";
import {
  OrgRequiredError,
  PrincipalResolutionError,
  SessionRequiredError
} from "../errors";
import {
  continuationDecision,
  createConcurrencyArbiter,
  isPendingAdmission,
  type ConcurrencyAdmission,
  type ConcurrencyArbiter
} from "../concurrency/arbiter";
import { pickPrincipalResolver, principalResolverIdentity } from "../auth/pickPrincipalResolver";
import type { Principal } from "../../context/principal";
import {
  defaultBodyUserIdPrincipalResolver,
  isDefaultBodyUserIdPrincipalResolver
} from "../auth/defaultBodyUserIdPrincipalResolver";
import { DEFAULT_ORG_ID, isValidOrgId } from "@flow-state-dev/core";
import type { FlowRunner, DispatchEnvelope, LeaseTurn } from "../runner";
import { refuseRetiredDispatcherOption } from "../runner";
import { CLI_SOURCE, INTERNAL_SOURCE, isFrameworkStampedSource, SCHEDULED_SOURCE } from "../../execution/transport-sources";
import { isInternalSessionId, InternalSessionIdError } from "../../execution/internal-session-id";
import { isFrameworkDispatch, withoutDeliveryOrigin } from "../../execution/delivery-origin";
import {
  createInProcessRunner,
  isInProcessRunner,
  type InProcessRunner
} from "./in-process-runner";
import type {
  InboundDispatchHandle,
  HostContinueRequestOptions,
  InboundRequestEnvelope,
  InboundTransportHost,
  PrincipalResolutionContext,
  PrincipalResolver
} from "../types";

/**
 * Fallback cadence for beating a queued in-process run's registry entry. Matches
 * `runAction`'s default, so the cadence is unchanged when the run takes over.
 */
const DEFAULT_QUEUED_HEARTBEAT_INTERVAL_MS = 10_000;

/**
 * The cadence to keep a queued entry warm at. Follows the flow's own heartbeat,
 * because a flow with a fast heartbeat may pair it with a stale threshold the
 * default would miss. `0` means heartbeats are disabled, and is preserved.
 */
function resolveQueuedHeartbeatMs(heartbeatIntervalMs: number | undefined): number {
  return heartbeatIntervalMs ?? DEFAULT_QUEUED_HEARTBEAT_INTERVAL_MS;
}

export type CreateInboundTransportHostOptions = {
  registry: FlowRegistry;
  stores: StoreRegistry;
  resolvePrincipal: PrincipalResolver;
  /**
   * Instance-level options, forwarded through the execution chain to
   * `runAction`. See {@link RuntimeConfig}.
   */
  runtimeConfig: RuntimeConfig;
  /**
   * Where flow actions execute. Default: in this process, via `runAction`. Pass
   * a FlowRunner to route execution to an external worker.
   */
  runner?: FlowRunner;
  /**
   * Concurrency arbiter to enforce policy through. Defaults to a fresh one. Share
   * one between hosts in a process, or each enforces a key on its own. Work
   * handed to an external runner is arbitrated only when the arbiter's backend
   * is shared across processes (`arbitratesAcrossProcesses`).
   */
  arbiter?: ConcurrencyArbiter;
};

/**
 * Whether `error` is an admission refused before this dispatch wrote anything.
 * Any record under the id is then not this dispatch's to terminate: it is
 * someone else's, or the caller's own earlier request under a reused id.
 */
function isRefusedAdmission(error: unknown): boolean {
  return (
    error instanceof FlowInstanceBindingMismatchError ||
    error instanceof RequestOwnerMismatchError ||
    error instanceof UnattributedOrgError ||
    error instanceof UserBindingMismatchError ||
    error instanceof OrgBindingMismatchError ||
    error instanceof SessionCreateRefusedError
  );
}

/**
 * Contexts {@link resolveInProcessPrincipal} built itself: the only ones the
 * host accepts `source: "cli"` on. Keep it module-private. An adapter can put
 * any source string on a context it builds, so the string alone proves nothing.
 */
const inProcessWaits = new WeakSet<PrincipalResolutionContext>();

/** An answer to "who is this caller", with whether the framework supplied it. */
type PrincipalResolution = {
  principal: Principal;
  /** The framework default resolver ran, so the organization is the development one, not a verified value. */
  isDevelopmentDefault: boolean;
};

/**
 * Build the one place the framework decides who an inbound caller is: resolver
 * precedence, the user fallback, `requireUser` and the organization rules.
 * Every transport host and the in-process entry point call it. `warn` reports
 * deployment configuration once per resolution instance.
 */
function createPrincipalResolution(options: {
  registry: FlowRegistry;
  resolvePrincipal: PrincipalResolver;
  warn?: (message: string, context: Record<string, unknown>) => void;
}): (context: PrincipalResolutionContext) => Promise<PrincipalResolution> {
  const { registry, resolvePrincipal, warn } = options;

  // Once per host: it reports the deployment's configuration, which is the same
  // on every request.
  let warnedDevelopmentDefault = false;

  /**
   * The organization this request runs under, or a refusal. The development
   * default applies only when the flow authenticates nobody. A configured
   * resolver must name an organization, and cannot claim {@link DEFAULT_ORG_ID},
   * which would put verified callers in the same boundary as unauthenticated
   * ones.
   */
  const resolveOrgIdentity = (
    context: PrincipalResolutionContext,
    isDevelopmentDefault: boolean,
    resolvedOrgId: string | undefined
  ): string => {
    if (isDevelopmentDefault) {
      if (warn !== undefined && !warnedDevelopmentDefault) {
        warnedDevelopmentDefault = true;
        warn(
          `[flow-state] no authentication.resolvePrincipal is configured; running under the ` +
            `development organization "${DEFAULT_ORG_ID}". Configure a resolver that returns a ` +
            `verified orgId before serving more than one organization.`,
          { source: context.source }
        );
      }
      return DEFAULT_ORG_ID;
    }

    if (resolvedOrgId === undefined) {
      throw new PrincipalResolutionError(
        "Request requires a verified organization: authentication.resolvePrincipal " +
          "returned no usable orgId. Return a nonempty, well-formed orgId from the resolver.",
        { status: 401 }
      );
    }
    if (resolvedOrgId === DEFAULT_ORG_ID) {
      throw new PrincipalResolutionError(
        `Request requires a verified organization: "${DEFAULT_ORG_ID}" is reserved for ` +
          `unauthenticated single-organization development and cannot be claimed by a ` +
          `configured resolver. Return this deployment's own organization id.`,
        { status: 401 }
      );
    }
    return resolvedOrgId;
  };

  return async (context: PrincipalResolutionContext): Promise<PrincipalResolution> => {
    // `cli` is reserved for the in-process entry point. Refused before any
    // resolver runs, so a resolver branching on it never sees a network request.
    if (context.source === CLI_SOURCE && !inProcessWaits.has(context)) {
      throw new PrincipalResolutionError(
        `source "${CLI_SOURCE}" is reserved for the engine's in-process entry point ` +
          `(fsdev run and fsdev chat); a transport adapter cannot resolve a request under it.`,
        { status: 401 }
      );
    }

    // A flow's own resolver wins over the host-level one. The precedence lives
    // in `pickPrincipalResolver`, which the route-level guard also uses, so the
    // two cannot drift.
    const flow = registry.get(context.envelope.flowKind);
    const flowAuth = flow?.authentication;
    const resolver = pickPrincipalResolver(
      registry,
      context.envelope.flowKind,
      resolvePrincipal
    );
    const requireUser = flow?.requireUser ?? true;
    const defaultUserId = flowAuth?.defaultUserId;

    // Decided from the resolver that ran, not from what it returned: a
    // configured resolver that returns nothing is an authentication failure, not
    // a fallback to the development identity.
    const isDevelopmentDefault = isDefaultBodyUserIdPrincipalResolver(resolver);

    const result = await Promise.resolve(resolver(context));
    let userId: string | undefined;
    let orgId: string | undefined;
    if (result !== null && result !== undefined) {
      userId =
        typeof result.userId === "string" && result.userId.length > 0
          ? result.userId
          : undefined;
      orgId = isValidOrgId(result.orgId) ? result.orgId : undefined;
    }

    if (userId === undefined && defaultUserId !== undefined && defaultUserId.length > 0) {
      userId = defaultUserId;
    }

    if (userId === undefined) {
      if (requireUser) {
        throw new PrincipalResolutionError(
          "Action request requires non-empty userId",
          { status: 401 }
        );
      }
      // A 500: this is a configuration mistake, not a caller error.
      throw new PrincipalResolutionError(
        `Flow "${context.envelope.flowKind}" has authentication.requireUser: false ` +
        `but no userId was resolved. Set authentication.defaultUserId or return a ` +
        `userId from authentication.resolvePrincipal.`,
        { status: 500 }
      );
    }

    // Names which resolver answered, with the settings it applied.
    const resolvedBy = principalResolverIdentity(registry, context.envelope.flowKind, resolvePrincipal);
    return {
      principal: {
        userId,
        orgId: resolveOrgIdentity(context, isDevelopmentDefault, orgId),
        ...(resolvedBy !== undefined ? { resolvedBy } : {})
      },
      isDevelopmentDefault
    };
  };
}

/** What an in-process caller asks: the question an HTTP action request asks, minus the request. */
export interface InProcessPrincipalQuestion {
  /** The flow instance address (a singleton's kind, or a collection member's id). */
  flowKind: string;
  /** The action the caller is about to run. */
  action: string;
  /** The action input, as the resolver would see it on an HTTP request. */
  input: unknown;
  /**
   * The user the local caller names, as an unauthenticated HTTP caller names one
   * in its body. A resolver that authenticates ignores it.
   */
  userId: string;
}

/** Who an in-process caller is, and where that answer came from. */
export interface InProcessPrincipal extends Principal {
  /**
   * `resolver` when a configured resolver named the organization;
   * `development-default` when the flow authenticates nobody and the framework
   * supplied {@link DEFAULT_ORG_ID}.
   */
  from: "resolver" | "development-default";
}

/**
 * Who an in-process caller is, answered by the same resolution every inbound
 * transport's host uses. `fsdev run` and `fsdev chat` ask this before they
 * write anything.
 *
 * The resolver sees `source: "cli"`, no `request`, and `metadata.body` as an
 * HTTP action body: `{ userId, input }`. Throws the host's own
 * `PrincipalResolutionError`s, or whatever the resolver threw.
 *
 * `FlowState.resolveInProcessPrincipal` calls it with the app's own registry
 * and host resolver; pass a bare `registry` for flows with no host resolver.
 */
export async function resolveInProcessPrincipal(
  options: { registry: FlowRegistry; resolvePrincipal?: PrincipalResolver },
  question: InProcessPrincipalQuestion
): Promise<InProcessPrincipal> {
  const resolution = createPrincipalResolution({
    registry: options.registry,
    resolvePrincipal: options.resolvePrincipal ?? defaultBodyUserIdPrincipalResolver
  });
  // Frozen before it is marked, so a resolver that keeps the context cannot
  // change what it says and pass it back through a host. The input is the
  // caller's own object, goes on to run the action, and is not frozen.
  const context: PrincipalResolutionContext = Object.freeze({
    source: CLI_SOURCE,
    envelope: Object.freeze({
      flowKind: question.flowKind,
      action: question.action,
      input: question.input,
      metadata: Object.freeze({
        body: Object.freeze({ userId: question.userId, input: question.input })
      })
    })
  });
  inProcessWaits.add(context);
  const { principal, isDevelopmentDefault } = await resolution(context);
  return {
    ...principal,
    from: isDevelopmentDefault ? "development-default" : "resolver"
  };
}

/**
 * Refuse a dispatch, from any transport, that names no session, or names a
 * write session or the default write flow, unless it is the server's own
 * resource send. Schedule and internal sessions are admitted only from their own
 * transport, whose `source` no caller can set; both are checked before the
 * resource-send pass, so a resource send cannot reach one either.
 */
function refuseReservedAddress(envelope: InboundRequestEnvelope): void {
  // An untyped caller can still omit the session.
  if (typeof envelope.sessionId !== "string" || envelope.sessionId.length === 0) {
    throw new SessionRequiredError(envelope.flowKind, "host.dispatch");
  }
  if (isScheduleSessionId(envelope.sessionId) && envelope.source !== SCHEDULED_SOURCE) {
    throw new ScheduleSessionIdError(envelope.sessionId);
  }
  if (isInternalSessionId(envelope.sessionId) && envelope.source !== INTERNAL_SOURCE) {
    throw new InternalSessionIdError(envelope.sessionId);
  }
  if (isServerResourceSend(envelope)) return;
  if (envelope.flowKind === DEFAULT_WRITE_FLOW) throw new UnknownFlowError(envelope.flowKind);
  if (isWriteSessionId(envelope.sessionId)) {
    throw new ReservedSessionIdError(envelope.sessionId);
  }
}

/**
 * Build the host used by every transport adapter.
 *
 * `dispatch` resolves the flow, registers a live stream for SSE consumers and
 * starts `runAction` without waiting for it. The returned
 * `InboundDispatchHandle` lets an adapter consume the live stream, or await
 * `finished` for the final result.
 */
export function createInboundTransportHost(
  options: CreateInboundTransportHostOptions
): InboundTransportHost {
  refuseRetiredDispatcherOption(options, "createInboundTransportHost");
  const { registry, stores, resolvePrincipal, runtimeConfig } = options;
  // Installed on every host from the start, so a write record never depends on a
  // first write having registered the default write flow in this process.
  installBuiltIns(registry);
  const { onBackgroundWork, maxResponseBufferSize, maxRecordedValueBytes, defaultSseHeartbeatMs } =
    runtimeConfig;

  const inProcessRunner = createInProcessRunner({
    registry,
    stores,
    runtimeConfig
  });
  const effectiveRunner: FlowRunner | InProcessRunner =
    options.runner ?? inProcessRunner;
  const isExternalRunner = !isInProcessRunner(effectiveRunner);

  // One arbiter governs every dispatch. Work handed to an external runner runs
  // in another process, so it is arbitrated only when the arbiter's keys are
  // shared with it: the dispatch takes its place here, the place rides the job,
  // and the worker waits its turn and gives it back when the run ends. Over a
  // process-local arbiter it is not arbitrated, because the key would be freed
  // when the job is queued rather than when the run completes.
  const arbiter = options.arbiter ?? createConcurrencyArbiter();
  const arbitratesExternalDispatch = isExternalRunner && arbiter.arbitratesAcrossProcesses;
  /**
   * Per concurrency key, the turn of the latest dispatch on it. Each dispatch
   * waits for the one before it to take its place or be refused, so places are
   * taken in dispatch order however long each ownership read takes.
   */
  const admissionTurns = new Map<string, Promise<void>>();

  /**
   * Log without letting a throwing logger escape. The logger is supplied by the
   * app or adapter, and callers read a synchronous throw here as "nothing was
   * started". Falls back to `console.error`, since the logger is what failed.
   */
  const logSafely = (
    logger: RuntimeConfig["logger"],
    level: "warn" | "error",
    message: string,
    context: Record<string, unknown>
  ): void => {
    try {
      logRuntimeEvent(logger ?? DEFAULT_RUNTIME_LOGGER, level, message, context);
    } catch (error) {
      console.error("[flow-state] runtime logger threw", error);
    }
  };

  /**
   * Hand a started run's `finished` to the adapter's keep-alive hook, logging a
   * synchronous throw from it. Hooks do throw (Next's `after()` and `waitUntil`
   * outside a request scope), and callers of `dispatch` and `continueRequest`
   * read a synchronous throw as "the run did not start": they would settle the
   * row, or revert the suspension, of a run still going.
   */
  const registerBackgroundWork = (
    finished: Promise<unknown>,
    context: { requestId: string; flowKind?: string },
    /** The hook for this dispatch. Defaults to the host's. */
    hook: RuntimeConfig["onBackgroundWork"] = onBackgroundWork
  ): void => {
    if (hook === undefined) return;
    try {
      hook(finished);
    } catch (error) {
      logSafely(
        runtimeConfig.logger,
        "error",
        "[flow-state] onBackgroundWork threw; the run was started but is not registered as background work",
        { ...context, error: summarizeForLog(error) }
      );
    }
  };

  /**
   * Refuse a dispatch that names a session or request another instance or owner
   * holds, before any enqueue-time write. A request record is fenced atomically
   * in `materializeOwned`; this pre-read is the session half plus a fast refusal.
   *
   * @returns The admitted session, if any, so a later write goes only to it.
   */
  const admitOwnership = async (
    flow: FlowInstance,
    dispatchEnvelope: DispatchEnvelope
  ): Promise<SessionRecord | undefined> => {
    const session = await stores.session.get(
      resolveSessionStorageKey(dispatchEnvelope.sessionId, dispatchEnvelope.tenantId)
    );
    assertSessionAdmitted(flow, session, {
      sessionId: dispatchEnvelope.sessionId,
      userId: dispatchEnvelope.userId,
      tenantId: dispatchEnvelope.tenantId
    });
    // The binding the run enforces at execution, checked here too so another
    // organization's request takes no place on the session's key. An unattributed
    // session is left to the execution-time check, which names that condition.
    if (
      session !== undefined &&
      tenantMatches(session.tenantId, dispatchEnvelope.tenantId) &&
      isOrgAttributed(session) &&
      session.orgId !== dispatchEnvelope.orgId
    ) {
      throw new OrgBindingMismatchError(
        dispatchEnvelope.sessionId,
        session.orgId as string,
        dispatchEnvelope.orgId as string
      );
    }
    const active = await stores.activeRequests.get(dispatchEnvelope.requestId);
    if (active !== undefined && !ownsRecord(flow, active)) {
      const refusal = foreignRecordRefusal(flow, active);
      throw new FlowInstanceBindingMismatchError(
        "request",
        dispatchEnvelope.requestId,
        flow.id,
        `an in-flight request with this id: ${refusal.detail}`,
        refusal.reason
      );
    }
    if (active !== undefined) assertRequestOwner(active, dispatchEnvelope, dispatchEnvelope.requestId);
    return session;
  };

  /**
   * Write the `in_progress` record and the `activeRequests` entry, and move a
   * child session's update time so a view of its parent sees the run while it
   * waits. The record is created only if absent: a foreign owner's refuses the
   * dispatch, and this owner's own (a retry reusing its id) is kept.
   *
   * @param admitted The session `admitOwnership` admitted, if any.
   * @param onClaimed Called with the claimed record's incarnation before any
   *   later await, since the record is visible and cancellable from then on.
   */
  const materializeOwned = async (
    flow: FlowInstance,
    dispatchEnvelope: DispatchEnvelope,
    admitted: SessionRecord | undefined,
    entry: Omit<Parameters<typeof stores.activeRequests.register>[0], "flowKind" | "flowId">,
    onClaimed?: (incarnation: string) => void
  ): Promise<void> => {
    const record = createInitialRequestRecord(
      { ...dispatchEnvelope, flowKind: flow.kind, flowId: flow.id },
      entry.startedAt
    );
    // Another flow instance's or user's record under this id is never
    // overwritten or re-parented.
    const claimed = await claimRequestRecord(stores, flow, record);
    onClaimed?.(resolveRequestIncarnation(claimed));
    // A live view of the parent finds runs by the child's update time
    // (`routes/session-changes-routes.ts`), and the run may wait a long time
    // before it starts, so the child moves now. Written after the request
    // record, so a read that finds the moved child finds the request, and before
    // the entry, so a failure here leaves no entry behind.
    //
    // Only for a child the run will be let into, by the checks
    // `createExecutionContext` makes later, and only the session admission read:
    // one deleted and recreated under the id since is another session.
    if (admitted !== undefined) {
      const sessionKey = resolveSessionStorageKey(
        dispatchEnvelope.sessionId,
        dispatchEnvelope.tenantId
      );
      const session = await stores.session.get(sessionKey);
      if (
        session !== undefined &&
        isSameSession(admitted, session) &&
        session.parentSessionId != null &&
        tenantMatches(session.tenantId, dispatchEnvelope.tenantId) &&
        session.userId === dispatchEnvelope.userId &&
        isValidOrgId(session.orgId) &&
        session.orgId === dispatchEnvelope.orgId
      ) {
        // Versioned, so a writer holding the older copy conflicts rather than
        // undoing this one. A conflict here means another write has already
        // moved the update time, so it is not an error.
        await stores.session.set(
          sessionKey,
          { ...session, updatedAt: Date.now(), version: session.version + 1 },
          session.version
        );
      }
    }
    await stores.activeRequests.register({ ...entry, flowKind: flow.kind, flowId: flow.id });
  };

  const dispatch = (envelope: InboundRequestEnvelope): InboundDispatchHandle => {
    refuseReservedAddress(envelope);
    // A singleton's kind, or a collection member's explicit id. The records
    // below carry the resolved instance's actual kind and its id.
    const flow = registry.get(envelope.flowKind);
    if (flow === undefined) {
      throw new UnknownFlowError(envelope.flowKind);
    }

    const requestId = envelope.requestId ?? generateId("req");

    const dispatchEnvelope: DispatchEnvelope = {
      requestId,
      flowKind: envelope.flowKind,
      actionName: envelope.action,
      input: envelope.input,
      userId: envelope.principal.userId,
      sessionId: envelope.sessionId,
      orgId: envelope.orgId ?? envelope.principal.orgId,
      tenantId: envelope.tenantId,
      // The principal resolved at the door, carried unchanged to the run.
      ...(envelope.principal.resolvedBy != null ? { resolvedBy: envelope.principal.resolvedBy } : {}),
      source: envelope.source,
      // Only an envelope the engine built and marked keeps a delivery origin
      // (`delivery-origin.ts`).
      metadata: isFrameworkDispatch(envelope) ? envelope.metadata : withoutDeliveryOrigin(envelope.metadata),
      resolvedActionCore: envelope.resolvedActionCore,
      ...(envelope.attachments !== undefined ? { attachments: envelope.attachments } : {})
    };

    // A carried core (a dynamic schedule's fire) is a block made at dispatch
    // time, which a queue job cannot carry, so it always runs in this process.
    const runner: FlowRunner | InProcessRunner =
      envelope.resolvedActionCore !== undefined ? inProcessRunner : effectiveRunner;
    const runsExternally = !isInProcessRunner(runner);
    const arbitratesThisDispatch = runsExternally && arbiter.arbitratesAcrossProcesses;
    // A detached child carries the launching request's config, which the caller
    // may have derived (`fsdev run --model` does). Server-set only; see
    // `InboundRequestEnvelope.runtimeConfig`.
    const dispatchRuntimeConfig = envelope.runtimeConfig ?? runtimeConfig;

    // An external runner cannot carry a derived model resolver, which does not
    // serialize, so warn when this dispatch is about to lose one. Not the model
    // id either: the worker has its own gateways and keys and may not resolve it.
    if (
      runsExternally &&
      envelope.runtimeConfig !== undefined &&
      envelope.runtimeConfig.modelResolver !== runtimeConfig.modelResolver
    ) {
      logSafely(
        dispatchRuntimeConfig.logger,
        "warn",
        `[flow-state] the model override on this run does NOT apply to background work ` +
          `dispatched to a queue: request "${requestId}" (flow "${envelope.flowKind}") will ` +
          `run under the worker's own model configuration, not the override. Generators in ` +
          `this process still use it.`,
        { requestId, flowKind: envelope.flowKind, source: envelope.source }
      );
    }

    // A flow's `voice.provider` wins over the router-level one. Merged once here;
    // `runAction` never re-merges.
    const effectiveVoiceProvider =
      flow.voice?.provider ?? dispatchRuntimeConfig.voiceProvider;

    // Per-flow SSE heartbeat override wins over the host default.
    const flowHeartbeatMs = flow.request?.sseHeartbeatMs;
    const sseHeartbeatMs =
      flowHeartbeatMs !== undefined ? flowHeartbeatMs : defaultSseHeartbeatMs;

    // Concurrency admission gates only the start of execution: the handle is
    // returned synchronously, so an SSE client has an open stream while queued.
    //
    // The place is taken only once `admitOwnership` has passed: a non-owner must
    // not hold or stand in line on the key. A `reject` refusal, and a shared
    // backend's own errors, arrive through `accepted` / `finished`, never as a
    // throw from `dispatch`.
    const decision =
      runsExternally && !arbitratesThisDispatch
        ? { policy: "allow" as const, key: undefined }
        : arbiter.resolve(flow, envelope.action, dispatchEnvelope);
    const admitsAfterOwnership = decision.policy !== "allow" && decision.key !== undefined;
    const upFront = admitsAfterOwnership ? undefined : arbiter.admit(decision, requestId);
    // The admission once taken. Until a branch below hands it to its run, every
    // failure must give it back, or its key is held until the process restarts.
    let held: ConcurrencyAdmission | undefined =
      upFront === undefined || isPendingAdmission(upFront) ? undefined : upFront;
    // The incarnation of the request this dispatch claimed. Fences the settling
    // writes below when no run started, since another request may take the id.
    let claimedIncarnation: string | undefined;
    /**
     * Take the admission, unless it was taken up front, and continue with it.
     * Continues synchronously when it was.
     */
    const admitThen = <T>(next: (admitted: ConcurrencyAdmission) => T | Promise<T>): Promise<T> => {
      const taken = held;
      if (taken !== undefined) {
        try {
          return Promise.resolve(next(taken));
        } catch (error) {
          return Promise.reject(error);
        }
      }
      return Promise.resolve()
        .then(() => upFront ?? arbiter.admit(decision, requestId))
        .then((admitted) => {
          held = admitted;
          return next(admitted);
        });
    };
    /**
     * Check ownership, then take the place and continue with it. Places on a key
     * are taken in dispatch order. A dispatch that fails ownership takes nothing
     * and passes its turn on.
     */
    const admitOwnedThen = <T>(
      next: (session: SessionRecord | undefined, admitted: ConcurrencyAdmission) => T | Promise<T>
    ): Promise<T> => {
      const ownership = admitOwnership(flow, dispatchEnvelope);
      const key = admitsAfterOwnership ? decision.key : undefined;
      if (key === undefined) {
        return ownership.then((session) => admitThen((admitted) => next(session, admitted)));
      }
      const ahead = admissionTurns.get(key);
      let passTurn!: () => void;
      const turn = new Promise<void>((resolve) => {
        passTurn = resolve;
      });
      admissionTurns.set(key, turn);
      const pass = (): void => {
        passTurn();
        if (admissionTurns.get(key) === turn) admissionTurns.delete(key);
      };
      return ownership.then(
        async (session) => {
          await ahead;
          let admitted: ConcurrencyAdmission;
          try {
            admitted = await arbiter.admit(decision, requestId);
          } finally {
            pass();
          }
          held = admitted;
          return next(session, admitted);
        },
        async (error: unknown) => {
          await ahead;
          pass();
          throw error;
        }
      );
    };
    /**
     * Undo a dispatch that failed after admission and before its run started,
     * then rethrow: give the place back and terminate the record it may have
     * written. A refusal terminates nothing, since the record it found is not
     * this dispatch's.
     */
    const releaseHeldAdmission = async (error: unknown): Promise<never> => {
      if (held === undefined) throw error;
      await held.release();
      if (!isRefusedAdmission(error)) {
        await settleUnstartedRequest(
          stores,
          requestId,
          { status: "failed", cause: error },
          claimedIncarnation
        );
      }
      throw error;
    };

    let liveStream: InboundDispatchHandle["liveStream"] = null;
    let responseEmitter: InboundDispatchHandle["responseEmitter"];
    let finished: Promise<ExecutionResult>;
    // Resolves once the request is discoverable: the enqueue-time writes
    // committed (plus the job taken, for an external runner), or the run's own
    // `activeRequests` registration committed.
    let accepted: Promise<void> | undefined;
    // Whether the `activeRequests` entry under this id is this dispatch's. One
    // refused earlier must leave a foreign owner's entry alone on the way out.
    let entryOwned = false;
    try {
      // `envelope.responseEmitter`: `undefined` means the host owns streaming,
      // `null` means fire-and-forget, and an emitter means the caller brings its
      // own. An external runner persists events to the shared store and the client
      // reads them from the GET stream, so a live stream here would stay empty.
      liveStream =
        envelope.responseEmitter === undefined && !runsExternally
          ? createLiveRequestStream({
              requestId,
              maxBufferSize: maxResponseBufferSize,
              maxRecordedValueBytes,
              sseHeartbeatMs
            })
          : null;

      // Always an emitter, so the runtime has somewhere to write items.
      responseEmitter =
        envelope.responseEmitter ??
        liveStream?.emitter ??
        createResponseEmitter({ requestId, maxRecordedValueBytes });

      // `dispatchLocal` carries context that does not serialize.
      if ("dispatchLocal" in runner) {
        // Held here because the admission decides when the run starts, and the
        // run's handle does not exist until then. The waiting branch below ignores
        // these and uses its enqueue-time writes instead.
        let markAccepted: () => void = () => {};
        let failAccepted: (error: unknown) => void = () => {};
        const inProcessAccepted = new Promise<void>((resolve, reject) => {
          markAccepted = resolve;
          failAccepted = reject;
        });
        // Unused on the waiting path, and by callers that only want `finished`.
        void inProcessAccepted.catch(() => {});

        /**
         * `abortHandoff` is the queued branch's controller. The run takes over
         * the controller itself rather than check its signal, so an abort landing
         * between the pre-start check and `runAction`'s registration is not lost.
         * Its incarnation lets the run tell its own cancel from another request's.
         */
        const startRun = (abortHandoff?: {
          controller: AbortController;
          incarnation?: string;
        }): Promise<ExecutionResult> => {
          // Stopped once a shared backend can no longer keep the place: another
          // process may take the key.
          const lost = held?.lost;
          const handle = (runner as InProcessRunner).dispatchLocal(
            dispatchEnvelope,
            {
              signal:
                lost === undefined || envelope.signal === undefined
                  ? (envelope.signal ?? lost)
                  : AbortSignal.any([envelope.signal, lost]),
              abortHandoff,
              responseEmitter,
              effectiveRuntimeConfig: {
                ...dispatchRuntimeConfig,
                voiceProvider: effectiveVoiceProvider
              }
            }
          );
          handle.accepted?.then(() => {
            entryOwned = true;
            markAccepted();
          }, failAccepted);
          return handle.finished;
        };

        // A dispatched request (source `internal` or `task`) takes this branch
        // under any policy. Its sender gets a handle once `accepted` resolves, and
        // later reads authorize off the record's `metadata.dispatch`, so the
        // record must be durable by then. The other branch accepts before the
        // record is written. Under `allow` the run still starts immediately.
        const isDispatched = isFrameworkStampedSource(envelope.source);

        // A `defer` run waits for its key as a `queue` run does.
        const waitsForKey =
          (decision.policy === "queue" || decision.policy === "defer") && decision.key !== undefined;
        if (isDispatched || waitsForKey) {
          // Registered here because the request can be cancelled before
          // `runAction` registers its own controller. `runAction` takes this one
          // over when it starts, and the `finally` below removes it on every exit.
          let queuedAbort = registerAbortController(requestId);
          // The run's own writes wait behind the key, so write a discoverable
          // `in_progress` record and entry now: the returned `requestId` must not
          // 404 on its stream while queued. `runAction` adopts the stub. If the
          // wait fails, the stub is settled rather than left `in_progress`.
          const ts = Date.now();
          // Ownership first, then the place, then the writes.
          const materialized = admitOwnedThen((admitted) =>
              materializeOwned(flow, dispatchEnvelope, admitted, {
                requestId,
                actionName: dispatchEnvelope.actionName,
                sessionId: dispatchEnvelope.sessionId,
                userId: dispatchEnvelope.userId,
                orgId: dispatchEnvelope.orgId,
                tenantId: dispatchEnvelope.tenantId,
                source: dispatchEnvelope.source ?? "http",
                input: dispatchEnvelope.input,
                metadata: dispatchEnvelope.metadata,
                startedAt: ts,
                lastHeartbeatAt: ts
              }, (incarnation) => {
                // Tagged the moment the record exists, because a cancel can land
                // from then on. Until then a fenced abort does not fire it.
                claimedIncarnation = incarnation;
                tagAbortController(requestId, queuedAbort, incarnation);
              })
            )
            .then(() => {
              entryOwned = true;
            })
            // `run` gives the place back, but only once materialization succeeds.
            .catch(releaseHeldAdmission);

          // Callers await this to know the record is discoverable, or that
          // materialization failed.
          accepted = materialized.then(() => undefined);

          // The host registered the entry, so it heartbeats it until the run
          // starts and `runAction`'s own timer takes over. Otherwise the stale
          // sweeper reaps a valid queued request.
          let queuedHeartbeat: ReturnType<typeof setInterval> | undefined;
          const stopQueuedHeartbeat = (): void => {
            if (queuedHeartbeat !== undefined) {
              clearInterval(queuedHeartbeat);
              queuedHeartbeat = undefined;
            }
          };

          const queuedHeartbeatMs = resolveQueuedHeartbeatMs(
            flow.request?.heartbeatIntervalMs
          );

          finished = materialized
            .then(() => {
              // A flow that disables heartbeats gets no queued timer either.
              if (queuedHeartbeatMs > 0) {
                queuedHeartbeat = setInterval(() => {
                  stores.activeRequests.heartbeat(requestId).catch(() => {});
                }, queuedHeartbeatMs);
                queuedHeartbeat.unref?.();
              }
              // Whether the run reached its turn. If the wait fails first, this
              // dispatch settles the stub.
              let started = false;
              // A fired controller is decided once. A fenced fire is a cancel of
              // the request this dispatch claimed: if another request has taken
              // the id since, the run adopts that one and starts on an unfired
              // controller. An unfenced fire (shutdown) stops whatever holds it.
              let handoffIncarnation = claimedIncarnation;
              let cancelFence: string | undefined;
              let decided: { controller: AbortController; outcome: Promise<boolean> } | undefined;
              const isCancelled = (): Promise<boolean> => {
                if (decided?.controller === queuedAbort) return decided.outcome;
                const fired = queuedAbort;
                const outcome = (async () => {
                  const holder = await stores.request.get(requestId).catch(() => undefined);
                  // Compared with the request the controller is for now: the
                  // claimed one, or the one a stale cancel handed it to.
                  const heldByAnother =
                    holder !== undefined &&
                    handoffIncarnation !== undefined &&
                    resolveRequestIncarnation(holder) !== handoffIncarnation;
                  const fencedOnly = wasFiredOnlyFenced(fired);
                  if (holder !== undefined && heldByAnother && fencedOnly) {
                    handoffIncarnation = resolveRequestIncarnation(holder);
                    queuedAbort = replaceAbortController(requestId, fired, handoffIncarnation);
                    watchWhileQueued();
                    return false;
                  }
                  cancelFence = fencedOnly ? handoffIncarnation : undefined;
                  return true;
                })();
                decided = { controller: fired, outcome };
                return outcome;
              };
              // On a shared backend this process renews a waiting place, so a
              // cancel withdraws the wait as it lands instead of at its turn.
              const withdrawn = new AbortController();
              const onQueuedAbort = (): void => {
                void isCancelled().then((cancelled) => {
                  if (cancelled && !started) withdrawn.abort();
                });
              };
              const watchWhileQueued = (): void => {
                // In memory a waiting place is not renewed, so the turn-time check
                // below is enough.
                if (started || !arbiter.arbitratesAcrossProcesses) return;
                if (queuedAbort.signal.aborted) onQueuedAbort();
                else queuedAbort.signal.addEventListener("abort", onQueuedAbort, { once: true });
              };
              watchWhileQueued();
              const cancelledBeforeStart = async (): Promise<never> => {
                await settleUnstartedRequest(stores, requestId, { status: "aborted" }, cancelFence);
                throw new Error(
                  `Request "${requestId}" was cancelled before it left the concurrency queue`
                );
              };
              // Set by now: materialization runs only once admitted.
              return held!.run(async () => {
                started = true;
                queuedAbort.signal.removeEventListener("abort", onQueuedAbort);
                // `runAction` re-registers and starts its own heartbeat from here.
                stopQueuedHeartbeat();
                // Cancelled while it waited. Re-read at the last moment before
                // anything runs: a run started after shutdown's drain would use
                // closed adapters.
                if (queuedAbort.signal.aborted && (await isCancelled())) {
                  return cancelledBeforeStart();
                }
                // Hand the controller down as well, for an abort that lands after
                // the check above.
                return startRun({ controller: queuedAbort, incarnation: handoffIncarnation });
              }, withdrawn.signal).catch(async (error: unknown) => {
                if (!started && withdrawn.signal.aborted) return cancelledBeforeStart();
                // The stub is this dispatch's own by now. A wait that failed
                // before its turn started no run, so it ends only the request this
                // dispatch claimed. A binding refusal comes from the run, which
                // adopted whatever held the id, so it ends that; left
                // `in_progress` it would be invisible to the sweeper once the
                // `finally` below removes the entry.
                if (!started) {
                  await settleUnstartedRequest(
                    stores,
                    requestId,
                    { status: "failed", cause: error },
                    claimedIncarnation
                  );
                } else if (
                  error instanceof FlowInstanceBindingMismatchError ||
                  error instanceof UserBindingMismatchError
                ) {
                  await settleUnstartedRequest(stores, requestId, {
                    status: "failed",
                    cause: error
                  });
                }
                throw error;
              });
            })
            .finally(() => {
              stopQueuedHeartbeat();
              // Removed on every exit, started or not. Idempotent with
              // `runAction`'s own deregistration.
              deregisterAbortController(requestId, queuedAbort);
            });
        } else {
          // `runAction` writes its own records here, so the place waits only on
          // ownership.
          finished = admitsAfterOwnership
            ? admitOwnedThen((_session, admitted) => admitted.run(startRun))
            : admitThen((admitted) => admitted.run(startRun));
          // A start that never happens must fail acceptance, not leave it pending.
          // Once the run has registered, both arms are no-ops.
          finished.then(markAccepted, failAccepted);
          accepted = inProcessAccepted;
        }
      } else {
        // The worker registers the request only when it starts, so write the record
        // and entry now: a stream GET that arrives first must not 404. The worker
        // adopts the stub.
        //
        // Nothing heartbeats the entry until the worker claims the job, so
        // `queuedAt` marks its age as queue wait. No timer here, unlike the branch
        // above: this process may be frozen once it responds.
        //
        // `acceptance` covers the writes and the enqueue, so a failed enqueue
        // rejects the 202. Until the job is enqueued the place is this dispatch's,
        // and every failure on the way gives it back.
        const ts = Date.now();
        const acceptance = admitOwnedThen((admitted) =>
            materializeOwned(flow, dispatchEnvelope, admitted, {
              requestId,
              actionName: dispatchEnvelope.actionName,
              sessionId: dispatchEnvelope.sessionId,
              userId: dispatchEnvelope.userId,
              orgId: dispatchEnvelope.orgId,
              tenantId: dispatchEnvelope.tenantId,
              source: dispatchEnvelope.source ?? "http",
              input: dispatchEnvelope.input,
              metadata: dispatchEnvelope.metadata,
              startedAt: ts,
              lastHeartbeatAt: ts,
              queuedAt: ts
            }, (incarnation) => {
              claimedIncarnation = incarnation;
            })
          )
          .then(async () => {
            entryOwned = true;
            const place = held?.place;
            // A `hold` place has its turn already; a `defer` job claims its key
            // once the key is free.
            const leaseTurn: LeaseTurn | undefined =
              decision.key === undefined
                ? undefined
                : decision.policy === "hold"
                  ? { kind: "now" }
                  : decision.policy === "defer"
                    ? { kind: "when-free", key: decision.key }
                    : undefined;
            const handle = await runner.dispatch({
              ...dispatchEnvelope,
              ...(place !== undefined ? { leasePlace: place } : {}),
              ...(leaseTurn !== undefined ? { leaseTurn } : {})
            });
            // The place is the job's now, and its worker renews it.
            held?.handOff(handle.finished);
            return handle;
          })
          // The job will never run, so its record is terminated rather than left
          // `in_progress` once the `finally` below removes the entry.
          .catch(releaseHeldAdmission);

        accepted = acceptance.then(() => undefined);
        finished = acceptance.then((handle) => handle.finished);
      }
    } catch (error) {
      // A synchronous throw before the hand-off to a run. In memory the release is
      // synchronous, so the key is free before the error leaves `dispatch`.
      if (held !== undefined) void held.release();
      liveStream?.close();
      throw error;
    }

    finished = finished.finally(() => {
      if (liveStream !== null) {
        liveStream.close();
      }
      // Safety net for when `runAction` did not deregister. Only for an entry this
      // dispatch owns: another one under this id is someone else's live work.
      if (entryOwned) {
        stores.activeRequests.deregister(requestId).catch(() => {});
      }
    });

    // The hook comes from `dispatchRuntimeConfig`, the config the run executes
    // under. The host's own could belong to another request scope, and a
    // freeze-after-response platform would then stop a detached child mid-run.
    registerBackgroundWork(
      finished,
      { requestId, flowKind: dispatchEnvelope.flowKind },
      dispatchRuntimeConfig.onBackgroundWork
    );

    // A caller may await only one of these, so mark both handled. Either still
    // rejects for a caller that awaits it.
    void finished.catch(() => {});
    void accepted?.catch(() => {});

    return {
      requestId,
      responseEmitter,
      liveStream,
      finished: finished as Promise<ExecutionResult>,
      accepted
    };
  };

  /**
   * Wait for this continuation's place inside `finished`, after the handle
   * returns, so a run that continues another request in its own session is not
   * blocked on its own place. A wait that ends before the run starts releases
   * only the caller's lease (`leaseId`); the answer stays on the parked request
   * for the sweep.
   */
  const startContinuationInTurn = async (
    { flow, record, orgId, sessionId }: { flow: FlowInstance; record: RequestRecord; orgId: string; sessionId: string },
    start: (signal?: AbortSignal) => Promise<ExecutionResult>,
    leaseId: string | undefined
  ): Promise<ExecutionResult> => {
    const decision =
      isExternalRunner && !arbitratesExternalDispatch
        ? { policy: "allow" as const, key: undefined }
        : continuationDecision(
            arbiter.resolve(flow, record.actionName, {
              requestId: record.id,
              flowKind: record.flowKind,
              actionName: record.actionName,
              input: record.input,
              userId: record.userId,
              sessionId,
              orgId,
              tenantId: record.tenantId,
              source: record.source,
              metadata: record.metadata
            })
          );
    if (decision.key === undefined || decision.policy === "allow") return start();
    let started = false;
    // The entry is registered before this wait, so keep it warm until the run's
    // own heartbeat takes over.
    const heartbeatMs = resolveQueuedHeartbeatMs(flow.request?.heartbeatIntervalMs);
    let heartbeat: ReturnType<typeof setInterval> | undefined;
    const stopHeartbeat = (): void => {
      if (heartbeat !== undefined) clearInterval(heartbeat);
      heartbeat = undefined;
    };
    if (heartbeatMs > 0) {
      heartbeat = setInterval(() => {
        stores.activeRequests.heartbeat(record.id).catch(() => {});
      }, heartbeatMs);
      heartbeat.unref?.();
    }
    try {
      const admission = await arbiter.admit(decision, record.id);
      return await admission.run(() => {
        started = true;
        stopHeartbeat();
        return start(admission.lost);
      });
    } catch (error) {
      if (!started) {
        logSafely(
          runtimeConfig.logger,
          "warn",
          "[flow-state] a continued request did not get its turn in its session; it stays parked with its resolution recorded, and the durability sweep continues it",
          { requestId: record.id, key: decision.key, error: summarizeForLog(error) }
        );
        if (leaseId !== undefined) {
          // The lease lapses on its own. The wait error is rethrown below.
          await stores.leases.release(record.id, leaseId).catch(() => {});
        }
      }
      throw error;
    } finally {
      stopHeartbeat();
    }
  };

  const continueRequest = async (
    opts: HostContinueRequestOptions
  ): Promise<ContinueRequestResult> => {
    const result = await continueRequestImpl({
      requestId: opts.requestId,
      resumeContext: opts.resumeContext,
      signal: opts.signal,
      responseEmitter: opts.responseEmitter,
      includeTrace: opts.includeTrace,
      stores,
      flowRegistry: registry,
      runtimeConfig,
      startRun: (run, start) => startContinuationInTurn(run, start, opts.leaseId)
    });

    // The resume route returns 202 without awaiting `finished`, so without this a
    // freeze-after-response platform stalls an inline run when the response is
    // sent. The `catch` marks `finished` handled for that caller.
    if (onBackgroundWork !== undefined) {
      registerBackgroundWork(result.finished, { requestId: opts.requestId });
      void result.finished.catch(() => {});
    }

    return result;
  };

  const validateDispatch = async (
    envelope: InboundRequestEnvelope
  ): Promise<void> => {
    refuseReservedAddress(envelope);
    const flow = registry.get(envelope.flowKind);
    if (flow === undefined) {
      throw new UnknownFlowError(envelope.flowKind);
    }
    // `resolve` validated the organization for inbound callers; this covers a
    // trusted direct submitter's envelope, before anything is written.
    const orgId = envelope.orgId ?? envelope.principal.orgId;
    if (!isValidOrgId(orgId)) {
      throw new OrgRequiredError(envelope.flowKind, "dispatch");
    }
    // Before the 202. Answered like an unknown address, so the caller cannot
    // probe which it was.
    if (pinRejectsCaller(flow.ownerPin, { userId: envelope.principal.userId, orgId })) {
      throw new UnknownFlowError(envelope.flowKind);
    }
  };

  const resolution = createPrincipalResolution({
    registry,
    resolvePrincipal,
    warn: (message, context) => logSafely(runtimeConfig.logger, "warn", message, context)
  });

  const resolve = async (
    context: PrincipalResolutionContext
  ): Promise<Principal> => (await resolution(context)).principal;

  return {
    registry,
    stores,
    resolvers: {
      model: runtimeConfig.modelResolver,
      principal: resolvePrincipal,
      // Router-level only, for adapter introspection. `dispatch` merges any
      // per-flow override.
      voice: runtimeConfig.voiceProvider
    },
    logger: runtimeConfig.logger,
    usesExternalRunner: isExternalRunner,
    arbitratesExternalDispatch,
    dispatch,
    continueRequest,
    validateDispatch,
    resolvePrincipal: resolve
  };
}
