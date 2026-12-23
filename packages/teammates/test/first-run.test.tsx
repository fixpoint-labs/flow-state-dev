// @vitest-environment happy-dom
/**
 * A first run teaches (FIX-2403): a strip over the conversation says what the
 * lab works on and with, its header says which of its coders can run, and an empty
 * conversation names who its worker hands work to, from the roster and the
 * declared delegates as read, and offers lines that fill the composer without
 * sending them.
 */
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import type { Client } from "@flow-state-dev/client";
import { CODER_FLOW } from "@flow-state-dev/harness-manager/browser";
import type { RosterEntry } from "@flow-state-dev/workforce/browser";
import { App } from "../src/components/App";
import { emptyLine, sidebarGroups, starterLines } from "../src/lib/first-run";
import { scriptedServer, ScriptedProvider, rosterEntry } from "./scripted-server";

afterEach(() => {
  cleanup();
  window.localStorage.clear();
  window.history.replaceState(null, "", "/");
});

const row = (id: string, name: string, extra: Partial<RosterEntry> = {}): RosterEntry => rosterEntry({ id, name, ...extra });
const coder = { flow: CODER_FLOW, userSession: "none" } as const;
const context = (delegates: Record<string, "all" | string[]>, plugins: Record<string, string> = {}) => ({ folder: "/x", folderProblem: null, coding: { on: true as const }, githubProblem: null, model: "m", models: [], setup: null, checks: [], delegates, plugins });

/** A client whose lab-context and readiness reads are changed by `edit`. */
const editedReads = (lab: ReturnType<typeof scriptedServer>, edit: (view: string, value: unknown) => unknown) =>
  ({
    ...lab.client,
    view: async (ref: { view: string }, input: unknown, options?: unknown) => {
      const read = await lab.client.view(ref as never, input as never, options as never);
      return { ...read, value: edit(ref.view, read.value) };
    },
  }) as unknown as Client;

describe("the first run's lines", () => {
  it("names the delegates it is given, so two teams read differently", () => {
    const lead = row("t.lead", "Lead");
    const one = [row("t.scout", "Scout"), row("t.forge", "Forge", coder)];
    const two = [row("t.scribe", "Scribe"), row("t.anvil", "Anvil", coder)];
    expect(emptyLine(lead, one)).toBe("Lead runs the work with you: it asks Scout and starts coding tasks on Forge. This is your one conversation with it.");
    expect(emptyLine(lead, two)).toContain("asks Scribe and starts coding tasks on Anvil");
    expect(starterLines(lead, two)).toContain("Ask Scribe to look into something for me");
    // With one coder it is named; with several, only the preferred one: naming another would be a pick nobody made.
    expect(starterLines(lead, two)).toContain("Have Anvil make a small change in the working folder");
    const several = [...two, row("t.forge", "Forge", coder)];
    expect(starterLines(lead, several)).toContain("Make a small change in the working folder");
    expect(starterLines({ ...lead, settings: { preferredCoder: "t.forge" } }, several)).toContain("Have Forge make a small change in the working folder");
    expect(emptyLine(row("t.scout", "Scout", { description: "Finds facts." }), [])).toBe("Say hello to Scout. This is your one conversation with it. Finds facts.");
  });
});

describe("a delegate that isn't for talking to and isn't a coder", () => {
  const lead = row("t.lead", "Lead");
  const builder = row("t.builder", "Builder", { userSession: "none" });

  it("takes tasks: it is neither asked nor given coding tasks", () => {
    expect(emptyLine(lead, [builder])).toBe("Lead runs the work with you: it hands tasks to Builder. This is your one conversation with it.");
    expect(emptyLine(lead, [builder, row("t.scout", "Scout"), row("t.forge", "Forge", coder)])).toContain("it asks Scout, hands tasks to Builder and starts coding tasks on Forge.");
  });

  it("is in no line that offers to ask it something", () => {
    expect(starterLines(lead, [builder])).toEqual(["What can the team do for me?"]);
    expect(starterLines(lead, [builder, row("t.scout", "Scout")])).toContain("Ask Scout to look into something for me");
  });
});

describe("the sidebar's groups", () => {
  const lead = row("t.lead", "Lead");
  const roster = [lead, row("t.scout", "Scout"), row("t.other", "Other")];
  const ids = (groups: ReturnType<typeof sidebarGroups>) => ({ delegates: groups.delegates.map((w) => w.id), team: groups.team.map((w) => w.id) });

  it("moves every worker that declares no delegates, even one the lead's list leaves out", () => {
    // Other is in no lead's list: it still hands nothing on, so it is a delegate, not a lead.
    expect(ids(sidebarGroups(roster, context({ "t.lead": ["t.scout"] })))).toEqual({ delegates: ["t.scout", "t.other"], team: ["t.lead"] });
    expect(ids(sidebarGroups(roster, context({ "t.lead": "all" })))).toEqual({ delegates: ["t.scout", "t.other"], team: ["t.lead"] });
  });

  it("puts a plugin's workers under that plugin, whatever they hand on, and nowhere else", () => {
    const from = { "t.scout": "field-crew", "t.lead": "newsroom", "t.gone": "old-plugin" };
    const groups = sidebarGroups([...roster, row("t.boss", "Boss")], context({ "t.lead": "all", "t.boss": "all" }, from));
    expect(ids(groups)).toEqual({ delegates: ["t.other"], team: ["t.boss"] });
    // A plugin with nobody on the roster has no group.
    expect(groups.plugins.map(({ title, workers }) => [title, workers.map((w) => w.id)])).toEqual([["Field Crew", ["t.scout"]], ["Newsroom", ["t.lead"]]]);
  });

  it("moves nobody until some worker declares delegates, or before the context is read", () => {
    expect(ids(sidebarGroups(roster, context({})))).toEqual({ delegates: [], team: ["t.lead", "t.scout", "t.other"] });
    expect(ids(sidebarGroups(roster, undefined))).toEqual({ delegates: [], team: ["t.lead", "t.scout", "t.other"] });
  });
});

/** Opens the conversation's notch, where the settings line and the coders are. */
const openNotch = async () => fireEvent.click(await screen.findByRole("button", { name: /^Details for / }, { timeout: 3_000 }));

describe("the context strip", () => {
  it("shows the folder the server read, the teammate's model, and its coders with what to do for one that can't run, one click away", async () => {
    render(<ScriptedProvider server={scriptedServer({ speed: 0.05 })}><App /></ScriptedProvider>);
    // Closed, the notch says how many of its coders can run; the list is inside it.
    await waitFor(() => expect(screen.getByTestId("context-coders").title).toMatch(/^\d of \d coders ready$/));
    expect(screen.queryByRole("group", { name: "Coders" })).toBeNull();
    await openNotch();
    const strip = await screen.findByRole("region", { name: "Working context" });
    // The folder reads by its last two segments; the whole path is in its tooltip.
    await waitFor(() => expect(within(strip).getByTestId("context-folder").textContent).toBe("Working folder work / launch-site"));
    expect(within(strip).getByTestId("context-folder").title).toContain("Working folder: /work/launch-site");
    // The settings line names the teammate's model, with no "Model" label on screen.
    await waitFor(() => expect(within(strip).getByTestId("context-model")).toBeTruthy());
    expect(within(strip).getByTestId("context-model").querySelector(":not(.sr-only)")?.textContent).not.toMatch(/model/i);
    // Each coder's state is in the open notch.
    const chips = await screen.findByRole("group", { name: "Coders" });
    await waitFor(() => expect(chips.querySelector('[data-harness="codex"]')?.textContent).toContain("Run `codex login`"));
    // A coder that can't run shows How to fix, not its error, until asked: then what to do.
    const codex = chips.querySelector<HTMLElement>('[data-harness="codex"]')!;
    const howToFix = within(codex).getByRole("button", { name: "How to fix" });
    const remedy = () => screen.queryByRole("dialog", { name: "How to fix Codex" });
    expect(remedy()).toBeNull();
    fireEvent.click(howToFix);
    expect(remedy()?.textContent).toContain("Run `codex login`");
    expect(howToFix.getAttribute("aria-expanded")).toBe("true");
    expect(within(chips).getByRole("button", { name: "Re-check coding agents" })).toBeTruthy();
  });

  // The remedy must never be stuck open: whichever way the user dismisses it, it closes and focus goes back to How to fix.
  it("closes the How to fix remedy with How to fix again, Escape, or a click outside, and gives focus back to How to fix", async () => {
    render(<ScriptedProvider server={scriptedServer({ speed: 0.05 })}><App /></ScriptedProvider>);
    await openNotch();
    const chips = await screen.findByRole("group", { name: "Coders" });
    await waitFor(() => expect(chips.querySelector('[data-harness="codex"] button')).not.toBeNull());
    const howToFix = within(chips.querySelector<HTMLElement>('[data-harness="codex"]')!).getByRole("button", { name: "How to fix" });
    const remedy = () => screen.queryByRole("dialog", { name: "How to fix Codex" });
    // How to fix again toggles it shut.
    fireEvent.click(howToFix);
    expect(remedy()).not.toBeNull();
    fireEvent.click(howToFix);
    await waitFor(() => expect(remedy()).toBeNull());
    expect(howToFix.getAttribute("aria-expanded")).toBe("false");
    // Escape closes it and puts focus back on How to fix.
    fireEvent.click(howToFix);
    fireEvent.keyDown(remedy()!, { key: "Escape" });
    await waitFor(() => expect(remedy()).toBeNull());
    expect(document.activeElement).toBe(howToFix);
    // A click anywhere else closes it.
    fireEvent.click(howToFix);
    expect(remedy()).not.toBeNull();
    // The outside-click listener is armed a tick after the popover opens, as a real click would find it.
    await act(async () => new Promise((resolve) => setTimeout(resolve, 0)));
    fireEvent.pointerDown(document.body);
    await waitFor(() => expect(remedy()).toBeNull());
  });


  it("says in the folder's tooltip what each coding worktree runs before and after its run", async () => {
    const lab = scriptedServer({ speed: 0.05 });
    const client = editedReads(lab, (view, value) => (view === "context" ? { ...(value as object), setup: "pnpm install --frozen-lockfile", checks: ["pnpm typecheck", "pnpm test"] } : value));
    render(<ScriptedProvider server={lab} client={client}><App /></ScriptedProvider>);
    await openNotch();
    const folder = await screen.findByTestId("context-folder");
    await waitFor(() => expect(folder.title).toContain("Worktree setup: pnpm install --frozen-lockfile"));
    expect(folder.title).toContain("Run checks: pnpm typecheck; pnpm test");
  });

  it("warns when a coding run's checkout of the folder would be refused", async () => {
    const lab = scriptedServer({ speed: 0.05 });
    // The lab-context view answers the problem a coding run's checkout of the folder would be refused with.
    const client = {
      ...lab.client,
      view: async (ref: { view: string }, input: unknown, options?: unknown) => {
        const read = await lab.client.view(ref as never, input as never, options as never);
        return ref.view === "context" ? { ...read, value: { ...(read.value as object), folderProblem: "the repository does not ignore .flow-state/data/harness-manager/ask" } } : read;
      },
    } as unknown as Client;
    render(<ScriptedProvider server={lab} client={client}><App /></ScriptedProvider>);
    expect((await screen.findByTestId("context-folder-problem")).textContent).toContain("does not ignore .flow-state/data/harness-manager/ask");
  });

  // FIX-3258: with coding off, nothing on screen offers coding, and the strip and the composer say why.
  it("with coding off and no working folder, says so with the reason, and offers no coder", async () => {
    const lab = scriptedServer({ speed: 0.05 });
    const off = { on: false, reason: "git isn't installed", remedy: "Install it and restart." };
    const client = editedReads(lab, (view, value) => (view === "context" ? { ...(value as object), folder: null, coding: off } : value));
    render(<ScriptedProvider server={lab} client={client}><App /></ScriptedProvider>);
    expect((await screen.findByTestId("coding-off", {}, { timeout: 3_000 })).textContent).toBe("Coding is off: git isn't installed. Install it and restart.");
    expect(screen.queryByTestId("context-coders")).toBeNull();
    await openNotch();
    const strip = await screen.findByRole("region", { name: "Working context" });
    const folder = await within(strip).findByTestId("context-folder");
    expect(folder.textContent).toBe("Working folder none · coding off");
    expect(folder.title).toBe("No working folder. Coding is off: git isn't installed. Install it and restart.");
    expect(within(strip).queryByTestId("context-coder")).toBeNull();
    expect(screen.queryByRole("group", { name: "Coding agents" })).toBeNull();
  });
});

describe("an empty conversation", () => {
  it("offers starter lines; a click fills the composer and sends nothing", async () => {
    const lab = scriptedServer({ speed: 0.05 });
    render(<ScriptedProvider server={lab}><App /></ScriptedProvider>);
    // A teammate hired now has an empty conversation.
    await screen.findByLabelText("Message Lead", undefined, { timeout: 3_000 });
    const hired = await lab.hire({ name: "scout", role: "Finds facts.", instructions: "Find facts." });
    cleanup();
    render(<ScriptedProvider server={lab}><App /></ScriptedProvider>);
    fireEvent.click(await screen.findByRole("button", { name: new RegExp(`^${hired.id}`) }));
    const lines = await screen.findByRole("list", { name: "Starter lines" });
    fireEvent.click(within(lines).getByRole("button", { name: "What can you help me with?" }));
    await waitFor(() => expect((screen.getByLabelText(`Message ${hired.id}`) as HTMLTextAreaElement).value).toBe("What can you help me with?"));
    // Nothing reached the worker flow's door.
    expect(lab.sends).toHaveLength(0);
  });

  it("suggests one of the user's own team before one a plugin added, wherever the roster lists it", async () => {
    const lab = scriptedServer({ speed: 0.05, plugins: { "teammates.researcher": "artifacts" } });
    const { id } = await lab.hire({ name: "scout", role: "Finds facts.", instructions: "Find facts." });
    // The new hire hands work to both; the roster lists the plugin's Researcher first.
    const client = editedReads(lab, (view, value) => (view === "delegates" ? { ...(value as object), delegates: ["teammates.researcher", "teammates.writer"].map((worker) => ({ worker })) } : value));
    render(<ScriptedProvider server={lab} client={client}><App /></ScriptedProvider>);
    fireEvent.click(await screen.findByRole("button", { name: new RegExp(`^${id}`) }, { timeout: 3_000 }));
    const lines = await screen.findByRole("list", { name: "Starter lines" });
    expect(await within(lines).findByRole("button", { name: "Ask Writer to look into something for me" })).toBeTruthy();
  });
});
