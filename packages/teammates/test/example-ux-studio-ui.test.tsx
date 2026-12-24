/** The `ux-studio` example plugin's screens, built as the page builds them, over the real host. */
import "./example-plugin-dom"; // First: the DOM testing-library looks for.
import { rmSync } from "node:fs";
import { join } from "node:path";
import { useState } from "react";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeAll, describe, expect, it } from "vitest";
import { provideHostLibraries } from "@flow-state-dev/app/react";
import { FlowProvider } from "@flow-state-dev/react";
import * as workforce from "@flow-state-dev/workforce/browser";
import { closePlugins, loadScreen, openPlugin } from "./example-plugin-host";

const SLUG = "ux-studio";
beforeAll(() => provideHostLibraries({ "@flow-state-dev/workforce/browser": workforce }));
afterEach(async () => {
  cleanup();
  localStorage.clear();
  await closePlugins();
  // With no data folder named, as here, its pictures are in the working one.
  rmSync(join(process.cwd(), ".flow-state/data/app/ux-studio"), { recursive: true, force: true });
});

type PageProps = { item?: string; openPage: (key: string, item?: string) => void; openTask: () => void; openTeammate: () => void; openSheet: () => void };
/** The page, with Teammates' part played: opening it on another item. */
async function show() {
  const [app, Page] = await Promise.all([openPlugin(SLUG), loadScreen<PageProps>(SLUG, "main-page.tsx")]);
  const none = () => undefined;
  function Host() {
    const [item, setItem] = useState<string>();
    return (
      <FlowProvider userId="alice" baseUrl="" fetcher={app.fetcher}>
        <Page item={item} openPage={(_key, to) => setItem(to)} openTask={none} openTeammate={none} openSheet={none} />
      </FlowProvider>
    );
  }
  render(<Host />);
}

describe("ux-studio screens", () => {
  it("starts empty, shows a labelled sample with an idea to compare, and removes it in one press", { timeout: 30_000 }, async () => {
    await show();
    fireEvent.click(await screen.findByRole("button", { name: "Show me a sample" }, { timeout: 10_000 }));
    expect(await screen.findByText("Sample.", {}, { timeout: 10_000 })).toBeTruthy();
    fireEvent.click(screen.getByText("Say what the numbers ask for"));
    const slider = (await screen.findByRole("slider")) as HTMLInputElement;
    expect(slider.getAttribute("aria-valuetext")).toBe("100% idea");
    fireEvent.click(screen.getByRole("button", { name: "Now" }));
    expect(slider.getAttribute("aria-valuetext")).toBe("0% idea");
    // Nothing of a sample can be built.
    expect(screen.queryByRole("button", { name: /build/i })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: /Harbor Front Desk/ }));
    fireEvent.click(await screen.findByRole("button", { name: "Remove sample" }));
    expect(await screen.findByRole("button", { name: "Show me a sample" }, { timeout: 10_000 })).toBeTruthy();
  });

  it("says why an app couldn't be photographed, and keeps what was typed", { timeout: 30_000 }, async () => {
    await show();
    fireEvent.click(await screen.findByRole("button", { name: "New brainstorm" }, { timeout: 10_000 }));
    fireEvent.change(screen.getByLabelText("Address of the running app or page"), { target: { value: "ftp://files" } });
    fireEvent.change(screen.getByLabelText(/What should be better/), { target: { value: "Everything" } });
    const draw = (await screen.findByRole("button", { name: "Draw ideas" })) as HTMLButtonElement;
    await waitFor(() => expect(draw.disabled).toBe(false), { timeout: 10_000 });
    fireEvent.click(draw);
    expect((await screen.findByRole("alert", {}, { timeout: 10_000 })).textContent).toMatch(/Only http and https/);
    expect((screen.getByLabelText(/What should be better/) as HTMLTextAreaElement).value).toBe("Everything");
  });
});
