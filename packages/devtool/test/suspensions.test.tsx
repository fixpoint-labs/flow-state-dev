/**
 * Tests for the FIX-141 operator-UI surface: the SuspensionsView list/detail
 * pane, the suspension stream-item renderer, and the `suspended` status badge.
 * Mocks `useDevTool` to inject fake debug/recovery clients (the same idiom as
 * `use-session-requests.test.ts`).
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import React from "react";
import type { SuspensionRecord } from "@flow-state-dev/client";

const listSuspensions = vi.fn();
const resumeSuspension = vi.fn();
const answerSuspension = vi.fn();

const devToolState = {
  client: {
    sessions: { debug: { listSuspensions } },
    // A resume, addressed to the exact instance and request.
    flow: (flowId: string) => ({
      request: (requestId: string) => ({
        resume: async (body: unknown) => {
          const resumed = await resumeSuspension(flowId, requestId, body);
          return { id: (resumed as { requestId: string }).requestId };
        },
        // A user's stop is answered here: the route that answers it in any run.
        answer: async (body: unknown) => {
          await answerSuspension(flowId, requestId, body);
          return { id: requestId };
        },
      }),
    }),
  },
};

vi.mock("../src/react/context/devtool-context", () => ({
  useDevTool: () => devToolState,
}));

import { SuspensionsView } from "../src/react/components/workspace/suspensions-view";
import { StatusBadge } from "../src/react/components/shared/status-badge";
import { SuspensionItemView } from "../src/react/components/items/suspension-item";
import type { SuspensionItem } from "@flow-state-dev/core/items";

function pendingRecord(overrides: Partial<SuspensionRecord> = {}): SuspensionRecord {
  return {
    suspensionId: "sus_1",
    requestId: "req_1",
    flowKind: "chat",
    actionName: "ask",
    userId: "user_1",
    reason: "user_approval",
    allow: ["approve", "reject"],
    message: "Approve this draft?",
    status: "pending",
    blockInstanceId: "b1",
    stepIndex: 0,
    createdAt: 1000,
    ...overrides,
  };
}

describe("SuspensionsView", () => {
  beforeEach(() => {
    listSuspensions.mockReset().mockResolvedValue({ suspensions: [] });
    resumeSuspension.mockReset().mockResolvedValue({
      requestId: "req_2",
      originalRequestId: "req_1",
    });
    answerSuspension.mockReset().mockResolvedValue(undefined);
  });

  it("renders an empty state when there are no suspensions", async () => {
    render(<SuspensionsView sessionId="sess_1" />);
    await waitFor(() => {
      expect(screen.getByText(/No suspensions/i)).toBeInTheDocument();
    });
  });

  it("renders a pending user's stop and answers it via Approve, through the answer route", async () => {
    listSuspensions.mockResolvedValue({ suspensions: [pendingRecord()] });
    render(<SuspensionsView sessionId="sess_1" />);

    // Row appears (the list shows flowKind / reason, not the message).
    await waitFor(() => {
      expect(screen.getByText("chat")).toBeInTheDocument();
    });

    // Select the row to open the detail pane, then the message shows.
    fireEvent.click(screen.getByText("chat"));
    await waitFor(() => {
      expect(screen.getByText("Approve this draft?")).toBeInTheDocument();
    });

    const approve = await screen.findByRole("button", { name: "Approve" });
    fireEvent.click(approve);

    await waitFor(() => {
      expect(answerSuspension).toHaveBeenCalledWith("chat", "req_1", {
        suspensionId: "sus_1",
        action: "approve",
      });
    });
    expect(resumeSuspension).not.toHaveBeenCalled();
  });

  it("resumes a developer's own custom-reason stop through the resume route", async () => {
    listSuspensions.mockResolvedValue({ suspensions: [pendingRecord({ reason: "budget_check" })] });
    render(<SuspensionsView sessionId="sess_1" />);

    await waitFor(() => expect(screen.getByText("chat")).toBeInTheDocument());
    fireEvent.click(screen.getByText("chat"));
    fireEvent.click(await screen.findByRole("button", { name: "Reject" }));

    await waitFor(() => {
      expect(resumeSuspension).toHaveBeenCalledWith("chat", "req_1", { suspensionId: "sus_1", action: "reject" });
    });
    expect(answerSuspension).not.toHaveBeenCalled();
  });

  it("resumes through the record's own instance, not its kind", async () => {
    // Two copies of `engineer` suspend independently. Resuming through the kind
    // re-enters whichever one the registry holds under that name — which is not
    // the run that is waiting, and may be a run belonging to someone else's
    // workspace entirely.
    listSuspensions.mockResolvedValue({
      suspensions: [pendingRecord({ flowKind: "engineer", flowId: "engineer-b" })],
    });
    render(<SuspensionsView sessionId="sess_1" />);

    await waitFor(() => {
      expect(screen.getByText("engineer-b")).toBeInTheDocument();
    });
    fireEvent.click(screen.getByText("engineer-b"));

    const approve = await screen.findByRole("button", { name: "Approve" });
    fireEvent.click(approve);

    await waitFor(() => {
      expect(answerSuspension).toHaveBeenCalledWith(
        "engineer-b",
        "req_1",
        expect.objectContaining({ suspensionId: "sus_1", action: "approve" }),
      );
    });
  });

  it("resumes a record from before owners were recorded through its kind", async () => {
    // The only address such a record ever had, and the correct one for the
    // singleton it must have belonged to.
    listSuspensions.mockResolvedValue({ suspensions: [pendingRecord()] });
    render(<SuspensionsView sessionId="sess_1" />);

    await waitFor(() => expect(screen.getByText("chat")).toBeInTheDocument());
    fireEvent.click(screen.getByText("chat"));

    const approve = await screen.findByRole("button", { name: "Approve" });
    fireEvent.click(approve);

    await waitFor(() => {
      expect(answerSuspension).toHaveBeenCalledWith(
        "chat",
        "req_1",
        expect.objectContaining({ action: "approve" }),
      );
    });
  });

  it("shows the debug-disabled notice on a 403 gate", async () => {
    const { ClientHttpError } = await import("@flow-state-dev/client");
    listSuspensions.mockRejectedValue(
      new ClientHttpError("forbidden", {
        status: 403,
        body: { error: "debug_endpoints_disabled" },
      })
    );
    render(<SuspensionsView sessionId="sess_1" />);

    await waitFor(() => {
      expect(screen.getByText(/Debug endpoints are disabled/i)).toBeInTheDocument();
    });
  });
});

describe("StatusBadge (suspended)", () => {
  it("renders the suspended status", () => {
    render(<StatusBadge status="suspended" />);
    expect(screen.getByText("suspended")).toBeInTheDocument();
  });
});

describe("SuspensionItemView", () => {
  it("renders the message, reason, and status", () => {
    const item = {
      id: "i1",
      type: "suspension",
      status: "completed",
      requestId: "req_1",
      itemIndex: 0,
      ts: 0,
      provenance: {
        blockName: "approve",
        blockInstanceId: "b1",
        phase: "main",
      },
      suspensionId: "sus_1",
      suspensionStatus: "pending",
      reason: "user_approval",
      message: "Approve this draft?",
    } as unknown as SuspensionItem;

    render(<SuspensionItemView item={item} />);
    expect(screen.getByText("Approve this draft?")).toBeInTheDocument();
    expect(screen.getByText("user_approval")).toBeInTheDocument();
    expect(screen.getByText("pending")).toBeInTheDocument();
  });
});
