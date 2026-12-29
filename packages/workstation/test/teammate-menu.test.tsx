// @vitest-environment happy-dom
/**
 * A teammate is edited from the sidebar without opening its conversation
 * first: a right-click on it, in the list or pinned to the rail, offers Edit,
 * which opens that teammate's form, not the open one's.
 */
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { App } from "../src/components/App";
import { scriptedServer, ScriptedProvider } from "./scripted-server";

afterEach(() => {
  cleanup();
  window.localStorage.clear();
  window.history.replaceState(null, "", "/");
});

const listed = (name: string) => document.querySelector<HTMLElement>(`nav[aria-label="Workers"] [data-worker="${name}"]`)!;

async function draw() {
  const lab = scriptedServer({ speed: 0.05 });
  render(<ScriptedProvider server={lab}><App /></ScriptedProvider>);
  await screen.findByLabelText("Message Lead", undefined, { timeout: 3_000 });
  return lab;
}

async function pickEdit(on: HTMLElement) {
  fireEvent.contextMenu(on);
  fireEvent.click(await screen.findByRole("menuitem", { name: "Edit" }));
}

describe("a teammate's menu in the sidebar", () => {
  it("edits the teammate right-clicked, leaving the open conversation open, and gives focus back to it", async () => {
    const lab = await draw();
    await waitFor(() => expect(listed("Researcher")).toBeTruthy());
    await pickEdit(listed("Researcher"));
    const form = await screen.findByRole("form", { name: "Edit Researcher" });
    expect(screen.queryByRole("menu")).toBeNull();
    expect(screen.getByLabelText("Message Lead")).toBeTruthy();

    fireEvent.change(within(form).getByLabelText("Name of Researcher"), { target: { value: "Ada" } });
    await act(async () => void fireEvent.click(within(form).getByRole("button", { name: "Save" })));
    await waitFor(() => expect(listed("Ada")).toBeTruthy());
    expect(lab.rosterWrites.filter((w) => w.action === "edit").map((w) => w.input)).toEqual([{ id: "teammates.researcher", name: "Ada" }]);
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    await waitFor(() => expect(document.activeElement).toBe(listed("Ada")));
  });

  it("opens nothing when dismissed", async () => {
    await draw();
    fireEvent.contextMenu(listed("Researcher"));
    fireEvent.keyDown(await screen.findByRole("menu"), { key: "Escape" });
    await waitFor(() => expect(screen.queryByRole("menu")).toBeNull());
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("is on a teammate pinned to the rail too", async () => {
    await draw();
    fireEvent.click(screen.getByRole("button", { name: "Pin to the rail" }));
    await pickEdit(document.querySelector<HTMLElement>('[data-rail-pin="Lead"]')!);
    expect(await screen.findByRole("form", { name: "Edit Lead" })).toBeTruthy();
  });
});
