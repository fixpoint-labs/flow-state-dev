/**
 * The action form: it shows what it sends, and sends nothing it doesn't show.
 */
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import type { ActionInputSchema } from "@flow-state-dev/client";

vi.mock("../src/react/context/debug-context", () => ({ useDebug: () => ({ isDebugMode: false, toggleDebugMode: vi.fn() }) }));

import { ActionBar } from "../src/react/components/workspace/action-bar";

const schemas: Record<string, ActionInputSchema> = {
  createTask: {
    type: "object",
    fields: {
      goal: { type: "string", required: true },
      labels: { type: "array", required: false },
      held: { type: "boolean", required: false },
      notify: { type: "boolean", required: false, default: true },
      attempts: { type: "number", required: false, default: 3 },
      status: { type: "enum", required: false, enumValues: ["open", "done"] },
    },
  },
  ping: { type: "object", fields: {} },
};

function setup(action = "createTask") {
  const onSend = vi.fn().mockResolvedValue(undefined);
  render(
    <ActionBar flowId="f" sessionId="s" availableActions={[action]} actionSchemas={schemas} onSendAction={onSend} isSending={false} />,
  );
  return { onSend, user: userEvent.setup() };
}
const send = () => screen.getByRole("button", { name: "Send action" });
const add = (name: string) => screen.getByRole("button", { name: `Add ${name}` });

describe("the action form", () => {
  it("starts with the required fields, and sends only those", async () => {
    const { onSend, user } = setup();
    expect(screen.queryByLabelText("labels")).toBeNull();
    // A field left out is the server's to default, so its default isn't sent either.
    expect(screen.queryByLabelText("attempts")).toBeNull();
    await user.type(screen.getByLabelText("goal"), "Ship it");
    await user.click(send());
    expect(onSend).toHaveBeenCalledWith("createTask", { goal: "Ship it" });
  });

  it("adds a field ready to type in, starting on its default, and takes it out again", async () => {
    const { onSend, user } = setup();
    await user.click(add("attempts"));
    expect(screen.getByLabelText("attempts")).toHaveFocus();
    expect(screen.getByLabelText("attempts")).toHaveValue(3);
    await user.click(screen.getByRole("button", { name: "Remove attempts" }));
    expect(add("attempts")).toHaveFocus();
    await user.type(screen.getByLabelText("goal"), "x");
    await user.click(send());
    expect(onSend).toHaveBeenCalledWith("createTask", { goal: "x" });
  });

  it("adds a yes-or-no set to the opposite of what leaving it out means", async () => {
    const { onSend, user } = setup();
    await user.click(add("held"));
    await user.click(add("notify"));
    await user.click(send());
    expect(onSend.mock.calls[0]![1]).toMatchObject({ held: true, notify: false });
  });

  it("does not send a choice that was added and not made", async () => {
    const { onSend, user } = setup();
    await user.click(add("status"));
    await user.click(send());
    expect(onSend.mock.calls[0]![1]).not.toHaveProperty("status");
  });

  it("sends on Enter from a text box, and not from Shift+Enter or a button", async () => {
    const { onSend, user } = setup();
    await user.type(screen.getByLabelText("goal"), "one{Shift>}{Enter}{/Shift}two");
    add("held").focus();
    await user.keyboard("{Enter}");
    expect(screen.getByRole("button", { name: "true" })).toBeInTheDocument();
    expect(onSend).not.toHaveBeenCalled();
    await user.type(screen.getByLabelText("goal"), "{Enter}");
    expect(onSend).toHaveBeenCalledWith("createTask", { goal: "one\ntwo", held: true });
  });

  it("keeps JSON as it was typed, says when a list isn't one yet, and clears it once sent", async () => {
    const { onSend, user } = setup();
    await user.click(add("labels"));
    const labels = () => screen.getByLabelText("labels");
    fireEvent.change(labels(), { target: { value: '["a",' } });
    expect(screen.getByText("Not a JSON list yet.")).toBeInTheDocument();
    fireEvent.change(labels(), { target: { value: '["a",  "b"]' } });
    expect(labels()).toHaveValue('["a",  "b"]');
    expect(screen.queryByText("Not a JSON list yet.")).toBeNull();
    await user.click(send());
    expect(onSend.mock.calls[0]![1]).toMatchObject({ labels: ["a", "b"] });
    await waitFor(() => expect(labels()).toHaveValue(""));
  });

  it("carries fields between the form and JSON, opening the ones JSON set", async () => {
    const { user } = setup();
    await user.type(screen.getByLabelText("goal"), "x");
    await user.click(screen.getByRole("tab", { name: "JSON" }));
    const json = screen.getByLabelText("Input as JSON");
    expect(JSON.parse((json as HTMLTextAreaElement).value)).toEqual({ goal: "x" });
    fireEvent.change(json, { target: { value: '{"goal":"y","attempts":5}' } });
    await user.click(screen.getByRole("tab", { name: "Form" }));
    expect(screen.getByLabelText("goal")).toHaveValue("y");
    expect(screen.getByLabelText("attempts")).toHaveValue(5);
  });

  it("says so when an action takes no input, and still sends it", async () => {
    const { onSend, user } = setup("ping");
    expect(screen.getByText("This action takes no input.")).toBeInTheDocument();
    await user.click(send());
    expect(onSend).toHaveBeenCalledWith("ping", {});
  });
});
