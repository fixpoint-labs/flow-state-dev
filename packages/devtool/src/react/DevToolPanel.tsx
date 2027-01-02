/**
 * `<DevToolPanel />`: mounts the full DevTool UI inside any framework app, filling its
 * container. The same layout the standalone `fsdev dev` shell renders.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ChevronLeft, ChevronRight, PanelLeft } from "lucide-react";
import type { OutputItem } from "@flow-state-dev/core/items";
import type { ChildSessionSummary } from "@flow-state-dev/client";

import { Button } from "./components/ui/button";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "./components/ui/tabs";

import { DevToolProvider, useDevTool, type UserIdControl } from "./context/devtool-context";
import { SelectionProvider } from "./context/selection-context";
import { DebugProvider } from "./context/debug-context";
import { TraceLookupProvider } from "./context/trace-context";

import { FlowRail } from "./components/flows/flow-rail";
import { SettingsSheet } from "./components/shared/settings-sheet";
import { StreamView, type RequestGroup } from "./components/workspace/stream-view";
import { TraceView } from "./components/workspace/trace-view";
import { TaskCollectionsView, type RowActions } from "./components/workspace/task-collections-view";
import type { RowDispatch } from "./components/workspace/task-row-actions";
import { DispatchRunNodes } from "./components/workspace/dispatch-run-nodes";
import { CoordinationView } from "./components/workspace/coordination-view";
import { SuspensionsView } from "./components/workspace/suspensions-view";
import {
  InventoryProvider,
  InventoryTabContent,
  InventoryTabTrigger,
} from "./components/workspace/inventory-view";
import { ActionBar } from "./components/workspace/action-bar";
import { LiveSwitch } from "./components/workspace/live-switch";
import { SessionContextPanel } from "./components/detail/session-context";
import { TokenUsageSummary } from "./components/detail/token-usage-summary";
import { FlowStateMark } from "./components/shared/flow-state-mark";
import { StorageSizeReadout } from "./components/shared/storage-size";
import { cn, shortSessionId } from "./lib/utils";
import { DEVTOOL_THEMES, THEME_ATTRIBUTE, useDevtoolTheme, type DevtoolTheme } from "./hooks/use-devtool-theme";

import { useRequestStream } from "./hooks/use-request-stream";
import { useActionDispatch } from "./hooks/use-action-dispatch";
import { useSessionRequests } from "./hooks/use-session-requests";
import { useReplay } from "./hooks/use-replay";
import { useContinueRequest } from "./hooks/use-continue-request";
import { useLiveMode } from "./hooks/use-live-mode";
import { usePoll } from "./hooks/use-poll";
import { useFocusRevalidate } from "./hooks/use-focus-revalidate";
import { useDispatchRuns } from "./hooks/use-dispatch-runs";
import { useReadFence } from "@flow-state-dev/react/internal";
import { flattenTaskItems } from "./lib/task-collection-state";
import { isRequestOpen, mergeRawItems, pickFurthestStatus, snapshotSupersedesLive } from "./lib/request-status";

const NAV_EXPANDED_WIDTH = 300;
const NAV_COLLAPSED_WIDTH = 64;
const NAV_MAX_WIDTH = 320;
const DETAIL_DEFAULT_WIDTH = 500;
const DETAIL_MIN_WIDTH = 280;
const DETAIL_MAX_WIDTH = 520;
const MAIN_MIN_WIDTH = 560;
/** How often the list is re-read while a Tasks-tab row's request runs; matches live mode's poll. */
const ROW_REQUEST_POLL_MS = 2000;

export type DevToolPanelProps = {
  /** Identity used for all DevTool client traffic. The host owns it. */
  userId: string;
  /**
   * Bearer token sent on flow requests, for debugging bearer-gated flows. `fsdev dev` passes
   * `devtool.bearerToken` from `fsdev.config.ts`.
   */
  bearerToken?: string;
  /** Optional API base URL; defaults to same-origin. */
  baseUrl?: string;
  /** Run an interrupted-request sweep on mount. Default false, so an embedded panel has no side effects in its host. */
  autoRecoverInterrupted?: boolean;
  /** `"host"` hides the userId editor, for embedded mounts. Default `"internal"`. */
  userIdControl?: UserIdControl;
  /** Optional outer class on the panel root. */
  className?: string;
  /** A session to open on mount, with the instance that owns it. The server's ownership check still decides. */
  openSessionId?: string;
  /** The theme the panel opens in until the viewer picks one in its header. Default `"night"`. */
  defaultTheme?: DevtoolTheme;
};

export function DevToolPanel({
  userId,
  bearerToken,
  baseUrl = "",
  autoRecoverInterrupted = false,
  userIdControl = "internal",
  className,
  openSessionId,
  defaultTheme,
}: DevToolPanelProps) {
  const initialConfig = useMemo(() => ({ userId, bearerToken }), [userId, bearerToken]);

  return (
    <DevToolProvider
      initialConfig={initialConfig}
      baseUrl={baseUrl}
      autoRecoverInterrupted={autoRecoverInterrupted}
      userIdControl={userIdControl}
      {...(openSessionId === undefined ? {} : { openSessionId })}
    >
      <DebugProvider>
        {/* `SelectionProvider` is inside `PanelContent`, keyed on the workspace visit. Debug toggles outlive a switch. */}
        <PanelContent className={className} defaultTheme={defaultTheme} />
      </DebugProvider>
    </DevToolProvider>
  );
}

function PanelContent({ className, defaultTheme }: { className?: string; defaultTheme?: DevtoolTheme }) {
  const [theme, setTheme] = useDevtoolTheme(defaultTheme);
  const {
    config,
    activeFlow,
    activeFlowId,
    activeSessionId,
    workspaceToken,
    client,
    selectWorkspace,
    sessionAddressError,
  } = useDevTool();
  const [navExpanded, setNavExpanded] = useState(true);
  const [navWidth, setNavWidth] = useState(NAV_EXPANDED_WIDTH);
  const [detailWidth, setDetailWidth] = useState(DETAIL_DEFAULT_WIDTH);
  // In a page narrower than the three columns, as inside another app, the detail column opens narrower, so the stream
  // isn't squeezed. Once mounted, not in the first render: a server-rendered page doesn't know the width.
  useEffect(() => {
    setDetailWidth(Math.min(DETAIL_DEFAULT_WIDTH, Math.max(DETAIL_MIN_WIDTH, window.innerWidth - MAIN_MIN_WIDTH - NAV_EXPANDED_WIDTH)));
  }, []);

  // The provider owns this: a restored session is installed only once the server confirms it
  // belongs to the selected instance.
  const effectiveSessionId = activeSessionId;

  // Staleness check for awaited callbacks. The fence mirrors its identity during render: a ref
  // synchronised in an effect would still name the session just left for a moment after a
  // switch commits. Keyed on the visit token too, because leaving an instance and coming back
  // restores the same session id.
  const sessionFence = useReadFence([workspaceToken, effectiveSessionId]);

  const { requests, refresh: refreshRequests } = useSessionRequests(effectiveSessionId);
  // Shared by the Tasks tab (a link per task) and the block tree (a node per run).
  const {
    dispatchRuns,
    truncation: dispatchRunsTruncation,
    isLoading: dispatchRunsLoading,
    error: dispatchRunsError,
    refresh: refreshDispatchRuns,
  } = useDispatchRuns(effectiveSessionId);
  const { sendAction, isSending, lastResponse } = useActionDispatch();

  const [activeRequestId, setActiveRequestId] = useState<string | null>(null);
  // Actions the person sent from this panel; the stream view goes to its end on each.
  const [sends, setSends] = useState(0);
  // The in-flight request sent from the action bar. Kept apart from `activeRequestId` because
  // only the user's own stream locks the Live toggle; one live mode subscribed to does not.
  const [dispatchedRequestId, setDispatchedRequestId] = useState<string | null>(null);
  const [liveItems, setLiveItems] = useState<Map<string, OutputItem[]>>(new Map());
  // Raw (uncollapsed) counterpart of `liveItems`, filled only by the per-row Continue action.
  const [liveRawItems, setLiveRawItems] = useState<Map<string, OutputItem[]>>(new Map());
  // The last raw log each request's stream delivered. Read once a request has finished, for
  // the traces its polled log lacks (a transient block's are never persisted).
  const [streamRawItems, setStreamRawItems] = useState<Map<string, OutputItem[]>>(new Map());
  // The requests Tasks-tab rows dispatched in this workspace; see the poll below.
  const [rowRequestIds, setRowRequestIds] = useState<ReadonlySet<string>>(new Set());

  const { replayState, isReplaying, replayFull, replayFromCursor, simulateReconnect, clearReplay } = useReplay();

  // Reset transient request state on every workspace transition. The item maps would otherwise
  // keep rendering the old workspace's items, and a leftover `dispatchedRequestId` would stop
  // live mode from subscribing in the session just opened.
  //
  // Done during render, not in an effect: an effect leaves one commit in which the new
  // `activeFlowId` is paired with the old `activeRequestId`, and the stream effect then asks
  // one instance for another's request.
  const [transientVisit, setTransientVisit] = useState(workspaceToken);
  if (transientVisit !== workspaceToken) {
    setTransientVisit(workspaceToken);
    setActiveRequestId(null);
    setDispatchedRequestId(null);
    setLiveItems(new Map());
    setLiveRawItems(new Map());
    setStreamRawItems(new Map());
    setRowRequestIds(new Set());
    clearReplay();
  }

  const streamRequestId = replayState.requestId ?? activeRequestId;
  // Bumped to re-attach the stream to the same request id: a resume or continue re-enters
  // under the original id, which the connect effect is keyed on.
  const [streamReconnectToken, setStreamReconnectToken] = useState(0);
  const handleSessionMetadataChanged = useCallback(() => {
    setSessionRefreshKey((k) => k + 1);
    setStateRefreshKey((k) => k + 1);
  }, []);

  const { streamState, streamStatus, items: streamItems } = useRequestStream({
    flowId: activeFlowId,
    requestId: streamRequestId,
    startingAfter: replayState.startingAfter,
    lastEventId: replayState.lastEventId,
    enabled: !!streamRequestId,
    reconnectToken: streamReconnectToken,
    onSessionMetadataChanged: handleSessionMetadataChanged,
  });

  const [stateRefreshKey, setStateRefreshKey] = useState(0);
  const [sessionRefreshKey, setSessionRefreshKey] = useState(0);

  // Refresh the open session: the transcript, the dispatch runs, and the state and resource
  // panels. Doesn't re-list sessions; callers that need that bump `sessionRefreshKey`.
  const refreshActiveSession = useCallback(() => {
    void refreshRequests();
    // Background work is never streamed into this session, so nothing else refreshes this list.
    void refreshDispatchRuns();
    setStateRefreshKey((k) => k + 1);
  }, [refreshRequests, refreshDispatchRuns]);

  // Refresh when the developer returns to the tab or window, unless a stream already keeps the
  // view fresh.
  useFocusRevalidate(
    useCallback(() => {
      refreshActiveSession();
      setSessionRefreshKey((k) => k + 1);
    }, [refreshActiveSession]),
    {
      enabled:
        !!effectiveSessionId &&
        streamStatus !== "streaming" &&
        streamStatus !== "connecting",
    },
  );

  const { liveMode, lockedOn, liveSubscriptionRequestId, liveStatus, showToggle, toggleLiveMode } =
    useLiveMode({
      requests,
      streamStatus,
      dispatchedRequestId,
      refreshRequests,
    });

  useEffect(() => {
    if (streamStatus === "completed" || streamStatus === "failed") {
      void refreshRequests();
      setStateRefreshKey((k) => k + 1);
      if (isReplaying) clearReplay();
      // Releasing the id unlocks the Live toggle and lets live mode pick up another request.
      setDispatchedRequestId(null);
    }
  }, [streamStatus, refreshRequests, isReplaying, clearReplay]);

  // Re-fetch the state and resource panels when state or resource changes stream in. By count,
  // so a batch triggers one refresh. `liveItems` is scanned too, because a per-row Continue
  // delivers only there.
  const lastStateMutationCountRef = useRef(0);
  useEffect(() => {
    let count = 0;
    for (const item of streamItems) {
      if (item.type === "state_change" || item.type === "resource_change") count++;
    }
    // `liveItems` holds a copy of `streamItems` under this id; counting both would refetch twice.
    for (const [id, items] of liveItems) {
      if (id === streamRequestId) continue;
      for (const item of items) {
        if (item.type === "state_change" || item.type === "resource_change") count++;
      }
    }
    if (count !== lastStateMutationCountRef.current) {
      lastStateMutationCountRef.current = count;
      if (count > 0) setStateRefreshKey((k) => k + 1);
    }
  }, [streamItems, liveItems, streamRequestId]);

  // Live mode subscribes to an external in-progress request. Drop partial items for it, so the
  // polled ones show if the stream can't connect.
  useEffect(() => {
    if (!liveSubscriptionRequestId) return;
    if (activeRequestId === liveSubscriptionRequestId) return;
    setLiveItems((prev) => {
      if (!prev.has(liveSubscriptionRequestId)) return prev;
      const next = new Map(prev);
      next.delete(liveSubscriptionRequestId);
      return next;
    });
    setActiveRequestId(liveSubscriptionRequestId);
  }, [liveSubscriptionRequestId, activeRequestId]);

  // Live mode turned off: close an auto-subscribed stream, but not one the user dispatched.
  useEffect(() => {
    if (liveMode) return;
    if (!activeRequestId) return;
    if (activeRequestId === dispatchedRequestId) return;
    if (replayState.requestId) return;
    setActiveRequestId(null);
  }, [liveMode, activeRequestId, dispatchedRequestId, replayState.requestId]);

  useEffect(() => {
    if (streamState === null || streamState.rawItems.length === 0) return;
    const { requestId, rawItems } = streamState;
    setStreamRawItems((prev) => {
      if (prev.get(requestId) === rawItems) return prev;
      const next = new Map(prev);
      next.set(requestId, rawItems);
      return next;
    });
  }, [streamState]);

  useEffect(() => {
    if (streamRequestId && streamItems.length > 0) {
      setLiveItems((prev) => {
        const next = new Map(prev);
        next.set(streamRequestId, [...streamItems]);
        return next;
      });
    }
  }, [streamRequestId, streamItems, workspaceToken]);

  const requestGroups: RequestGroup[] = useMemo(() => {
    // While the stream is connected its status is the truth, because the polled list refetches
    // only on terminal or refresh. Once it settles it can be frozen at `suspended`, so show
    // whichever side is furthest along. The stream slot holds one request at a time.
    const streamFor = (id: string) =>
      streamState != null && streamState.requestId === id ? streamState : undefined;
    const streamIsLive =
      streamStatus === "streaming" || streamStatus === "connecting";
    const groups: RequestGroup[] = [];
    for (const req of requests) {
      const liveStreamStatus = streamFor(req.id)?.status;
      const isWatched = liveStreamStatus !== undefined;
      const status = isWatched
        ? streamIsLive
          ? liveStreamStatus
          : pickFurthestStatus(liveStreamStatus, req.status)
        : req.status;
      // A finished request's polled log is complete; a live cache left by a
      // stream the panel has since moved off is not (see the helper).
      const settled = snapshotSupersedesLive(req.status, req.items, req.id === streamRequestId && streamIsLive);
      groups.push({
        requestId: req.id,
        action: req.actionName,
        status,
        startedAt: req.startedAtMs ?? req.createdAt,
        duration: req.completedAtMs && req.startedAtMs ? req.completedAtMs - req.startedAtMs : undefined,
        items: settled ? req.items! : (liveItems.get(req.id) ?? req.items ?? []),
        // A finished request: its polled log, plus the traces only a stream saw. Otherwise a
        // Continue action's own stream, then the watched stream, then the polled log, which can
        // lag behind a running request.
        rawItems: settled
          ? mergeRawItems(
              req.items!,
              liveRawItems.get(req.id) ?? streamFor(req.id)?.rawItems ?? streamRawItems.get(req.id),
            )
          : (liveRawItems.get(req.id) ??
            streamFor(req.id)?.rawItems ??
            // A request that persisted nothing (a transient refusal) isn't `settled`, yet its
            // stream may have seen its only trace.
            mergeRawItems(req.items ?? [], streamRawItems.get(req.id))),
        source: req.source,
        metadata: req.metadata,
      });
    }
    if (activeRequestId && !requests.find((r) => r.id === activeRequestId)) {
      groups.push({
        requestId: activeRequestId,
        action: lastResponse?.request.actionName ?? "action",
        status: streamFor(activeRequestId)?.status ?? "in_progress",
        startedAt: Date.now(),
        items: liveItems.get(activeRequestId) ?? [],
        rawItems: liveRawItems.get(activeRequestId) ?? streamFor(activeRequestId)?.rawItems ?? [],
      });
    }
    return groups;
  }, [requests, liveItems, liveRawItems, streamRawItems, activeRequestId, lastResponse, streamState, streamStatus, streamRequestId]);

  // Memoized here so the panels' own memos hold. Folding stays inside each panel, since only
  // the open tab is mounted. `requestGroups` is newest-first, and `flattenTaskItems` reorders
  // it because the fold settles same-millisecond ties by walk order.
  const taskItems = useMemo(() => flattenTaskItems(requestGroups), [requestGroups]);

  // Open a dispatch run as a session. A run recorded without an owner belongs to the instance
  // that started it, which is this one. Instance and session move in one update, or a render
  // would read the run from the wrong instance.
  const handleOpenDispatchRun = useCallback(
    (run: Pick<ChildSessionSummary, "id" | "flowId">) => {
      if (activeFlowId === null || effectiveSessionId === run.id) return;
      selectWorkspace(run.flowId ?? activeFlowId, run.id);
    },
    [effectiveSessionId, activeFlowId, selectWorkspace],
  );

  // Send an action, and answer with its request id or why the dispatch failed, so a Tasks-tab
  // row can follow its own request.
  //
  // Every call that starts work re-reads the dispatch runs: this one, `handleResumed` and
  // `handleContinue`. Replay starts none. A callback that runs after an `await` also checks
  // `sessionFence`, because the workspace can change underneath it; `useContinueRequest`
  // guards its own.
  const handleSendAction = useCallback(
    async (action: string, input: unknown): Promise<RowDispatch> => {
      if (!activeFlowId || !effectiveSessionId) return undefined;
      // `isCurrent`, not `begin`: two dispatches in one session are two requests, so a later
      // one must not retire an earlier one's answer.
      if (!sessionFence.isCurrent()) return undefined;
      // The person sent it: the stream goes to its end to show it.
      setSends((n) => n + 1);
      // At the start, so a dispatch that fails or drops can't skip the read.
      void refreshDispatchRuns();
      const response = await sendAction(activeFlowId, effectiveSessionId, action, input);
      // The workspace may have moved while this was in flight. Installing the ids now would
      // stream the old session's request under the new one.
      if (!sessionFence.isCurrent()) return undefined;
      // A dispatch that threw carries no request, only its message.
      if (response != null && !("request" in response)) {
        return { error: response.error };
      }
      if (response?.request.id) {
        setActiveRequestId(response.request.id);
        setDispatchedRequestId(response.request.id);
        return { requestId: response.request.id };
      }
      return undefined;
    },
    [activeFlowId, effectiveSessionId, sendAction, refreshDispatchRuns, sessionFence],
  );

  // The Tasks tab changes a task only through the flow's own actions. Each outcome is read from
  // the polled list: the stream holds one request at a time, and a transient block keeps no
  // trace.
  const runRowAction = useCallback(
    async (action: string, input: unknown): Promise<RowDispatch> => {
      const answer = await handleSendAction(action, input);
      if (answer !== undefined && "requestId" in answer) {
        const { requestId } = answer;
        setRowRequestIds((prev) => new Set(prev).add(requestId));
      }
      return answer;
    },
    [handleSendAction],
  );
  const rowOutcomeSources = useMemo(
    () => requests.map((req) => ({ requestId: req.id, status: req.status, result: req.result })),
    [requests],
  );
  const rowActions = useMemo<RowActions>(
    () => ({
      names: activeFlow?.actions ?? [],
      schemas: activeFlow?.actionSchemas,
      run: runRowAction,
      requests: rowOutcomeSources,
    }),
    [activeFlow?.actions, activeFlow?.actionSchemas, runRowAction, rowOutcomeSources],
  );

  // Re-read the list while any row's request is open or not listed yet, since only one request
  // is streamed. The streamed one is left out: its stream's end re-reads the list.
  const rowRequestRunning = useMemo(
    () =>
      [...rowRequestIds].some((id) => {
        if (id === streamRequestId && (streamStatus === "streaming" || streamStatus === "connecting")) {
          return false;
        }
        const request = requests.find((candidate) => candidate.id === id);
        return request === undefined || isRequestOpen(request.status);
      }),
    [rowRequestIds, requests, streamRequestId, streamStatus],
  );
  usePoll(rowRequestRunning, refreshRequests, ROW_REQUEST_POLL_MS);

  // After a suspension is resolved, re-attach the stream to the continued request, which keeps
  // its id.
  const handleResumed = useCallback(
    (requestId: string) => {
      // `SuspensionsView` calls this after an await, possibly once the session has changed, so
      // check before any write. `isCurrent`, not `begin`: this is no read, and taking a
      // sequence number would retire a dispatch still awaiting its response.
      if (!sessionFence.isCurrent()) return;
      setActiveRequestId(requestId);
      setDispatchedRequestId(requestId);
      // The id is unchanged, so the connect effect needs the token to re-run.
      setStreamReconnectToken((t) => t + 1);
      void refreshRequests();
      // A resumed run can start background work.
      void refreshDispatchRuns();
    },
    [refreshRequests, refreshDispatchRuns, sessionFence],
  );

  const handleContinueItems = useCallback(
    (requestId: string, items: OutputItem[], rawItems: OutputItem[]) => {
      setLiveItems((prev) => { const next = new Map(prev); next.set(requestId, items); return next; });
      setLiveRawItems((prev) => { const next = new Map(prev); next.set(requestId, rawItems); return next; });
    },
    [],
  );
  const { continueRequest, isContinuing } = useContinueRequest({
    client,
    flowId: activeFlowId,
    sessionId: effectiveSessionId,
    onItems: handleContinueItems,
    // The polled row still reads `interrupted` once the continuation settles.
    onSettled: () => void refreshRequests(),
  });

  const handleContinue = useCallback(
    (requestId: string) => {
      const req = requests.find((r) => r.id === requestId);
      // Seed from the raw log: the continuation store treats its seed as raw, so a collapsed one
      // would lose an earlier continuation's rows.
      const watched = streamState != null && streamState.requestId === requestId ? streamState : undefined;
      const existingItems =
        liveRawItems.get(requestId) ??
        watched?.rawItems ??
        liveItems.get(requestId) ??
        req?.items ??
        [];
      // A continuation can start background work. Read first, so one that hangs can't skip it.
      void refreshDispatchRuns();
      void continueRequest(requestId, existingItems).catch((err) => {
        console.error("[devtool] continue failed", err);
      });
    },
    [
      requests,
      liveItems,
      liveRawItems,
      streamState,
      continueRequest,
      refreshDispatchRuns,
    ],
  );

  const handleReplayFull = useCallback(
    (requestId: string) => {
      setLiveItems((prev) => { const next = new Map(prev); next.delete(requestId); return next; });
      // Raw items left by an earlier Continue take priority over the replay stream's, so clear
      // them.
      setLiveRawItems((prev) => { const next = new Map(prev); next.delete(requestId); return next; });
      replayFull(requestId);
    },
    [replayFull],
  );

  const handleReplayFromCursor = useCallback(
    (requestId: string) => {
      const items = liveItems.get(requestId) ?? [];
      setLiveRawItems((prev) => { const next = new Map(prev); next.delete(requestId); return next; });
      replayFromCursor(requestId, items.length);
    },
    [replayFromCursor, liveItems],
  );

  const handleReconnect = useCallback(
    (requestId: string) => {
      const items = liveItems.get(requestId) ?? [];
      setLiveRawItems((prev) => { const next = new Map(prev); next.delete(requestId); return next; });
      simulateReconnect(requestId, `${requestId}:${items.length}`);
    },
    [simulateReconnect, liveItems],
  );

  const onStartResize = (panel: "nav" | "detail", startClientX: number) => {
    const startNav = navWidth;
    const startDetail = detailWidth;
    const onMove = (event: MouseEvent) => {
      if (panel === "nav") {
        setNavWidth(Math.min(NAV_MAX_WIDTH, Math.max(NAV_COLLAPSED_WIDTH, startNav + (event.clientX - startClientX))));
      } else {
        const next = Math.max(DETAIL_MIN_WIDTH, Math.min(DETAIL_MAX_WIDTH, startDetail - (event.clientX - startClientX)));
        const maxDetail = Math.max(DETAIL_MIN_WIDTH, window.innerWidth - MAIN_MIN_WIDTH - (navExpanded ? navWidth : NAV_COLLAPSED_WIDTH));
        setDetailWidth(Math.min(next, maxDetail));
      }
    };
    const onUp = () => {
      window.removeEventListener("mousemove", onMove);
      window.removeEventListener("mouseup", onUp);
    };
    window.addEventListener("mousemove", onMove);
    window.addEventListener("mouseup", onUp);
  };

  const rootClass = ["fsd-devtool-panel", "h-full overflow-hidden bg-fs-surface text-fs-ink", className]
    .filter(Boolean)
    .join(" ");

  // Identity of this workspace visit, keying everything mounted below: an effect-based reset
  // there would show one frame of the previous workspace's content. The token is included so
  // that returning to an instance doesn't restore the subtree it left.
  const workspaceKey = `${activeFlowId ?? "none"}:${effectiveSessionId ?? "none"}:${workspaceToken}`;

  // The open tab. Selecting an item outside Trace jumps to Trace. A tab recorded under another
  // workspace key reads as Stream.
  const [tabVisit, setTabVisit] = useState<{ key: string; tab: string }>({ key: "", tab: "stream" });
  const activeTab = tabVisit.key === workspaceKey ? tabVisit.tab : "stream";
  const revealSelectionInTrace = useCallback(() => {
    setTabVisit((prev) => {
      if (prev.key === workspaceKey && prev.tab === "trace") return prev;
      return { key: workspaceKey, tab: "trace" };
    });
  }, [workspaceKey]);

  return (
    <TraceLookupProvider requestGroups={requestGroups}>
    <div className={rootClass} data-fs-theme={THEME_ATTRIBUTE[theme]}>
      <header className="flex h-11 select-none items-center gap-3.5 border-b border-fs-ink/30 bg-fs-sidebar px-3.5">
        <FlowStateMark className="h-[26px] w-[26px] shrink-0" />
        <h1 className="shrink-0 whitespace-nowrap text-sm font-bold tracking-[-.01em]">FSD DevTools</h1>
        <span className="shrink-0 border border-fs-ink/35 px-1.5 py-px font-fs-mono text-[10.5px] font-medium text-fs-ink3">
          v0.1.0
        </span>
        {activeFlowId ? (
          <>
            <span aria-hidden className="h-[18px] w-px bg-fs-ink/25" />
            <div className="flex min-w-0 items-center gap-2 font-fs-mono text-xs font-medium text-fs-ink3">
              <span className="shrink-0 whitespace-nowrap">{activeFlowId}</span>
              {effectiveSessionId ? (
                <>
                  <span className="text-fs-ink4">/</span>
                  <span className="truncate text-fs-ink">{shortSessionId(effectiveSessionId)}</span>
                </>
              ) : null}
            </div>
          </>
        ) : null}
        <div className="ml-auto flex min-w-0 items-center gap-3.5">
          {sessionAddressError === null ? null : (
            <p className="truncate font-fs-mono text-[11px] text-fs-red" role="status" data-testid="session-address-error">
              {sessionAddressError}
            </p>
          )}
          <StorageSizeReadout />
          <ThemeToggle theme={theme} onChange={setTheme} />
        </div>
      </header>

      <div className="flex h-[calc(100%-2.75rem)]">
        {/* Navigator */}
        <aside
          className="flex flex-col select-none border-r border-fs-ink/30 bg-fs-sidebar"
          style={{ width: navExpanded ? `${navWidth}px` : `${NAV_COLLAPSED_WIDTH}px` }}
        >
          <div className="p-2">
            <Button variant="ghost" size="sm" className="flex w-full justify-between h-7" onClick={() => setNavExpanded((c) => !c)}>
              <span className="inline-flex items-center gap-1.5">
                <PanelLeft className="h-3.5 w-3.5" />
                {navExpanded ? <span className="text-xs">Navigator</span> : null}
              </span>
              {navExpanded ? <ChevronLeft className="h-3.5 w-3.5" /> : <ChevronRight className="h-3.5 w-3.5" />}
            </Button>
          </div>

          {navExpanded && (
            <>
              {/* The rail owns its scroll container; `overflow-auto` here would nest a second scrollbar. */}
              <div className="min-h-0 flex-1 px-1">
                <FlowRail
                  sessionRefreshKey={sessionRefreshKey}
                  onRefreshActiveSession={refreshActiveSession}
                />
              </div>
              <div className="space-y-1 border-t border-fs-ink/20 px-2.5 py-2">
                <div className="flex items-center gap-2 px-1 py-1 font-fs-mono text-[11.5px] font-medium text-fs-ink2">
                  <span className="flex h-5 w-5 shrink-0 items-center justify-center border border-fs-ink text-[9.5px] uppercase">
                    {config.userId.slice(0, 2)}
                  </span>
                  <span className="truncate">{config.userId}</span>
                </div>
                <SettingsSheet />
              </div>
            </>
          )}
        </aside>

        <div
          role="separator"
          aria-orientation="vertical"
          className="relative z-10 -mx-0.5 w-1 shrink-0 cursor-col-resize bg-transparent hover:bg-fs-blue"
          onMouseDown={(e) => onStartResize("nav", e.clientX)}
        />

        {/*
          Do not remove this key. The readers below (`use-session-state`, `use-debug-resources`,
          `use-debug-resource-content`, `use-debug-collection-resources`, `use-list-suspensions`)
          have no fence of their own. Without the remount, a late response would show the previous
          instance's state, resources and approvals under the new one.

          The key covers a workspace change only. Two reads of the same identity can still resolve
          out of order; a reader that needs ordering needs `useReadFence`.
        */}
        <SelectionProvider key={workspaceKey} onSelectOutsideTrace={revealSelectionInTrace}>
        <InventoryProvider sessionId={effectiveSessionId}>
        {/* Main workspace */}
        <main className="flex min-w-0 min-h-0 flex-1 flex-col bg-fs-surface">
          <Tabs
            value={activeTab}
            onValueChange={(tab) => setTabVisit({ key: workspaceKey, tab })}
            className="flex flex-1 flex-col min-h-0 gap-0"
          >
            <div className="flex min-h-11 select-none items-end justify-between gap-4 border-b border-fs-ink/20 px-[18px]">
              <TabsList>
                <TabsTrigger value="stream">Stream</TabsTrigger>
                <TabsTrigger value="trace">Trace</TabsTrigger>
                <TabsTrigger value="coordination">Coordination</TabsTrigger>
                <TabsTrigger value="tasks">Tasks</TabsTrigger>
                <TabsTrigger value="suspensions">Suspensions</TabsTrigger>
                <InventoryTabTrigger />
              </TabsList>
              <div className="flex min-w-0 items-center gap-3 pb-[9px]">
                <SessionIdBadge sessionId={effectiveSessionId} />
                {(liveStatus !== "idle" || showToggle) && (
                  <LiveSwitch
                    on={lockedOn ? true : liveMode}
                    disabled={lockedOn}
                    status={liveStatus}
                    showToggle={showToggle}
                    onToggle={() => toggleLiveMode()}
                  />
                )}
              </div>
            </div>

            <TabsContent value="stream" className="flex-1 min-h-0 m-0">
              <StreamView
                requestGroups={requestGroups}
                streamStatus={streamStatus}
                isReplaying={isReplaying}
                onReplayFull={handleReplayFull}
                onReplayFromCursor={handleReplayFromCursor}
                onReconnect={handleReconnect}
                onContinue={handleContinue}
                isContinuing={isContinuing}
                sends={sends}
              />
            </TabsContent>

            <TabsContent value="trace" className="flex-1 min-h-0 m-0 overflow-auto">
              <TraceView requestGroups={requestGroups} />
              {/* The runs this session dispatched, collapsed. Nothing about a run is read until one is opened. */}
              <DispatchRunNodes
                runs={dispatchRuns}
                truncation={dispatchRunsTruncation}
                isLoading={dispatchRunsLoading}
                error={dispatchRunsError}
                onOpen={handleOpenDispatchRun}
              />
            </TabsContent>

            <TabsContent value="coordination" className="flex-1 min-h-0 m-0">
              <CoordinationView
                sessionId={effectiveSessionId}
                requestGroups={requestGroups}
                dispatchRuns={dispatchRuns}
                onOpenSession={handleOpenDispatchRun}
              />
            </TabsContent>

            <TabsContent value="tasks" className="flex-1 min-h-0 m-0 overflow-auto">
              <TaskCollectionsView
                items={taskItems}
                dispatchRuns={dispatchRuns}
                truncation={dispatchRunsTruncation}
                onOpenDispatchRun={handleOpenDispatchRun}
                rowActions={rowActions}
              />
            </TabsContent>

            <TabsContent value="suspensions" className="flex-1 min-h-0 m-0">
              <SuspensionsView
                sessionId={effectiveSessionId}
                onResumed={handleResumed}
              />
            </TabsContent>

            <InventoryTabContent sessionId={effectiveSessionId} />

            <div className="border-t border-fs-ink/25 bg-fs-inspector px-[18px] pt-2.5 pb-3.5">
              <ActionBar
                flowId={activeFlowId}
                sessionId={effectiveSessionId}
                availableActions={activeFlow?.actions ?? []}
                actionSchemas={activeFlow?.actionSchemas}
                onSendAction={handleSendAction}
                isSending={isSending}
              />
            </div>
          </Tabs>
        </main>
        </InventoryProvider>

        <div
          role="separator"
          aria-orientation="vertical"
          hidden={activeTab === "coordination"}
          className="relative z-10 -mx-0.5 w-1 shrink-0 cursor-col-resize bg-transparent hover:bg-fs-blue"
          onMouseDown={(e) => onStartResize("detail", e.clientX)}
        />

        {/* Hidden on the Coordination tab, which has its own side column, but kept mounted so it holds what it read. */}
        <aside
          className={cn("flex flex-col border-l border-fs-ink/30 bg-fs-inspector overflow-auto", activeTab === "coordination" && "hidden")}
          style={{ width: `${detailWidth}px` }}
        >
          <div className="flex-1 divide-y divide-fs-ink/20 [&>*]:px-4 [&>*]:py-3.5">
            <TokenUsageSummary requestGroups={requestGroups} />
            <SessionContextPanel sessionId={effectiveSessionId} refreshKey={stateRefreshKey} />
          </div>
        </aside>
        </SelectionProvider>
      </div>
    </div>
    </TraceLookupProvider>
  );
}

const THEME_LABELS: Record<DevtoolTheme, string> = { paper: "Paper", draft: "Draft", night: "Night" };

/** Header segmented switch between the three app themes. */
function ThemeToggle({ theme, onChange }: { theme: DevtoolTheme; onChange: (theme: DevtoolTheme) => void }) {
  return (
    <div role="radiogroup" aria-label="Theme" className="flex shrink-0 border border-fs-ink font-fs-mono text-[11px] font-medium">
      {DEVTOOL_THEMES.map((option) => {
        const active = option === theme;
        return (
          <button
            key={option}
            type="button"
            role="radio"
            aria-checked={active}
            onClick={() => onChange(option)}
            className={[
              "px-2.5 py-1 not-first:border-l not-first:border-fs-ink outline-none focus-visible:ring-2 focus-visible:ring-fs-blue/40",
              active ? "bg-fs-ink text-fs-paper" : "text-fs-ink hover:bg-fs-ink/5",
            ].join(" ")}
          >
            {THEME_LABELS[option]}
          </button>
        );
      })}
    </div>
  );
}

function SessionIdBadge({ sessionId }: { sessionId: string | null }) {
  const [copied, setCopied] = useState(false);

  if (!sessionId) {
    return (
      <span className="font-fs-mono text-[11px] text-fs-ink4">no session</span>
    );
  }

  const handleCopy = () => {
    void navigator.clipboard.writeText(sessionId);
    setCopied(true);
    window.setTimeout(() => setCopied(false), 1200);
  };

  const truncated = sessionId.length > 12 ? `${sessionId.slice(0, 8)}…${sessionId.slice(-4)}` : sessionId;

  return (
    <button
      type="button"
      onClick={handleCopy}
      title={`Session ID: ${sessionId}\nClick to copy`}
      className="group inline-flex items-center gap-2 border border-fs-ink/30 px-2 py-[3px] font-fs-mono text-[11px] font-medium text-fs-ink hover:border-fs-ink"
    >
      <span className="text-fs-ink4">session</span>
      <span>{truncated}</span>
      <span className="text-fs-ink3">{copied ? "copied" : "copy"}</span>
    </button>
  );
}
