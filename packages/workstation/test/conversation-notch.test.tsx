// @vitest-environment happy-dom
/**
 * The conversation's header is a notch: a small pill against the top of the
 * conversation that shows who you are talking to and what it is doing, and
 * opens on a click, never on a hover, to the rest: its description, the working
 * folder, model and preferred coder, its coders, and Edit. A tall band over
 * every conversation spent the screen on settings you read once.
 *
 * Its avatar is the sidebar's, wrapped in a ring that turns while the worker
 * runs: the ring wraps any avatar, so a custom one moves too.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { App } from "../src/components/App";
import { NOTCH_GAP_ABOVE_LINE } from "../src/components/ConversationBody";
import { scriptedServer, ScriptedProvider } from "./scripted-server";

afterEach(() => {
  cleanup();
  window.localStorage.clear();
  window.history.replaceState(null, "", "/");
});

const FIRST_DRAW = { timeout: 3_000 };
const LEAD_ROLE = "Plans the launch with you";
const notch = () => within(screen.getByRole("main", { name: "Conversation" })).getByRole("banner");
const toggle = () => within(notch()).getByRole("button", { name: "Details for Lead" });

async function drawLead() {
  const lab = scriptedServer({ speed: 0.05 });
  render(<ScriptedProvider server={lab}><App /></ScriptedProvider>);
  await screen.findByLabelText("Message Lead", undefined, FIRST_DRAW);
  return lab;
}

describe("the conversation's notch", () => {
  it("collapsed, says only who it is and what it is doing", async () => {
    await drawLead();
    expect(within(notch()).getByRole("heading", { name: "Lead" })).toBeTruthy();
    expect(notch().querySelector("[data-header-status]")).toBeTruthy();
    // The avatar is the sidebar's tile, so a custom avatar drops into both.
    expect(notch().querySelector("[data-avatar]")?.getAttribute("data-face")).toBe("pip");
    expect(toggle().getAttribute("aria-expanded")).toBe("false");
    expect(notch().textContent).not.toContain(LEAD_ROLE);
    expect(within(notch()).queryByRole("region", { name: "Working context" })).toBeNull();
    expect(within(notch()).queryByRole("button", { name: "Edit teammate" })).toBeNull();
  });

  it("opens to the description, folder, model, its coders and Edit; Escape closes it", async () => {
    await drawLead();
    fireEvent.click(toggle());
    expect(toggle().getAttribute("aria-expanded")).toBe("true");
    expect(notch().textContent).toContain(LEAD_ROLE);
    const strip = within(notch()).getByRole("region", { name: "Working context" });
    await waitFor(() => expect(within(strip).getByTestId("context-folder").textContent).toBe("Working folder work / launch-site"));
    await waitFor(() => expect(within(strip).getByTestId("context-model")).toBeTruthy());
    expect(await within(notch()).findByRole("group", { name: "Coders" })).toBeTruthy();
    expect(within(notch()).getByRole("button", { name: "Edit teammate" })).toBeTruthy();

    fireEvent.keyDown(document.body, { key: "Escape" });
    expect(toggle().getAttribute("aria-expanded")).toBe("false");
    expect(within(notch()).queryByRole("region", { name: "Working context" })).toBeNull();
  });

  // Growing under the pointer would move Pin away from it.
  it("stays closed under a resting pointer, and Pin pins without opening it", async () => {
    await drawLead();
    await act(async () => void fireEvent.click(screen.getAllByRole("button", { name: /^Researcher/, hidden: true })[0]!));
    await screen.findByLabelText("Message Researcher");
    const toggle = () => within(notch()).getByRole("button", { name: "Details for Researcher" });
    vi.useFakeTimers();
    try {
      fireEvent.mouseEnter(notch().querySelector("[data-notch]")!);
      fireEvent.mouseOver(toggle());
      act(() => void vi.advanceTimersByTime(2_000));
    } finally {
      vi.useRealTimers();
    }
    expect(toggle().getAttribute("aria-expanded")).toBe("false");
    fireEvent.pointerDown(within(notch()).getByRole("button", { name: "Pin to the rail" }));
    fireEvent.click(within(notch()).getByRole("button", { name: "Pin to the rail" }));
    expect(within(notch()).getByRole("button", { name: "Unpin from the rail" })).toBeTruthy();
    expect(toggle().getAttribute("aria-expanded")).toBe("false");
  });

  it("closes on a click outside it, and not on one inside", async () => {
    await drawLead();
    fireEvent.click(toggle());
    fireEvent.pointerDown(within(notch()).getByRole("region", { name: "Working context" }));
    expect(toggle().getAttribute("aria-expanded")).toBe("true");
    fireEvent.pointerDown(screen.getByLabelText("Message Lead"));
    expect(toggle().getAttribute("aria-expanded")).toBe("false");
  });

  // happy-dom paints nothing, so the stacking is asserted as structure: the notch's z-index is scoped to an isolated
  // layer inside the conversation, and the popups' layer (the overlay host, a later sibling) sits above that whole layer.
  it("sits over the conversation only, never over a popup or dialog", async () => {
    await drawLead();
    const main = screen.getByRole("main", { name: "Conversation" });
    const layer = notch().parentElement!;
    expect(layer.className.split(" ")).toContain("isolate");
    expect(main.contains(layer)).toBe(true);
    expect(layer.querySelector("[data-scroller]")).toBeTruthy();
  });

  it("keeps Edit working: it opens the teammate's form", async () => {
    await drawLead();
    fireEvent.click(toggle());
    fireEvent.click(within(notch()).getByRole("button", { name: "Edit teammate" }));
    expect(await screen.findByRole("form", { name: "Edit Lead" })).toBeTruthy();
  });

  it("rests your risen line below the notch", async () => {
    await drawLead();
    const scroller = screen.getByRole("main", { name: "Conversation" }).querySelector("[data-scroller]");
    expect(scroller?.className).toMatch(/\bpt-16\b/);
    expect(NOTCH_GAP_ABOVE_LINE).toBe(64);
  });
});

// FIX-3351 D3. The header reads the teammate's own list, never the machine: each case fails if it counts the agents signed in.
describe("the coders in a teammate's notch", () => {
  const LEAD = "teammates.chief-of-staff";
  const CLAUDE = "teammates.claude-code";
  const CODEX = "teammates.codex";
  const CURSOR = "teammates.cursor";
  const count = () => within(notch()).queryByTestId("context-coders");
  const open = (name: string) => fireEvent.click(within(notch()).getByRole("button", { name: `Details for ${name}` }));
  const group = (name: string) => within(notch()).findByRole("group", { name });
  const coderOf = (list: HTMLElement, id: string) => list.querySelector<HTMLElement>(`[data-coder="${id}"]`);
  /** The lab with Lead's settings changed as its Edit form changes them. */
  async function drawWith(settingsPatch: Record<string, unknown>) {
    const lab = scriptedServer({ speed: 0.05 });
    await lab.client.resource({ scope: "user", pattern: "workers/*" }).send("edit", { id: LEAD, settingsPatch });
    render(<ScriptedProvider server={lab}><App /></ScriptedProvider>);
    await screen.findByLabelText("Message Lead", undefined, FIRST_DRAW);
  }

  it("counts how many of its coders are ready, following the list when one is taken off", async () => {
    await drawLead();
    await waitFor(() => expect(count()?.getAttribute("title")).toBe("2 of 3 coders ready"));
    cleanup();
    await drawWith({ delegatesExcept: [CURSOR] });
    await waitFor(() => expect(count()?.getAttribute("title")).toBe("1 of 2 coders ready"));
  });

  it("lists its coders open, with the preferred one marked and named in the settings line", async () => {
    await drawWith({ delegatesExcept: [CURSOR], preferredCoder: CLAUDE });
    open("Lead");
    const list = await group("Coders");
    await waitFor(() => expect(coderOf(list, CLAUDE)?.textContent).toContain("Preferred"));
    expect(coderOf(list, CODEX)?.textContent).not.toContain("Preferred");
    expect(coderOf(list, CURSOR)).toBeNull();
    expect(within(notch()).getByTestId("context-coder").textContent).toContain("Claude Code");
  });

  it("marks none when the preferred coder is off its list", async () => {
    await drawWith({ delegatesExcept: [CLAUDE], preferredCoder: CLAUDE });
    open("Lead");
    const list = await group("Coders");
    await waitFor(() => expect(coderOf(list, CODEX)).toBeTruthy());
    expect(list.textContent).not.toContain("Preferred");
    expect(within(notch()).queryByTestId("context-coder")).toBeNull();
  });

  it("says a preferred coder that can't run here can't, and one press shows how to fix it", async () => {
    await drawWith({ preferredCoder: CODEX });
    open("Lead");
    fireEvent.click(await within(await within(notch()).findByTestId("context-coder")).findByRole("button", { name: "How to fix" }));
    expect((await screen.findByRole("dialog", { name: "How to fix Codex" })).textContent).not.toBe("");
  });

  it("says nothing of coding for a teammate with no coders until opened, then that it can't hand work to the agents here", async () => {
    await drawLead();
    await waitFor(() => expect(count()).toBeTruthy());
    await act(async () => void fireEvent.click(screen.getAllByRole("button", { name: /^Researcher/, hidden: true })[0]!));
    await screen.findByLabelText("Message Researcher");
    open("Researcher");
    expect((await group("Coding agents")).textContent).toContain("Cursor");
    expect(notch().textContent).toContain("Researcher can't hand coding work to them");
    expect(count()).toBeNull();
  });
});

describe("the notch avatar's working ring", () => {
  it("turns while the worker runs and stays still when it is idle", async () => {
    const lab = await drawLead();
    const ring = () => notch().querySelector<HTMLElement>("[data-working-ring]")!;
    expect(ring().dataset.working).toBe("false");
    const release = lab.holdNextTurn("teammates.chief-of-staff");
    const box = screen.getByLabelText("Message Lead");
    await act(async () => {
      fireEvent.change(box, { target: { value: "Outline the post." } });
      fireEvent.keyDown(box, { key: "Enter" });
    });
    await waitFor(() => expect(ring().dataset.working).toBe("true"), { interval: 5 });
    // The ring wraps the avatar, not the bot's art, so any avatar gets it.
    expect(ring().querySelector("[data-avatar]")).toBeTruthy();
    act(() => release());
    await waitFor(() => expect(ring().dataset.working).toBe("false"));
  });

  it("spins only for a viewer who allows motion, and shows a still ring to one who asks for less", () => {
    const css = readFileSync(join(__dirname, "../src/styles.css"), "utf8").replace(/\/\*[\s\S]*?\*\//g, "");
    const blocks = mediaBlocks(css, "@media (prefers-reduced-motion: no-preference)");
    const spin = /\[data-working-ring\]\[data-working="true"\][^{]*\{[^}]*animation\s*:/;
    expect(blocks.join("\n")).toMatch(spin);
    // Outside the no-preference blocks nothing animates the ring, but a working ring is still drawn.
    const rest = blocks.reduce((left, block) => left.replace(block, ""), css);
    expect(rest).not.toMatch(spin);
    expect(rest).toMatch(/\[data-working-ring\]\[data-working="true"\][^{]*\{[^}]*(border|box-shadow|outline)/);
  });
});

/** The bodies of every block that opens with `marker`. */
function mediaBlocks(css: string, marker: string): string[] {
  const out: string[] = [];
  for (let at = css.indexOf(marker); at !== -1; at = css.indexOf(marker, at + 1)) {
    const open = css.indexOf("{", at);
    let depth = 0;
    let end = open;
    for (; end < css.length; end++) {
      if (css[end] === "{") depth++;
      else if (css[end] === "}" && --depth === 0) break;
    }
    out.push(css.slice(open + 1, end));
  }
  return out;
}
