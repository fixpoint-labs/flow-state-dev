/**
 * After the right-rail inspector was removed, a click in the Stream tab must
 * jump to the Trace tab and open inline detail — the same contract the rail
 * used to serve for cross-tab selection.
 */
import { describe, it, expect } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import React, { useState } from "react";
import type { OutputItem } from "@flow-state-dev/core/items";

import { StreamView, type RequestGroup } from "../src/react/components/workspace/stream-view";
import { TraceView } from "../src/react/components/workspace/trace-view";
import { DebugProvider } from "../src/react/context/debug-context";
import { SelectionProvider } from "../src/react/context/selection-context";

const messageItem = {
  id: "msg-1",
  type: "message",
  status: "completed",
  requestId: "req-1",
  itemIndex: 0,
  ts: 1,
  role: "user",
  content: [{ type: "output_text", text: "Hello from stream" }],
  provenance: { blockName: "chat", blockInstanceId: "inst-chat", phase: "main" },
} as unknown as OutputItem;

function makeGroup(items: OutputItem[]): RequestGroup {
  return {
    requestId: "req-1",
    action: "sendMessage",
    status: "completed",
    startedAt: 1,
    items: items as RequestGroup["items"],
  };
}

function CrossTabHarness() {
  const [tab, setTab] = useState<"stream" | "trace">("stream");
  const groups = [makeGroup([messageItem])];

  return (
    <DebugProvider>
      <SelectionProvider onSelectOutsideTrace={() => setTab("trace")}>
        <div data-testid="active-tab">{tab}</div>
        {tab === "stream" ? (
          <StreamView requestGroups={groups} streamStatus="completed" />
        ) : (
          <TraceView requestGroups={groups} />
        )}
      </SelectionProvider>
    </DebugProvider>
  );
}

describe("Stream selection reveals detail on the Trace tab", () => {
  it("jumps to Trace and opens the item's inline detail when a Stream row is clicked", () => {
    render(<CrossTabHarness />);

    expect(screen.getByTestId("active-tab")).toHaveTextContent("stream");
    fireEvent.click(screen.getByText("Hello from stream"));

    expect(screen.getByTestId("active-tab")).toHaveTextContent("trace");
    expect(screen.getByTitle("Copy raw JSON")).toBeInTheDocument();
  });
});