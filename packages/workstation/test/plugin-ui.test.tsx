// @vitest-environment happy-dom
/**
 * The library every plugin's screen draws with (`plugin-ui/`). Many plugins stand on one page, so
 * what matters is that they don't get in each other's way, and that a screen built outside this
 * repository gets the page's copy.
 */
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { useState, type ComponentType, type ReactNode } from "react";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { z } from "zod";
import { bundleEntry } from "@flow-state-dev/app/kit";
import { provideHostLibraries } from "@flow-state-dev/app/react";
import { defineFlow, defineView, handler } from "@flow-state-dev/core";
import { isOneOffSessionId } from "@flow-state-dev/core/helpers";
import { createFlowState, createInProcessFetch, inMemoryStores } from "@flow-state-dev/engine";
import { FlowProvider } from "@flow-state-dev/react";
import * as pluginUi from "../plugin-ui";

const { Button, FullWindow, Icon, Screen, errorText, useAnswer, useLive, useRun } = pluginUi;

const cleanups: Array<() => Promise<void> | void> = [];
afterEach(async () => {
  cleanup();
  vi.restoreAllMocks();
  for (const fn of cleanups.splice(0)) await fn();
});

/** A plugin's flow: one list, an action that adds to it and refuses an empty line. */
function notes() {
  const kept: string[] = [];
  const add = handler({
    name: "add",
    inputSchema: z.object({ text: z.string() }),
    outputSchema: z.object({ count: z.number() }),
    execute: ({ text }) => {
      if (text === "") throw new Error("Write something first.");
      return { count: kept.push(text) };
    },
  });
  const list = defineView({ scope: "user", block: handler({ name: "list", inputSchema: z.object({}), outputSchema: z.array(z.string()), execute: () => [...kept] }) });
  const flow = defineFlow({ kind: "notes", actions: { add: { inputSchema: add.inputSchema, block: add } }, views: { list } })({ id: "notes" });
  const app = createFlowState({ flows: [flow], stores: { default: { primary: inMemoryStores() } }, resolvePrincipal: () => ({ userId: "alice", orgId: "org" }) });
  cleanups.push(async () => (app as unknown as { dispose?: () => Promise<void> }).dispose?.());
  return createInProcessFetch(app as never) as unknown as typeof fetch;
}

function Notes() {
  const { value, failed, answered, refresh } = useLive<string[]>("notes", "list", {}, { every: 50 });
  const run = useRun("notes");
  const [said, setSaid] = useState("");
  const add = (text: string) => run<{ count: number }>("add", { text }).then(({ count }) => (setSaid(`Kept ${count}`), refresh()), (error) => setSaid(errorText(error)));
  return (
    <Screen accent="teal">
      <p>{value === undefined ? "Waiting" : `Notes: ${value.join(", ")}`}</p>
      <p>{answered ? "Read" : "Not read yet"}</p>
      <p>{failed ?? "In date"}</p>
      <p>{said}</p>
      <Button onClick={() => void add("milk")}>Add</Button>
      <Button onClick={() => void add("")}>Add nothing</Button>
    </Screen>
  );
}

describe("reads and actions", () => {
  it("shows what an action changed, and says an action's own reason when it refuses", async () => {
    render(<FlowProvider userId="alice" baseUrl="" fetcher={notes()}><Notes /></FlowProvider>);
    expect(screen.getByText("Waiting")).toBeTruthy();
    fireEvent.click(await screen.findByRole("button", { name: "Add" }));
    expect(await screen.findByText("Kept 1")).toBeTruthy();
    expect(await screen.findByText("Notes: milk")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Add nothing" }));
    expect(await screen.findByText(/Write something first\./)).toBeTruthy();
  });

  // Its empty state offers a first step, under the place where the real list is about to be.
  it("doesn't say a list is empty from before when opened again, only once it is read", async () => {
    const fetcher = notes();
    const within = (children: ReactNode) => <FlowProvider userId="alice" baseUrl="" fetcher={fetcher}>{children}</FlowProvider>;
    const shown = render(within(<Notes />));
    expect(await screen.findByText("Notes:")).toBeTruthy();
    shown.rerender(within(null));
    shown.rerender(within(<Notes />));
    expect(screen.getByText("Waiting")).toBeTruthy();
    expect(await screen.findByText("Notes:")).toBeTruthy();
  });

  // The navigator folds one-off sessions, so a screen's presses don't bury the user's conversations.
  it("runs each action in a one-off session of its own", async () => {
    const real = notes();
    const ran: string[] = [];
    const fetcher: typeof fetch = (input, init) => {
      if (typeof init?.body === "string") ran.push((JSON.parse(init.body) as { sessionId?: string }).sessionId ?? "");
      return real(input, init);
    };
    render(<FlowProvider userId="alice" baseUrl="" fetcher={fetcher}><Notes /></FlowProvider>);
    fireEvent.click(await screen.findByRole("button", { name: "Add" }));
    expect(await screen.findByText("Kept 1")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Add" }));
    expect(await screen.findByText("Kept 2")).toBeTruthy();
    const sessions = ran.filter((id) => id !== "");
    expect(new Set(sessions).size).toBe(2);
    expect(sessions.every(isOneOffSessionId)).toBe(true);
  });

  it("keeps the last answer on screen, and says so, while Workstation can't be reached", async () => {
    const real = notes();
    let down = false;
    const fetcher: typeof fetch = (input, init) => (down ? Promise.reject(new TypeError("Failed to fetch")) : real(input, init));
    render(<FlowProvider userId="alice" baseUrl="" fetcher={fetcher}><Notes /></FlowProvider>);
    fireEvent.click(await screen.findByRole("button", { name: "Add" }));
    // The action's own answer too, or it fails as well and the message is there twice.
    expect(await screen.findByText("Kept 1")).toBeTruthy();
    expect(await screen.findByText("Notes: milk")).toBeTruthy();
    down = true;
    const unreachable = "Workstation isn't answering. Try again in a moment.";
    expect(await screen.findByText(unreachable, {}, { timeout: 5_000 })).toBeTruthy();
    expect(screen.getByText("Notes: milk")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Add" }));
    await waitFor(() => expect(screen.getAllByText(unreachable)).toHaveLength(2));
  });
});

describe("a screen opened again", () => {
  /** Two tabs over the notes, one on screen at a time, as the right panel draws them. */
  function Tabs() {
    const [tab, setTab] = useState("notes");
    return (
      <>
        <button onClick={() => setTab("notes")}>Notes tab</button>
        <button onClick={() => setTab("other")}>Other tab</button>
        {tab === "notes" ? <Notes /> : <p>Other</p>}
      </>
    );
  }
  const press = (name: string) => fireEvent.click(screen.getByRole("button", { name }));

  it("shows what it held at once, then what changed since", async () => {
    const real = notes();
    let held: Promise<void> | undefined;
    const fetcher: typeof fetch = async (input, init) => (await held, real(input, init));
    render(<FlowProvider userId="alice" baseUrl="" fetcher={fetcher}><Tabs /></FlowProvider>);
    fireEvent.click(await screen.findByRole("button", { name: "Add" }));
    expect(await screen.findByText("Notes: milk")).toBeTruthy();
    press("Other tab");
    await real("/api/flows/notes/actions/add", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ userId: "alice", sessionId: "elsewhere", input: { text: "eggs" } }) });
    let release = () => {};
    held = new Promise((done) => (release = done));
    press("Notes tab");
    // No read has answered yet.
    expect(screen.getByText("Notes: milk")).toBeTruthy();
    expect(screen.getByText("Not read yet")).toBeTruthy();
    release();
    expect(await screen.findByText("Notes: milk, eggs")).toBeTruthy();
    expect(screen.getByText("Read")).toBeTruthy();
  });

  it("says so when what it held can't be read anew", async () => {
    const real = notes();
    let down = false;
    const fetcher: typeof fetch = (input, init) => (down ? Promise.reject(new TypeError("Failed to fetch")) : real(input, init));
    render(<FlowProvider userId="alice" baseUrl="" fetcher={fetcher}><Tabs /></FlowProvider>);
    fireEvent.click(await screen.findByRole("button", { name: "Add" }));
    expect(await screen.findByText("Notes: milk")).toBeTruthy();
    press("Other tab");
    down = true;
    press("Notes tab");
    expect(await screen.findByText("Workstation isn't answering. Try again in a moment.", {}, { timeout: 5_000 })).toBeTruthy();
    expect(screen.getByText("Notes: milk")).toBeTruthy();
  });

  it("never shows one user what another read", async () => {
    const shown = render(<FlowProvider userId="alice" baseUrl="" fetcher={notes()}><Notes /></FlowProvider>);
    fireEvent.click(await screen.findByRole("button", { name: "Add" }));
    expect(await screen.findByText("Notes: milk")).toBeTruthy();
    shown.unmount();
    render(<FlowProvider userId="bob" baseUrl="" fetcher={notes()}><Notes /></FlowProvider>);
    expect(screen.getByText("Waiting")).toBeTruthy();
  });
});

describe("useAnswer", () => {
  /** A flow whose one action answers how often it ran, each run held until it is let go. */
  function counted() {
    let runs = 0;
    const waiting: Array<(fail?: boolean) => void> = [];
    const count = handler({
      name: "count",
      inputSchema: z.object({ of: z.string() }),
      outputSchema: z.string(),
      execute: async ({ of }) => {
        const n = ++runs;
        await new Promise<void>((done, refuse) => waiting.push((fail) => (fail === true ? refuse(new Error("The service is down.")) : done())));
        return of === "none at first" && n === 1 ? "" : `${of} ${n}`;
      },
    });
    const flow = defineFlow({ kind: "counted", actions: { count: { inputSchema: count.inputSchema, block: count } } })({ id: "counted" });
    const app = createFlowState({ flows: [flow], stores: { default: { primary: inMemoryStores() } }, resolvePrincipal: () => ({ userId: "alice", orgId: "org" }) });
    cleanups.push(async () => (app as unknown as { dispose?: () => Promise<void> }).dispose?.());
    return {
      fetcher: createInProcessFetch(app as never) as unknown as typeof fetch,
      runs: () => runs,
      /** Let the run that waits answer, once there is one. */
      async release(fail?: boolean) {
        await waitFor(() => expect(waiting.length).toBeGreaterThan(0));
        waiting.shift()!(fail);
      },
    };
  }
  function Count({ of = "apples", when }: { of?: string; when?: string }) {
    const { value, failed, busy, again } = useAnswer<string>("counted", "count", { of }, { when });
    return (
      <>
        <p>{value ?? "Nothing"}</p>
        <p>{failed ?? "No problem"}</p>
        <button disabled={busy} onClick={again}>Again</button>
      </>
    );
  }
  const within = (fetcher: typeof fetch, children: ReactNode) => <FlowProvider userId="alice" baseUrl="" fetcher={fetcher}>{children}</FlowProvider>;

  it("shows the last answer at once when opened again, and asks anew only once it is stale", async () => {
    const { fetcher, runs, release } = counted();
    const shown = render(within(fetcher, <Count />));
    await release();
    expect(await screen.findByText("apples 1")).toBeTruthy();
    shown.rerender(within(fetcher, null));
    shown.rerender(within(fetcher, <Count />));
    expect(screen.getByText("apples 1")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Again" })).toHaveProperty("disabled", false);
    shown.rerender(within(fetcher, null));
    const now = Date.now();
    vi.spyOn(Date, "now").mockImplementation(() => now + 61_000);
    shown.rerender(within(fetcher, <Count />));
    expect(screen.getByText("apples 1")).toBeTruthy();
    await release();
    expect(await screen.findByText("apples 2")).toBeTruthy();
    expect(runs()).toBe(2);
  });

  it("shows an empty answer again while it is fresh, and waits for the read once it is stale", async () => {
    const { fetcher, release } = counted();
    const shown = render(within(fetcher, <Count of="none at first" />));
    await release();
    await waitFor(() => expect(screen.queryByText("Nothing")).toBeNull());
    shown.rerender(within(fetcher, null));
    shown.rerender(within(fetcher, <Count of="none at first" />));
    expect(screen.queryByText("Nothing")).toBeNull();
    const now = Date.now();
    vi.spyOn(Date, "now").mockImplementation(() => now + 61_000);
    // An open screen keeps what it shows; one that opens now waits.
    shown.rerender(within(fetcher, <Count of="none at first" />));
    expect(screen.queryByText("Nothing")).toBeNull();
    shown.rerender(within(fetcher, null));
    shown.rerender(within(fetcher, <Count of="none at first" />));
    expect(screen.getByText("Nothing")).toBeTruthy();
    await release();
    expect(await screen.findByText("none at first 2")).toBeTruthy();
  });

  it("keeps an answer that lands after its screen closed", async () => {
    const { fetcher, runs, release } = counted();
    const shown = render(within(fetcher, <Count />));
    await waitFor(() => expect(runs()).toBe(1));
    shown.rerender(within(fetcher, null));
    await release();
    shown.rerender(within(fetcher, <Count />));
    expect(await screen.findByText("apples 1")).toBeTruthy();
    expect(runs()).toBe(1);
  });

  it("asks once for two screens with one question, and apart for another", async () => {
    const { fetcher, runs, release } = counted();
    render(within(fetcher, <><Count /><Count /><Count of="pears" /></>));
    await release();
    await release();
    await waitFor(() => expect(screen.queryByText("Nothing")).toBeNull());
    expect(screen.getAllByText(/^apples/)).toHaveLength(2);
    expect(screen.getAllByText(/^pears/)).toHaveLength(1);
    expect(runs()).toBe(2);
  });

  /** The looks that open screens take every 5 seconds, to take by hand. */
  function looks() {
    const ticks: Array<() => void> = [];
    const real = globalThis.setInterval;
    vi.spyOn(globalThis, "setInterval").mockImplementation(((tick: () => void, ms?: number) => {
      if (ms === 5_000) ticks.push(tick);
      return real(tick, ms);
    }) as typeof setInterval);
    return ticks;
  }

  it("asks anew when a read never ends, but leaves a slow one its time", async () => {
    const ticks = looks();
    const { fetcher, runs, release } = counted();
    render(within(fetcher, <Count />));
    await waitFor(() => expect(runs()).toBe(1));
    const now = Date.now();
    const clock = vi.spyOn(Date, "now").mockImplementation(() => now + 90_000);
    for (const tick of ticks) tick();
    await new Promise((done) => setTimeout(done, 100));
    expect(runs()).toBe(1);
    clock.mockImplementation(() => now + 121_000);
    for (const tick of ticks) tick();
    await waitFor(() => expect(runs()).toBe(2));
    await release();
    await release();
    expect(await screen.findByText("apples 2")).toBeTruthy();
  });

  it("doesn't ask in turns for two screens that disagree on `when`", async () => {
    const ticks = looks();
    const { fetcher, runs, release } = counted();
    render(within(fetcher, <><Count when="a" /><Count when="b" /></>));
    await release();
    await release();
    await waitFor(() => expect(screen.getAllByText("apples 2")).toHaveLength(2));
    expect(ticks.length).toBeGreaterThanOrEqual(2);
    for (const tick of ticks) tick();
    await new Promise((done) => setTimeout(done, 100));
    expect(runs()).toBe(2);
  });

  it("asks anew when `when` changes, and keeps the old answer on screen if that fails", async () => {
    const { fetcher, release } = counted();
    const shown = render(within(fetcher, <Count when="a" />));
    await release();
    expect(await screen.findByText("apples 1")).toBeTruthy();
    shown.rerender(within(fetcher, <Count when="b" />));
    await release(true);
    expect(await screen.findByText(/The service is down\./)).toBeTruthy();
    expect(screen.getByText("apples 1")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Again" }));
    await release();
    expect(await screen.findByText("apples 3")).toBeTruthy();
    expect(screen.getByText("No problem")).toBeTruthy();
  });
});

describe("Icon", () => {
  // Two copies with one id share the first one's gradient, and hiding the first blanks the second.
  it("gives each copy ids of its own, and points its fills at them", () => {
    const svg = '<svg viewBox="0 0 8 8"><defs><linearGradient id="g"/><path id="p" d="M0 0"/></defs><rect fill="url(#g)"/><use href="#p"/></svg>';
    const { container } = render(<><Icon svg={svg} size={20} /><Icon svg={svg} size={20} /></>);
    const icons = [...container.querySelectorAll(".wsp-icon")].map((icon) => icon.innerHTML);
    const ids = icons.map((html) => /linearGradient id="([^"]+)"/i.exec(html)![1]!);
    expect(ids[0]).not.toBe(ids[1]);
    icons.forEach((html, i) => {
      expect(html).toContain(`url(#${ids[i]})`);
      const path = /<path id="([^"]+)"/.exec(html)![1]!;
      expect(html).toContain(`href="#${path}"`);
    });
  });
});

describe("FullWindow", () => {
  function Host() {
    const [open, setOpen] = useState(false);
    return (
      <>
        <button onClick={() => setOpen(true)}>Open</button>
        {open && (
          <FullWindow title="A drawing" onClose={() => setOpen(false)}>
            <button>First</button>
            <button disabled>Off</button>
          </FullWindow>
        )}
      </>
    );
  }
  const open = () => {
    render(<Host />);
    const opener = screen.getByRole("button", { name: "Open" });
    opener.focus();
    fireEvent.click(opener);
    return { opener, dialog: screen.getByRole("dialog", { name: "A drawing" }) };
  };

  it("closes on Escape without the sheet beneath closing too, and gives the keyboard back", () => {
    const { opener, dialog } = open();
    // What a sheet beneath does: it closes on an Escape nobody has taken.
    const beneath = vi.fn();
    const listen = (event: KeyboardEvent) => event.key === "Escape" && !event.defaultPrevented && beneath();
    window.addEventListener("keydown", listen);
    cleanups.push(() => window.removeEventListener("keydown", listen));
    expect(document.activeElement).toBe(dialog);
    fireEvent.keyDown(dialog, { key: "Escape" });
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(beneath).not.toHaveBeenCalled();
    expect(document.activeElement).toBe(opener);
  });

  it("still closes, alone, when the control that had the keyboard is gone", () => {
    const { dialog } = open();
    const beneath = vi.fn();
    document.addEventListener("keydown", beneath);
    cleanups.push(() => document.removeEventListener("keydown", beneath));
    dialog.blur();
    expect(document.activeElement).toBe(document.body);
    fireEvent.keyDown(document.body, { key: "Escape" });
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(beneath).not.toHaveBeenCalled();
  });

  it("keeps its keys from the panel that drew it", () => {
    // What Workstation's panel does on a narrow screen: it hears keys through React, and folds on Escape.
    const panel = vi.fn();
    render(<div onKeyDown={panel}><Host /></div>);
    fireEvent.click(screen.getByRole("button", { name: "Open" }));
    fireEvent.keyDown(screen.getByRole("button", { name: "First" }), { key: "Tab" });
    fireEvent.keyDown(screen.getByRole("dialog"), { key: "Escape" });
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(panel).not.toHaveBeenCalled();
  });

  it.each(["in the window on top", "nowhere"])("closes only the window on top when the keyboard is %s", (where) => {
    const lower = vi.fn();
    const upper = vi.fn();
    const windows = (both: boolean) => <FullWindow title="Lower" onClose={lower}>{both && <FullWindow title="Upper" onClose={upper}>Text</FullWindow>}</FullWindow>;
    const { rerender } = render(windows(false));
    rerender(windows(true));
    const top = screen.getByRole("dialog", { name: "Upper" });
    if (where === "nowhere") (document.activeElement as HTMLElement).blur();
    else top.focus();
    fireEvent.keyDown(where === "nowhere" ? document.body : top, { key: "Escape" });
    expect(upper).toHaveBeenCalledTimes(1);
    expect(lower).not.toHaveBeenCalled();
  });

  it("keeps Tab inside, past a last control that is switched off", () => {
    open();
    const close = screen.getByRole("button", { name: "Close" });
    const first = screen.getByRole("button", { name: "First" });
    first.focus();
    fireEvent.keyDown(first, { key: "Tab" });
    expect(document.activeElement).toBe(close);
    fireEvent.keyDown(close, { key: "Tab", shiftKey: true });
    expect(document.activeElement).toBe(first);
  });
});

describe("a plugin's built screen", () => {
  it("draws with the page's copy of the library, and carries none of it", async () => {
    const root = mkdtempSync(join(tmpdir(), "workstation-plugin-ui-"));
    cleanups.push(() => rmSync(root, { recursive: true, force: true }));
    writeFileSync(join(root, "page.tsx"), 'import { Button, Screen } from "@flow-state-dev/workstation/plugin-ui";\nexport default () => <Screen className="mine"><Button look="primary">Go</Button></Screen>;\n');
    const built = await bundleEntry({ entry: join(root, "page.tsx"), platform: "browser", outDir: join(root, "out") });
    if (!built.ok) throw new Error(built.error);
    const source = readFileSync(built.files.find((file) => file.endsWith(".js"))!, "utf8");
    expect(source).not.toContain("wsp-btn");
    provideHostLibraries({ "@flow-state-dev/workstation/plugin-ui": pluginUi });
    const { default: Page } = (await import(/* @vite-ignore */ `data:text/javascript;base64,${Buffer.from(source).toString("base64")}`)) as { default: ComponentType };
    const { container } = render(<Page />);
    expect(screen.getByRole("button", { name: "Go" }).className).toBe("wsp-btn");
    expect(container.querySelector(".mine.wsp-root")).toBeTruthy();
  });
});

describe("the shared styles", () => {
  // Every plugin on the page shares this sheet: a rule for anything but its own classes would restyle the app and every plugin.
  it("name only their own classes", () => {
    const css = readFileSync(join(import.meta.dirname, "../plugin-ui/plugin-ui.css"), "utf8").replace(/\/\*[\s\S]*?\*\//g, "").replace(/@keyframes [^{]+\{(?:[^{}]*\{[^{}]*\})*\s*\}/g, "");
    const selectors = [...css.matchAll(/([^{}]+)\{/g)].map((m) => m[1]!.trim()).filter((s) => !s.startsWith("@")).flatMap((s) => s.split(/,(?![^(]*\))/)).map((s) => s.trim());
    expect(selectors.length).toBeGreaterThan(20);
    expect(selectors.filter((selector) => !selector.startsWith(".wsp-"))).toEqual([]);
  });
});
