// @vitest-environment happy-dom
/**
 * A plugin's screen that breaks as it goes away, or throws something that is no error, or never
 * finishes loading: the window stays. Each place a plugin draws in is left the way a user leaves it.
 * How one is contained is the app kit's (`packages/app/test/ui-slot.test.ts`).
 */
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { use, useEffect } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { App } from "../src/components/App";
import { PluginCards } from "../src/components/lines";
import type { WorkstationPanelTabProps, WorkstationReplyButtonProps } from "../src/components/fill-props";
import { stubServer, TestProvider } from "./stub-server";
import { scriptedServer } from "./scripted-server";
import { setUiFills } from "./ui-fills";

beforeEach(() => {
  setUiFills();
  history.replaceState(null, "", "/");
  vi.spyOn(console, "error").mockImplementation(() => undefined);
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const draw = () =>
  render(
    <TestProvider server={scriptedServer({ speed: 0.05 })} client={stubServer({}).client}>
      <PluginCards>
        <App />
      </PluginCards>
    </TestProvider>,
  );
/** Throws as it goes away, which nothing drawn beside it can catch. */
const useThrowsLeaving = (left: () => void) =>
  useEffect(
    () => () => {
      left();
      throw null;
    },
    [left],
  );
const composer = () => document.querySelector("textarea[data-composer]");

describe("a plugin's screen that breaks leaves the window standing", () => {
  it("when its sheet closes: the conversation keeps what it had", async () => {
    const left = vi.fn();
    setUiFills([
      { slot: "replyButtons", key: "open", component: ({ openSheet, ReplyButton }: WorkstationReplyButtonProps) => <ReplyButton onClick={() => openSheet("odd")}>Open odd</ReplyButton> },
      {
        slot: "sheets",
        key: "odd",
        title: "Odd",
        component: () => {
          useThrowsLeaving(left);
          return <p>odd sheet</p>;
        },
      },
    ]);
    draw();
    fireEvent.click((await screen.findAllByRole("button", { name: "Open odd" }))[0]!);
    const sheet = await screen.findByRole("dialog", { name: "Odd" });
    await within(sheet).findByText("odd sheet");
    const before = composer();
    fireEvent.click(within(sheet).getByRole("button", { name: /close/i }));
    await waitFor(() => expect(left).toHaveBeenCalled());
    expect(screen.queryByRole("dialog", { name: "Odd" })).toBeNull();
    // The sheet's own place was drawn afresh, and nothing else.
    expect(composer()).toBe(before);
    expect(before).not.toBeNull();
  });

  it("when a button under every reply goes with its conversation, for Settings", async () => {
    const left = vi.fn();
    setUiFills([
      {
        slot: "replyButtons",
        key: "odd",
        component: ({ ReplyButton }: WorkstationReplyButtonProps) => {
          useThrowsLeaving(left);
          return <ReplyButton onClick={() => undefined}>Odd</ReplyButton>;
        },
      },
    ]);
    draw();
    await screen.findAllByRole("button", { name: "Odd" });
    fireEvent.click(screen.getByRole("button", { name: "Settings" }));
    await waitFor(() => expect(left).toHaveBeenCalled());
    expect(await screen.findByRole("heading", { name: "Settings" })).toBeTruthy();
    expect(composer()).toBeNull();
  });

  it("when a tab of the panel closes", async () => {
    const left = vi.fn();
    setUiFills([
      {
        slot: "panelTabs",
        key: "odd",
        title: "Odd",
        component: (_: WorkstationPanelTabProps) => {
          useThrowsLeaving(left);
          return <p>odd tab</p>;
        },
      },
    ]);
    draw();
    fireEvent.click(await screen.findByRole("tab", { name: "Odd" }));
    await screen.findByText("odd tab");
    fireEvent.click(screen.getAllByRole("tab").find((tab) => tab.textContent !== "Odd" && tab.getAttribute("aria-selected") === "false")!);
    await waitFor(() => expect(left).toHaveBeenCalled());
    await waitFor(() => expect(composer()).not.toBeNull());
  });

  it("when a reply's button throws no error, or never finishes loading: the reply and the other buttons stay", async () => {
    const never = new Promise<never>(() => undefined);
    setUiFills([
      {
        slot: "replyButtons",
        key: "throws",
        component: () => {
          throw undefined;
        },
      },
      { slot: "replyButtons", key: "waits", component: () => use(never) },
      { slot: "replyButtons", key: "good", component: ({ ReplyButton }: WorkstationReplyButtonProps) => <ReplyButton onClick={() => undefined}>Good</ReplyButton> },
    ]);
    draw();
    expect((await screen.findAllByRole("button", { name: "Good" })).length).toBeGreaterThan(0);
    await act(async () => undefined);
    expect(composer()).not.toBeNull();
  });
});
