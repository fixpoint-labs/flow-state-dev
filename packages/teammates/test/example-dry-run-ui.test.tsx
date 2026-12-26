/** The `dry-run` example plugin's screens, built as the page builds them, over the real host. */
import type { ComponentType } from "react";
import "./example-plugin-dom"; // First: the DOM testing-library looks for.
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { viewRef } from "@flow-state-dev/client";
import { provideHostLibraries } from "@flow-state-dev/app/react";
import { FlowProvider } from "@flow-state-dev/react";
import { closePlugins, loadScreen, openPlugin } from "./example-plugin-host";
import { checker, send, start, stored, TEXT } from "./example-dry-run-model";

const SLUG = "dry-run";
const KEYS = ["OPENAI_API_KEY", "AI_GATEWAY_API_KEY", "OPENROUTER_API_KEY", "ANTHROPIC_API_KEY", "GOOGLE_GENERATIVE_AI_API_KEY"];
beforeAll(() => provideHostLibraries({}));
beforeEach(() => {
  localStorage.clear();
  // Whether the form is open to press depends on the machine's keys. No model is called with this one.
  for (const key of KEYS) vi.stubEnv(key, undefined);
  vi.stubEnv("OPENAI_API_KEY", "test");
});
afterEach(async () => {
  vi.unstubAllEnvs();
  cleanup();
  await closePlugins();
});
const later = { timeout: 8_000 };

const open = async () => {
  const model = checker();
  const [app, Sheet, Launch] = await Promise.all([openPlugin(SLUG, { model: model.resolver }), loadScreen(SLUG, "plan-sheet.tsx") as Promise<ComponentType<Record<string, unknown>>>, loadScreen(SLUG, "launch.tsx")]);
  const show = (fetcher = app.fetcher, props: Record<string, unknown> = {}) =>
    render(
      <FlowProvider userId="alice" baseUrl="" fetcher={fetcher}>
        <Launch />
        <Sheet {...props} />
      </FlowProvider>,
    );
  return { app, show, ...model };
};
const button = (name: string | RegExp) => screen.findByRole("button", { name }, later);
const press = async (name: string | RegExp) => fireEvent.click(await button(name));
const HEADLINE = "Legal needs to approve the new terms";
const cells = () => screen.getAllByRole("row").slice(1).map((line) => within(line).getAllByRole("cell").map((cell) => cell.textContent));

describe("dry-run screens", () => {
  it("opens on a form and an example whose gaps can be sorted out, and stores none of that", async () => {
    const { app, show } = await open();
    show();
    expect(await screen.findByText("Check a plan")).toBeTruthy();
    const example = within(await screen.findByRole("region", { name: "Example" }));
    expect(example.getByRole("heading", { name: "2 things would stop this plan, 1 to confirm" })).toBeTruthy();
    fireEvent.click(example.getByRole("button", { name: "Add as step 2" }));
    expect(example.getByRole("heading", { name: "1 thing would stop this plan, 1 to confirm" })).toBeTruthy();
    expect(example.getByText("In the plan").parentElement!.textContent).toBe("Legal needs to approve the new customer terms In the plan");
    // Nothing of an example can be handed over or checked.
    expect(screen.queryByRole("button", { name: /^Hand to |Check it again/ })).toBeNull();
    fireEvent.click(example.getByRole("button", { name: "Hide" }));
    expect(screen.queryByRole("region", { name: "Example" })).toBeNull();
    expect((await stored(app)).phase).toBe("none");
  });

  it("takes the user's own plan from the form to a clear check", async () => {
    const { app, show, script } = await open();
    show();
    fireEvent.change(await screen.findByLabelText("Your plan"), { target: { value: TEXT } });
    let go!: () => void;
    script.hold = new Promise((resolve) => (go = resolve));
    await waitFor(async () => expect(await button("Check the plan")).toHaveProperty("disabled", false), later);
    await press("Check the plan");
    // The steps are there before the check is.
    expect(await screen.findByText("Checking 4 steps for what's missing", {}, later)).toBeTruthy();
    expect(screen.queryByText(/would stop this plan/)).toBeNull();
    go();
    expect(await screen.findByRole("heading", { name: HEADLINE }, later)).toBeTruthy();
    expect(screen.getByText("Customers get terms that no lawyer has checked.")).toBeTruthy();
    expect(screen.getByRole("heading", { name: "1 thing would stop this plan" })).toBeTruthy();
    expect(cells()[2]).toEqual(["3", "Marketing emails the terms to every customerWaits for Legal", "Marketing"]);

    await press("Add as step 2");
    expect(cells()[1]).toEqual(["2", "Approve the new termsAdded", "Legal"]);
    script.findings = [];
    await press("Check it again");
    expect(await screen.findByText("1 in the plan. A check can miss what only you know.", {}, later)).toBeTruthy();
    expect(screen.getByRole("heading", { name: "Nothing left open" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Check it again" })).toBeNull();
    expect(localStorage.getItem("dry-run.draft")).toBeNull();
    expect((await stored(app)).steps).toHaveLength(5);
  }, 20_000);

  it("can't check without a model, and says why", async () => {
    vi.stubEnv("OPENAI_API_KEY", undefined);
    const { show } = await open();
    show();
    fireEvent.change(await screen.findByLabelText("Your plan"), { target: { value: TEXT } });
    expect(await screen.findByText(/no model to check it with/, {}, later)).toBeTruthy();
    expect(await button("Check the plan")).toHaveProperty("disabled", true);
  });

  it("names an owner in the table, and leaves it alone on Escape", async () => {
    const { app, show } = await open();
    await start(app);
    show();
    expect(await screen.findByText("Deadline: 1 March · 4 steps · 3 owners · 1 without an owner")).toBeTruthy();
    await press(/^Name an owner/);
    const field = screen.getByLabelText("Who does “Move everybody to the new prices”?");
    fireEvent.change(field, { target: { value: "Billing" } });
    fireEvent.keyDown(field, { key: "Escape" });
    expect(cells()[3]![2]).toBe("Name an owner");
    await press(/^Name an owner/);
    const again = screen.getByLabelText("Who does “Move everybody to the new prices”?");
    fireEvent.change(again, { target: { value: "Billing" } });
    fireEvent.submit(again);
    expect(cells()[3]![2]).toBe("Billing");
    await waitFor(async () => expect((await stored(app)).steps[3]!.who).toBe("Billing"), later);
  });

  it("copies a request for what is missing, by hand where the browser won't", async () => {
    const { app, show } = await open();
    await start(app);
    show();
    const copy = vi.spyOn(navigator.clipboard, "writeText").mockResolvedValue();
    await press("Write a request");
    const request = screen.getByLabelText("Request to Legal") as HTMLTextAreaElement;
    expect(request.value).toContain("Could you approve the new terms?");
    fireEvent.change(request, { target: { value: "Hi Lee, can you approve the terms?" } });
    await press("Copy the request");
    await button("Copied");
    expect(copy.mock.calls[0]![0]).toBe("Hi Lee, can you approve the terms?");
    copy.mockRejectedValue(new Error("Not allowed."));
    await press("Copied");
    expect(((await screen.findByLabelText("Copy this by hand")) as HTMLTextAreaElement).value).toBe("Hi Lee, can you approve the terms?");
  });

  it("hands the plan to the team, after the user has read the message", async () => {
    const { app, show } = await open();
    await start(app);
    const opened: string[] = [];
    show(app.fetcher, { openTeammate: (id: string) => opened.push(id) });
    await press(/^Hand to /);
    const message = screen.getByLabelText(/^Message to /);
    expect((message as HTMLTextAreaElement).value).toContain("- Legal needs to approve the new terms (step 3)");
    fireEvent.change(message, { target: { value: "Please file these tasks." } });
    await press("Send");
    await screen.findByText(/has this plan/, {}, later);
    await press("Open it");
    expect(opened).toEqual(["teammates.chief-of-staff"]);
    const sessions = (await app.client().view(viewRef("workforce-roster", "workerSessions"), { worker: "teammates.chief-of-staff" } as never)).value as { id: string }[];
    expect(sessions).toHaveLength(1);
    expect(JSON.stringify(await app.client().sessions.state(sessions[0]!.id, { includeItems: true } as never))).toContain("Please file these tasks.");
  }, 20_000);

  it("won't send a message about a plan that has changed since, and says when it is a newer version", async () => {
    const { app, show } = await open();
    await start(app);
    show();
    await press(/^Hand to /);
    await press("Not needed");
    expect(await button("Send")).toHaveProperty("disabled", true);
    await press("Write it again");
    expect((screen.getByLabelText(/^Message to /) as HTMLTextAreaElement).value).not.toContain("Still open");
    await press("Send");
    await screen.findByText(/has this plan/, {}, later);
    expect(screen.queryByRole("button", { name: /^Hand to / })).toBeNull();
    await press(/^Undo/);
    await press(/^Hand to /);
    expect((screen.getByLabelText(/^Message to /) as HTMLTextAreaElement).value).toContain("a newer version of the plan");
  }, 20_000);

  it("keeps what was written when another window started a plan meanwhile", async () => {
    const { app, show } = await open();
    const { plan } = await start(app);
    show();
    await press("New plan");
    fireEvent.change(screen.getByLabelText("Your plan"), { target: { value: "My long new plan\nwith two lines" } });
    await waitFor(async () => expect(await button("Check the plan")).toHaveProperty("disabled", false), later);
    const { plan: theirs } = await start(app, plan.id);
    await new Promise((go) => setTimeout(go, 2_500));
    await press("Check the plan");
    expect(await screen.findByText(/another window/, {}, later)).toBeTruthy();
    expect(screen.getByLabelText("Your plan")).toHaveProperty("value", "My long new plan\nwith two lines");
    expect((await stored(app)).id).toBe(theirs.id);
  }, 20_000);

  it("keeps the results of an earlier check when a new one fails", async () => {
    const { app, show, script } = await open();
    const { plan } = await start(app);
    await send(app, "edit", { edit: { do: "own", id: plan.id, step: plan.steps[3]!.id, who: "Billing" } });
    script.findings = "fails";
    show();
    await press("Check it again");
    expect(await screen.findByText(/The check didn't finish/, {}, later)).toBeTruthy();
    expect(screen.getByRole("heading", { name: HEADLINE })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Copy the plan" })).toBeTruthy();
  }, 20_000);

  it("draws the same on a page of its own", async () => {
    const { app, script } = await open();
    script.findings = [];
    await start(app);
    const Page = await loadScreen(SLUG, "main-page.tsx");
    render(
      <FlowProvider userId="alice" baseUrl="" fetcher={app.fetcher}>
        <Page />
      </FlowProvider>,
    );
    expect(await screen.findByRole("heading", { name: "Nothing is missing" }, later)).toBeTruthy();
  });

  it("takes an answer and its Undo in that order, however slow the first is, and follows another window", async () => {
    const { app, show } = await open();
    const { plan } = await start(app);
    let slow: (() => void) | undefined;
    let posts = 0;
    show(async (input, init) => {
      if (init?.method === "POST" && String(input).includes("edit") && ++posts === 1) await new Promise<void>((go) => (slow = go));
      return app.fetcher(input, init);
    });
    await press("Not needed");
    expect(screen.getByRole("button", { name: /^Undo/ })).toBeTruthy();
    await waitFor(() => expect(slow).toBeDefined(), later);
    await press(/^Undo/);
    // Time enough for the Undo to overtake it.
    await new Promise((go) => setTimeout(go, 500));
    expect(posts).toBe(1);
    slow!();
    await waitFor(async () => expect(await stored(app)).toMatchObject({ version: plan.version + 2, gaps: [{ state: "open" }] }), later);

    await send(app, "edit", { edit: { do: "settle", gap: plan.gaps[0]!.id, as: "settled" } });
    expect(await screen.findByRole("button", { name: /^Undo/ }, later)).toBeTruthy();
  }, 20_000);

  it("says so and shows what is stored when a change can't be saved", async () => {
    const { app, show } = await open();
    await start(app);
    let down = false;
    show((input, init) => (down && init?.method === "POST" ? Promise.reject(new Error("offline")) : app.fetcher(input, init)));
    const settled = await button("Already settled");
    down = true;
    fireEvent.click(settled);
    expect(await screen.findByText(/That wasn't confirmed/, {}, later)).toBeTruthy();
    expect(await button("Already settled")).toBeTruthy();
  });

  it("offers a check that failed again, and a plan that couldn't be read for a change", async () => {
    const { app, show, script } = await open();
    script.findings = "fails";
    await start(app);
    show();
    await screen.findByText(/The check didn't finish\. The model/);
    script.findings = [];
    await waitFor(async () => {
      fireEvent.click(await button("Try again"));
      expect(await screen.findByText(/Every step gets what it needs/)).toBeTruthy();
    }, later);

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

  it("opens the plan's own steps to edit, and keeps what was settled", async () => {
    const { app, show, calls } = await open();
    await start(app);
    show();
    await press("Already settled");
    await press("Edit");
    const field = screen.getByLabelText("Your plan") as HTMLTextAreaElement;
    expect(field.value).toBe("New prices\nDeadline: 1 March\n\nAlready agreed:\n- The budget is approved\n\nSteps:\n1. Product writes the new terms\n2. Design draws the price page\n3. Marketing emails the terms to every customer\n4. Move everybody to the new prices");
    await waitFor(async () => expect(await button("Check the plan")).toHaveProperty("disabled", false), later);
    await press("Check the plan");
    await waitFor(() => expect(calls.filter((call) => call.kind === "review")).toHaveLength(2), later);
    expect(calls.at(-1)!.user).toContain("Legal: the new terms approved");
    expect(await screen.findByRole("button", { name: /^Undo/ }, later)).toBeTruthy();
  }, 20_000);

  it("adds its button only under a reply that holds a plan, and fills the form in without starting it", async () => {
    const { app, show, calls } = await open();
    const Button = (await loadScreen(SLUG, "reply-button.tsx")) as ComponentType<Record<string, unknown>>;
    const opened: string[] = [];
    const props = { openSheet: (key: string) => opened.push(key), ReplyButton: ({ onClick, children }: { onClick: () => void; children: string }) => <button onClick={onClick}>{children}</button> };
    const { rerender } = render(<Button {...props} text="Sure, I'll do that." />);
    expect(screen.queryByText("Check this plan")).toBeNull();
    rerender(<Button {...props} text={TEXT} />);
    fireEvent.click(screen.getByText("Check this plan"));
    expect(opened).toEqual(["dry-run/main"]);
    cleanup();
    show();
    expect(await screen.findByLabelText("Your plan")).toHaveProperty("value", TEXT);
    expect(calls).toEqual([]);
    expect((await stored(app)).phase).toBe("none");
  });
});
