/**
 * DevToolPanel — legacy Resume button decision (FIX-865).
 *
 * The panel used to expose a single top-level "Resume" button gated on
 * `latestRequest.status === "interrupted"`, calling the JSON
 * the JSON `continue()` and relying on the shared GET-stream reconnect
 * to show progress. That's now redundant with (and a strictly narrower case
 * of) the per-row Continue action on `RequestSeparator` — which works for
 * any interrupted row (not just the latest), is source-gated, and streams
 * inline via `continue({ stream: true })`. Rather than keep two affordances for the
 * same action on two different code paths, the top-level button was removed
 * outright; this test locks that decision in.
 */
import { afterEach, describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, act, fireEvent } from "@testing-library/react";
import React from "react";
import { renderToString } from "react-dom/server";

const requestsState = {
  requests: [] as Array<Record<string, unknown>>,
  refresh: vi.fn(),
};

// Avoid the real client factories (which would hit the network via
// `refreshFlows`/`checkInterrupted`) — the panel's flows/config plumbing
// isn't what this test exercises.
const demoInstance = {
  id: "demo",
  kind: "demo",
  cardinality: "singleton" as const,
  requireUser: false,
  actions: [],
  actionSchemas: {},
};

const devToolState = {
  config: { userId: "u1" },
  client: {
    flows: vi.fn().mockResolvedValue([]),
    sessions: { list: vi.fn().mockResolvedValue([]) },
    requests: { interrupted: vi.fn().mockResolvedValue([]) },
    resources: { getResourceManifest: vi.fn().mockResolvedValue({ flowKind: "demo", resources: [] }) },
  },
  activeFlowId: "demo",
  activeFlow: demoInstance,
  activeSessionId: "sess_1",
  workspaceToken: 0,
  flows: [demoInstance],
  flowsLoading: false,
  flowsError: null,
  baseUrl: undefined,
  userIdControl: "internal" as const,
  autoRecoverInterrupted: false,
  dispatch: vi.fn(),
  refreshFlows: vi.fn(),
  setConfig: vi.fn(),
  selectInstance: vi.fn(),
  selectSession: vi.fn(),
  selectWorkspace: vi.fn(),
};

vi.mock("../src/react/context/devtool-context", () => ({
  DevToolProvider: ({ children }: { children: React.ReactNode }) => children,
  useDevTool: () => devToolState,
}));

vi.mock("../src/react/hooks/use-session-requests", () => ({
  useSessionRequests: () => requestsState,
}));

vi.mock("../src/react/hooks/use-action-dispatch", () => ({
  useActionDispatch: () => ({ sendAction: vi.fn(), isSending: false, lastResponse: null }),
}));

vi.mock("../src/react/hooks/use-request-stream", () => ({
  useRequestStream: () => ({
    streamState: null,
    streamStatus: "idle",
    items: [],
    error: null,
    lastSequenceNumber: 0,
  }),
}));

vi.mock("../src/react/hooks/use-replay", () => ({
  useReplay: () => ({
    replayState: { mode: null, requestId: null },
    isReplaying: false,
    replayFull: vi.fn(),
    replayFromCursor: vi.fn(),
    simulateReconnect: vi.fn(),
    clearReplay: vi.fn(),
  }),
}));

vi.mock("../src/react/hooks/use-live-mode", () => ({
  useLiveMode: () => ({
    liveMode: true,
    lockedOn: false,
    liveSubscriptionRequestId: null,
    pollingFallback: false,
    liveStatus: "idle",
    latestRequest: null,
    showToggle: false,
    toggleLiveMode: vi.fn(),
  }),
}));

vi.mock("../src/react/hooks/use-focus-revalidate", () => ({
  useFocusRevalidate: () => {},
}));

vi.mock("../src/react/hooks/use-continue-request", () => ({
  useContinueRequest: () => ({
    // Resolves, because the panel chains `.catch` onto it.
    continueRequest: vi.fn().mockResolvedValue(undefined),
    isContinuing: () => false,
  }),
}));

import { DevToolPanel } from "../src/react/DevToolPanel";

describe("DevToolPanel — legacy Resume button removed", () => {
  beforeEach(() => {
    requestsState.requests = [
      {
        id: "req_1",
        flowKind: "demo",
        actionName: "run",
        userId: "u1",
        status: "interrupted",
        source: "http",
        startedAtMs: 1,
        createdAt: 1,
        updatedAt: 1,
        items: [],
      },
    ];
    requestsState.refresh = vi.fn();
  });

  it("does not render a top-level Resume button even when the latest request is interrupted", async () => {
    await act(async () => {
      render(<DevToolPanel userId="u1" />);
    });

    expect(screen.queryByText("Resume")).not.toBeInTheDocument();
    expect(screen.queryByText("Resuming…")).not.toBeInTheDocument();
    expect(screen.queryByTitle("Resume interrupted request")).not.toBeInTheDocument();
  });

  it("still renders the per-row Continue action for the interrupted request instead", async () => {
    await act(async () => {
      render(<DevToolPanel userId="u1" />);
    });

    expect(screen.getByTitle("More actions")).toBeInTheDocument();
  });
});

describe("DevToolPanel — the Inventory tab is wired into the workspace", () => {
  it("appears for a session whose manifest lists an inventory collection, reading the open session's manifest", async () => {
    devToolState.client.resources.getResourceManifest.mockResolvedValue({
      flowKind: "demo",
      resources: [
        {
          ref: "orgWorkers",
          kind: "collection",
          scope: "org",
          pattern: "inventory/workers/*",
          hasClientData: true,
          client: { state: { read: true } },
        },
      ],
    });
    await act(async () => {
      render(<DevToolPanel userId="u1" />);
    });

    expect(await screen.findByRole("tab", { name: "Inventory" })).toBeInTheDocument();
    expect(devToolState.client.resources.getResourceManifest).toHaveBeenCalledWith("sess_1");
  });

  it("is absent when the manifest lists none", async () => {
    devToolState.client.resources.getResourceManifest.mockResolvedValue({ flowKind: "demo", resources: [] });
    await act(async () => {
      render(<DevToolPanel userId="u1" />);
    });

    expect(devToolState.client.resources.getResourceManifest).toHaveBeenCalledWith("sess_1");
    expect(screen.queryByRole("tab", { name: "Inventory" })).toBeNull();
    expect(screen.getByRole("tab", { name: "Tasks" })).toBeInTheDocument();
  });
});

describe("DevToolPanel — the rail leaves a block's detail to the Trace tab", () => {
  beforeEach(() => {
    devToolState.client.resources.getResourceManifest.mockResolvedValue({ flowKind: "demo", resources: [] });
    requestsState.requests = [
      {
        id: "req_1",
        flowKind: "demo",
        actionName: "run",
        userId: "u1",
        status: "completed",
        source: "http",
        startedAtMs: 1,
        createdAt: 1,
        updatedAt: 1,
        items: [
          {
            id: "trace-steer",
            type: "block_trace",
            status: "completed",
            requestId: "req_1",
            itemIndex: 0,
            ts: 1,
            provenance: { blockName: "steer-next", blockInstanceId: "inst-steer", phase: "main" },
            blockName: "steer-next",
            blockKind: "handler",
            blockInstanceId: "inst-steer",
            output: { kind: "inline", value: { verdict: "done" } },
          },
        ],
      },
    ];
  });

  it("opens the detail under the row on Trace, with no block panel in the rail", async () => {
    await act(async () => {
      render(<DevToolPanel userId="u1" />);
    });
    const traceTab = screen.getByRole("tab", { name: "Trace" });
    await act(async () => {
      fireEvent.mouseDown(traceTab, { button: 0 });
    });
    expect(traceTab).toHaveAttribute("aria-selected", "true");

    // A completed request that was never active renders collapsed.
    if (screen.queryByText("steer-next") === null) fireEvent.click(screen.getByText("run"));
    const toggle = screen.getByText("steer-next").closest("[aria-expanded]") as HTMLElement;
    fireEvent.click(toggle);

    expect(toggle).toHaveAttribute("aria-expanded", "true");
    // One copy button: the inline detail's. The rail renders none.
    const copies = screen.getAllByTitle("Copy block detail");
    expect(copies).toHaveLength(1);
    expect(document.getElementById(toggle.getAttribute("aria-controls")!)).toContainElement(copies[0]);
  });
});

describe("DevToolPanel — the detail column in a narrow page", () => {
  const width = window.innerWidth;
  afterEach(() => { window.innerWidth = width; });

  it("opens narrower to leave the stream its width, from the same first render a server makes", async () => {
    window.innerWidth = 1200;
    // A width read in the first render would differ from the server's, and React keeps the server's style on a mismatch.
    expect(renderToString(<DevToolPanel userId="u1" />)).toContain("width:500px");
    const { container } = render(<DevToolPanel userId="u1" />);
    await act(async () => {});
    const widths = [...container.querySelectorAll<HTMLElement>("[style]")].map((el) => el.style.width);
    expect(widths).toContain("340px");
    expect(widths).not.toContain("500px");
  });
});
