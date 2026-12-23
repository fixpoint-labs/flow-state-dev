/** The `dry-run` example plugin's screens, built as the page builds them, over the real host. */
import type { ComponentType } from "react";
import "./example-plugin-dom"; // First: the DOM testing-library looks for.
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { provideHostLibraries } from "@flow-state-dev/app/react";
import { FlowProvider } from "@flow-state-dev/react";
import { closePlugins, loadScreen, openPlugin } from "./example-plugin-host";
import { players, send, start, stored, TEXT } from "./example-dry-run-model";

const SLUG = "dry-run";
const KEYS = ["OPENAI_API_KEY", "AI_GATEWAY_API_KEY", "OPENROUTER_API_KEY"];
beforeAll(() => provideHostLibraries({}));
beforeEach(() => {
  localStorage.clear();
  // Whether the form is open to press depends on the machine's keys. No model is called with this one.
  vi.stubEnv("OPENAI_API_KEY", "test");
});
afterEach(async () => {
  vi.unstubAllEnvs();
  cleanup();
  await closePlugins();
});
const later = { timeout: 8_000 };

const open = async () => {
  const model = players();
  const [app, Sheet, Launch] = await Promise.all([openPlugin(SLUG, { model: model.resolver }), loadScreen(SLUG, "stage-sheet.tsx"), loadScreen(SLUG, "launch.tsx")]);
  const show = (fetcher = app.fetcher) =>
    render(
      <FlowProvider userId="alice" baseUrl="" fetcher={fetcher}>
        <Launch />
        <Sheet />
      </FlowProvider>,
    );
  return { app, show, ...model };
};
const plank = (name: string) => screen.findByRole("button", { name }, later);

describe("dry-run screens", () => {
  it("opens on a sample stopped at step 7, whose fix runs, and stores none of it", async () => {
    const { app, show } = await open();
    show();
    await screen.findByText("Sample.");
    expect(screen.getByRole("button", { name: "Step 7, stops here" })).toBeTruthy();
    expect(screen.getByText("I can't send this. I'm waiting on Legal, and nobody asked them.")).toBeTruthy();
    expect(screen.getByRole("heading", { name: "Step 7 falls apart. The plan never asks Legal." })).toBeTruthy();
    expect(screen.getByText("Nothing. No earlier step tells them anything.")).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "Act out the fixed plan" }));
    // It starts from the step that was added.
    expect(await screen.findByText("I read all of it. Two commas moved. Approved.")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Step 10" }));
    expect(screen.getByRole("heading", { name: "Marketing can go ahead now. It runs to the end." })).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "Hide sample" }));
    expect(screen.queryByText("Sample.")).toBeNull();
    expect((await stored(app)).phase).toBe("none");
  });

  it("walks the steps with the arrow keys, and gives nothing away before its step", async () => {
    const { show } = await open();
    show();
    fireEvent.click(await screen.findByRole("button", { name: "Play from the start" }));
    expect(screen.queryByText(/falls apart\. The plan/)).toBeNull();
    expect(screen.getByRole("button", { name: "Step 7" })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Pause" }));
    fireEvent.keyDown(screen.getByRole("button", { name: /^Step 1/ }), { key: "ArrowRight" });
    expect(document.activeElement?.getAttribute("aria-label")).toBe("Step 2, goes well");
    fireEvent.click(screen.getByRole("button", { name: "Step 7" }));
    expect(screen.getByRole("heading", { name: /Step 7 falls apart/ })).toBeTruthy();
  });

  it("acts out the user's own plan, from the form to the fixed plan", async () => {
    const { app, show } = await open();
    show();
    const form = await screen.findByLabelText("What's your plan?");
    fireEvent.change(form, { target: { value: TEXT } });
    await waitFor(() => expect((screen.getByRole("button", { name: "Act it out" }) as HTMLButtonElement).disabled).toBe(false), later);
    fireEvent.click(screen.getByRole("button", { name: "Act it out" }));
    expect(await screen.findByRole("heading", { name: "New prices" }, later)).toBeTruthy();
    fireEvent.click(await plank("Step 7"));
    expect(await screen.findByText("I can't send this. I'm waiting on Legal.", {}, later)).toBeTruthy();
    expect(await screen.findByText("Stops at step 7", {}, later)).toBeTruthy();
    expect(localStorage.getItem("dry-run.draft")).toBeNull();

    fireEvent.click(await screen.findByRole("button", { name: "Act out the fixed plan" }, later));
    fireEvent.click(await plank("Step 9"));
    expect(await screen.findByRole("heading", { name: "Marketing can go ahead now. It runs to the end." }, later)).toBeTruthy();
    expect((await stored(app)).steps).toHaveLength(9);
  }, 30_000);

  it("can't start a plan without the model's key, and says why", async () => {
    for (const key of KEYS) vi.stubEnv(key, undefined);
    const { show } = await open();
    show();
    fireEvent.change(await screen.findByLabelText("What's your plan?"), { target: { value: TEXT } });
    expect(await screen.findByText(/isn't set up yet\. Add its key in Settings/, {}, later)).toBeTruthy();
    expect((screen.getByRole("button", { name: "Act it out" }) as HTMLButtonElement).disabled).toBe(true);
  }, 20_000);

  it("takes “Not a problem” and its Undo, and follows another window", async () => {
    const { app, show } = await open();
    const { plan } = await start(app);
    show();
    fireEvent.click(await screen.findByRole("button", { name: "Not a problem" }));
    expect(screen.getByText("Missing, but you said it's not a problem: the terms approved.")).toBeTruthy();
    // The show can go on from there.
    expect(screen.getByRole("button", { name: "Play on" })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Undo" }));
    expect(screen.getByRole("button", { name: "Not a problem" })).toBeTruthy();
    await waitFor(async () => expect((await stored(app)).facts).toEqual([]), later);
    await waitFor(async () => expect((await stored(app)).version).toBe(plan.version + 2), later);

    await send(app, "edit", { edit: { do: "cover", step: "s7", on: true } });
    expect(await screen.findByText("Missing, but you said it's not a problem: the terms approved.", {}, later)).toBeTruthy();
  }, 20_000);

  it("stores an Undo after what it undoes, however slow that is", async () => {
    const { app, show } = await open();
    await start(app);
    let slow: (() => void) | undefined;
    let posts = 0;
    show(async (input, init) => {
      if (init?.method === "POST" && String(input).includes("edit") && ++posts === 1) await new Promise<void>((go) => (slow = go));
      return app.fetcher(input, init);
    });
    fireEvent.click(await screen.findByRole("button", { name: "Not a problem" }));
    await waitFor(() => expect(slow).toBeDefined(), later);
    fireEvent.click(screen.getByRole("button", { name: "Undo" }));
    // Time enough for the Undo to overtake it.
    await new Promise((go) => setTimeout(go, 500));
    expect(posts).toBe(1);
    slow!();
    await waitFor(() => expect(posts).toBe(2), later);
    await waitFor(async () => expect((await stored(app)).facts).toEqual([]), later);
    expect(await screen.findByRole("button", { name: "Not a problem" }, later)).toBeTruthy();
  }, 20_000);

  it("says so and shows what is stored when a change can't be saved", async () => {
    const { app, show } = await open();
    await start(app);
    let down = false;
    show((input, init) => (down && init?.method === "POST" ? Promise.reject(new Error("offline")) : app.fetcher(input, init)));
    const covered = await screen.findByRole("button", { name: "Not a problem" });
    down = true;
    fireEvent.click(covered);
    expect(await screen.findByText(/That wasn't confirmed/, {}, later)).toBeTruthy();
    expect(await screen.findByRole("button", { name: "Not a problem" }, later)).toBeTruthy();
  });

  it("offers a step without an answer again, and a plan that couldn't be read for a change", async () => {
    const { app, show, script } = await open();
    script.broken.add("Support answers customers");
    await start(app);
    show();
    const problem = await screen.findByText("Step 8 got no answer.");
    script.broken.clear();
    fireEvent.click(within(problem.closest("[role=alert]")!).getByRole("button", { name: "Try again" }));
    await waitFor(() => expect(screen.queryByText("Step 8 got no answer.")).toBeNull(), later);

    cleanup();
    script.reading = "fails";
    await start(app, (await stored(app)).id, "Some other plan");
    show();
    expect(await screen.findByText(/couldn't be read/)).toBeTruthy();
    // The plan is there to change at once.
    expect(document.activeElement).toBe(screen.getByDisplayValue("Some other plan"));

    // Something newer already written there stays.
    cleanup();
    localStorage.setItem("dry-run.draft", "A newer draft");
    show();
    expect(await screen.findByDisplayValue("A newer draft")).toBeTruthy();
  }, 20_000);

  it("adds its button only under a reply that holds a plan, and fills the form in without starting it", async () => {
    const { app, show, calls } = await open();
    const Button = (await loadScreen(SLUG, "reply-button.tsx")) as ComponentType<Record<string, unknown>>;
    const opened: string[] = [];
    const props = { openSheet: (key: string) => opened.push(key), ReplyButton: ({ onClick, children }: { onClick: () => void; children: string }) => <button onClick={onClick}>{children}</button> };
    const { rerender } = render(<Button {...props} text="Sure, I'll do that." />);
    expect(screen.queryByText("Dry run this")).toBeNull();
    rerender(<Button {...props} text={TEXT} />);
    fireEvent.click(screen.getByText("Dry run this"));
    expect(opened).toEqual(["dry-run/stage"]);
    cleanup();
    show();
    expect(await screen.findByLabelText("What's your plan?")).toHaveProperty("value", TEXT);
    expect(calls).toEqual([]);
    expect((await stored(app)).phase).toBe("none");
  });
});
