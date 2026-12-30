/** The `soundscape` example plugin's screens, built as the page builds them, over the real host with a scripted team. What it sounds like is measured in a browser, not here. */
import "./example-plugin-dom"; // First: the DOM testing-library looks for.
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { provideHostLibraries } from "@flow-state-dev/app/react";
import type { GeneratorModel, GeneratorModelResult, ModelResolver } from "@flow-state-dev/core/types";
import { FlowProvider } from "@flow-state-dev/react";
import { createWorkforceClient } from "@flow-state-dev/workforce/browser";
import type { Player } from "../../../plugins/soundscape/ui/player";
import type { Voice } from "../../../plugins/soundscape/ui/work";
import { callTool, closePlugins, loadScreen, openPlugin, say } from "./example-plugin-host";

const SLUG = "soundscape";
const QUESTION = "Do we name the price?";
const PLACE = Symbol.for("soundscape.player/1");
const thePlayer = () => (globalThis as unknown as Record<symbol, Player>)[PLACE]!;

/** The browser's sound, as much of it as the plugin uses. */
let contexts: FakeAudio[] = [];
let refuse = false;
class FakeAudio {
  currentTime = 0;
  sampleRate = 100;
  state = "suspended";
  onstatechange: (() => void) | null = null;
  destination = {};
  constructor() {
    contexts.push(this);
  }
  private node(more: object = {}) {
    const param = () => ({ value: 0, setValueAtTime() {}, linearRampToValueAtTime() {}, setTargetAtTime() {} });
    return { gain: param(), frequency: param(), detune: param(), Q: param(), pan: param(), threshold: param(), knee: param(), ratio: param(), attack: param(), release: param(), connect: (to: unknown) => to, disconnect() {}, start() {}, stop() {}, ...more };
  }
  createGain = () => this.node();
  createOscillator = () => this.node();
  createBiquadFilter = () => this.node();
  /** Each note has one of these, and cutting it off is what silences the note. */
  cut = 0;
  createStereoPanner = () => this.node({ disconnect: () => void (this.cut += 1) });
  createDynamicsCompressor = () => this.node();
  createConvolver = () => this.node();
  createBufferSource = () => this.node();
  createBuffer = (_channels: number, length: number) => ({ getChannelData: () => new Float32Array(length) });
  change(state: string) {
    this.state = state;
    this.onstatechange?.();
  }
  resume = async () => void (refuse || this.change("running"));
  close = async () => void (this.state = "closed");
}

/** The panel tab is seen until a test folds the panel. */
let panelSeen: (seen: boolean) => void;
class FakeIntersection {
  constructor(tell: (entries: { isIntersecting: boolean }[]) => void) {
    panelSeen = (isIntersecting) => tell([{ isIntersecting }]);
  }
  observe = () => queueMicrotask(() => act(() => panelSeen(true)));
  disconnect() {}
}

beforeAll(() => provideHostLibraries({}));
beforeEach(() => {
  localStorage.clear();
  contexts = [];
  refuse = false;
  vi.stubGlobal("AudioContext", FakeAudio);
  vi.stubGlobal("IntersectionObserver", FakeIntersection);
});
afterEach(async () => {
  vi.useRealTimers();
  cleanup();
  thePlayer()?.pause();
  delete (globalThis as unknown as Record<symbol, unknown>)[PLACE];
  vi.unstubAllGlobals();
  await closePlugins();
});

/** A team with one task: Writer has it, and asks before finishing. */
function scriptedTeam(): ModelResolver {
  const step: NonNullable<GeneratorModel["generateStep"]> = async (options): Promise<GeneratorModelResult> => {
    const tools = (options.tools ?? []).map((tool) => tool.name);
    if (tools.length === 0) return say('{"items":[]}');
    const said = options.messages.map((m: { content?: unknown }) => (typeof m.content === "string" ? m.content : JSON.stringify(m.content))).join("\n");
    // Its own turns come first: it sees the task's words too.
    if (said.includes("start the launch note")) {
      if (said.includes("call-createTask")) return say("It's under way.");
      return callTool("createTask", { assignee: "teammates.writer", title: "Draft the launch note", goal: "Draft the launch note, and check the price first." });
    }
    if (said.includes("check the price first")) return said.includes("Yes, name it") ? say("Drafted.") : callTool("askUser", { questions: [{ kind: "question", prompt: QUESTION }] });
    return say("It's under way.");
  };
  const model: GeneratorModel = { modelId: "scripted/soundscape", generate: step, generateStep: step };
  return Object.assign(() => model, { resolveId: (id: string) => id });
}

const open = async (options: Parameters<typeof openPlugin>[1] = {}, links: object = {}) => {
  const [app, Panel, Launch] = await Promise.all([openPlugin(SLUG, options), loadScreen<object>(SLUG, "panel.tsx"), loadScreen(SLUG, "launch.tsx")]);
  const page = (fetcher: typeof fetch, panel: boolean, launch: boolean) => (
    <FlowProvider userId="alice" baseUrl="" fetcher={fetcher}>
      {launch ? <Launch /> : null}
      {panel ? <Panel {...links} /> : null}
    </FlowProvider>
  );
  const drawn = render(page(app.fetcher, true, true));
  return { app, draw: (panel: boolean, launch = true, fetcher = app.fetcher) => drawn.rerender(page(fetcher, panel, launch)) };
};
const button = (name: string) => screen.findByRole("button", { name }, { timeout: 5_000 });
/** What is under way, in words. What already happened has its own list. */
const underWay = () => within(document.body).queryByRole("list", { name: "What you hear" });
const missing = () => document.querySelectorAll('[data-missing="true"]').length;

describe("soundscape screens", () => {
  it("is off until pressed, hears a real task get stuck, and lands the last note when you answer", async () => {
    const { app, draw } = await open({ model: scriptedTeam() });
    expect(await screen.findByText("Nobody is working right now.")).toBeTruthy();
    expect(screen.getByText("Off")).toBeTruthy();
    expect(contexts).toHaveLength(0);

    fireEvent.click(await button("Listen"));
    expect(contexts).toHaveLength(1);
    const sounds: string[] = [];
    thePlayer().onNote(({ kind: sound }) => void sounds.push(sound));
    // Leaving the tab leaves it playing.
    draw(false);
    expect(await screen.findByText("Listening")).toBeTruthy();
    expect(contexts[0]!.state).toBe("running");

    const workforce = createWorkforceClient(app.client());
    const session = await workforce.ensureWorkerSession({ worker: "teammates.chief-of-staff" });
    await workforce.send(session.id, "Please start the launch note");
    expect(await screen.findByText(/^1 stuck/, {}, { timeout: 15_000 })).toBeTruthy();
    draw(true);
    await waitFor(() => expect(underWay()?.textContent).toContain("Draft the launch note"));
    expect(missing()).toBe(1);
    expect(sounds).not.toContain("landing");

    fireEvent.change(screen.getByLabelText(`Answer: ${QUESTION}`), { target: { value: "Yes, name it" } });
    fireEvent.click(await button("Answer"));
    await waitFor(() => expect(sounds.filter((sound) => sound === "landing")).toHaveLength(1), { timeout: 15_000 });
    await waitFor(() => expect(sounds.filter((sound) => sound === "chime").length).toBeGreaterThanOrEqual(3), { timeout: 15_000 });
    await waitFor(() => expect(missing()).toBe(0));
    const happened = screen.getByRole("region", { name: "What happened" });
    expect(within(happened).getByText("Needed you")).toBeTruthy();
    expect(within(happened).getAllByText("Finished").length).toBeGreaterThan(0);
    expect(await within(happened).findByText("1 finished", { exact: false }, { timeout: 5_000 })).toBeTruthy();
    fireEvent.click(within(happened).getByRole("button", { name: "Clear" }));
    expect(happened.textContent).toContain("Nothing yet.");

    fireEvent.click(await button("Pause"));
    expect(await screen.findByText("Off")).toBeTruthy();
  }, 60_000);

  it("stops hearing what you leave out, and remembers it", async () => {
    const { app } = await open({ model: scriptedTeam() });
    const workforce = createWorkforceClient(app.client());
    const session = await workforce.ensureWorkerSession({ worker: "teammates.chief-of-staff" });
    await workforce.send(session.id, "Please start the launch note");
    fireEvent.click(await screen.findByRole("button", { name: "Stop hearing this" }, { timeout: 15_000 }));
    await waitFor(() => expect(underWay()).toBeNull());
    await new Promise((done) => setTimeout(done, 2_500));
    expect(underWay()).toBeNull();
    expect(JSON.parse(localStorage.getItem("soundscape.settings")!).leftOut).toHaveLength(1);
  }, 40_000);

  it("plays a labelled sample to its answer, and one press removes it", async () => {
    await open();
    const sample = await button("Hear a sample");
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "setInterval", "clearInterval", "performance", "Date"] });
    fireEvent.click(sample);
    expect(screen.getByText("Sample.")).toBeTruthy();
    expect(screen.getByText("3 working")).toBeTruthy();
    const sounds: string[] = [];
    thePlayer().onNote(({ kind: sound }) => void sounds.push(sound));
    await act(() => vi.advanceTimersByTimeAsync(7_000));
    expect(screen.getByText("2 working")).toBeTruthy();
    expect(sounds.filter((sound) => sound === "chime")).toHaveLength(3);
    await act(() => vi.advanceTimersByTimeAsync(3_000));
    expect(screen.getByText("1 stuck · 1 working")).toBeTruthy();
    expect(missing()).toBe(1);
    screen.getByRole("button", { name: "Answer Writer" }).focus();
    fireEvent.click(screen.getByRole("button", { name: "Answer Writer" }));
    expect(sounds.filter((sound) => sound === "landing")).toHaveLength(1);
    expect(missing()).toBe(0);
    // The button is gone, and the keyboard is on the next thing.
    expect(document.activeElement?.className).toContain("ss-play");
    vi.useRealTimers();
    fireEvent.click(screen.getByRole("button", { name: "Remove sample" }));
    expect(await screen.findByText("Nobody is working right now.")).toBeTruthy();
    expect(screen.queryByText("Sample.")).toBeNull();
    expect(screen.getByText("Off")).toBeTruthy();
  }, 30_000);

  it("never sounds a stuck tune after its last note, whenever the answer comes", async () => {
    const lands: number[] = [];
    await open();
    await screen.findByText("Nobody is working right now.");
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "setInterval", "clearInterval", "performance", "Date"] });
    for (let wait = 9_000; wait < 13_000; wait += 370) {
      act(() => thePlayer().startSample());
      const heard: { kind: string; at: number }[] = [];
      const stop = thePlayer().onNote((note) => void (note.voice === "sample writer" && heard.push(note)));
      await act(() => vi.advanceTimersByTimeAsync(wait));
      const before = heard.length;
      act(() => thePlayer().answerSample());
      const land = heard.slice(before).find((note) => note.kind === "landing")!;
      expect(land.at).toBeGreaterThan(Math.max(...heard.slice(0, before).map((note) => note.at)));
      lands.push(land.at);
      stop();
      act(() => thePlayer().endSample(false));
    }
    expect(lands).toHaveLength(11);
    expect(thePlayer().get().log).toEqual([]);
  }, 30_000);

  it("lands a conversation's last note after its tune, and only while that ending still stands", async () => {
    await open();
    await screen.findByText("Nobody is working right now.");
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "setInterval", "clearInterval", "performance", "Date"] });
    const talk: Voice = { id: "talk one", who: "Writer", what: "Asked you in a conversation", state: "stuck", since: 0, tune: 1, failed: false, questions: [] };
    const read = (...voices: Voice[]) => thePlayer().read({ voices: voices.map((voice) => ({ ...voice })), tasks: new Map() });
    const heard: { kind: string; at: number }[] = [];
    act(() => thePlayer().play());
    thePlayer().onNote((note) => void (note.voice === talk.id && heard.push(note)));

    // How it ended is known only later, and other reads come first. Tried at many points of the tune.
    let writtenAhead = 0;
    for (let wait = 1_000; wait < 9_000; wait += 370) {
      heard.length = 0;
      act(() => void read(talk));
      await act(() => vi.advanceTimersByTimeAsync(wait));
      const [over] = read();
      act(() => void read());
      const last = Math.max(0, ...heard.map((note) => note.at));
      if (last > performance.now() / 1000 + 0.2) writtenAhead += 1;
      act(() => thePlayer().ended(over!, true));
      expect(heard.find((note) => note.kind === "landing")!.at).toBeGreaterThan(last);
    }
    expect(writtenAhead).toBeGreaterThan(0);

    // It asked again before the ending of its last turn was read.
    act(() => void read(talk));
    const [stale] = read();
    act(() => void read(talk));
    heard.length = 0;
    act(() => thePlayer().ended(stale!, true));
    expect(heard).toHaveLength(0);
    expect(thePlayer().get().said).toBe("Writer is stuck: Asked you in a conversation.");
    // It ended once more: heard once, for the later ending.
    const [now] = read();
    act(() => thePlayer().ended(stale!, true));
    expect(heard).toHaveLength(0);
    act(() => thePlayer().ended(now!, true));
    expect(heard.filter((note) => note.kind === "landing")).toHaveLength(1);
  }, 30_000);

  it("drops the rest of a tune already under way when its work gets stuck", async () => {
    await open();
    await screen.findByText("Nobody is working right now.");
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "setInterval", "clearInterval", "performance", "Date"] });
    const working: Voice = { id: "task one", who: "Writer", what: "Draft the launch note", state: "working", since: 0, tune: 1, failed: false, questions: [] };
    const read = (...voices: Voice[]) => act(() => void thePlayer().read({ voices, tasks: new Map() }));
    act(() => thePlayer().music(true));
    act(() => thePlayer().play());
    let caught = 0;
    for (let wait = 1_000; wait < 9_000; wait += 370) {
      let due: { place: number; at: number }[] = [];
      const stop = thePlayer().onNote((note) => {
        if (note.voice !== working.id || note.kind !== "tune") return;
        due.push(note);
        return () => (due = due.filter((one) => one !== note));
      });
      read(working);
      await act(() => vi.advanceTimersByTimeAsync(wait));
      const now = performance.now() / 1000;
      const underWay = due.filter((note) => note.at > now + 0.05).length;
      const cut = contexts[0]!.cut;
      read({ ...working, state: "stuck" });
      // Heard from here on: its tune once, from the start, without the last note.
      expect(due.filter((note) => note.at > now + 0.05).map((note) => note.place)).toEqual([0, 1, 2, 3]);
      expect(contexts[0]!.cut - cut).toBeGreaterThanOrEqual(underWay);
      if (underWay > 0) caught += 1;
      stop();
      read();
      await act(() => vi.advanceTimersByTimeAsync(4_000));
    }
    expect(caught).toBeGreaterThan(0);
  }, 30_000);

  it("starts and stops from its sidebar row, and reads nothing while off and out of sight", async () => {
    await open();
    await screen.findByText("Nobody is working right now.");
    act(() => panelSeen(false));
    expect(thePlayer().get().wanted).toBe(false);
    fireEvent.click(await button("Listen to your team"));
    expect(await screen.findByText("Listening")).toBeTruthy();
    fireEvent.click(await button("Pause Soundscape"));
    expect(await screen.findByText("Off")).toBeTruthy();
    expect(thePlayer().get().wanted).toBe(false);
  }, 30_000);

  it("is silent while work goes well, until you want music", async () => {
    await open();
    await screen.findByText("Nobody is working right now.");
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "setInterval", "clearInterval", "performance", "Date"] });
    const working: Voice = { id: "task one", who: "Writer", what: "Draft the launch note", state: "working", since: 0, tune: 1, failed: false, questions: [] };
    let heard = 0;
    act(() => thePlayer().play());
    thePlayer().onNote(() => void (heard += 1));
    act(() => void thePlayer().read({ voices: [working], tasks: new Map() }));
    await act(() => vi.advanceTimersByTimeAsync(60_000));
    expect(heard).toBe(0);
    fireEvent.click(screen.getByRole("radio", { name: "With music" }));
    await act(() => vi.advanceTimersByTimeAsync(15_000));
    expect(heard).toBeGreaterThan(4);
    expect(JSON.parse(localStorage.getItem("soundscape.settings")!).music).toBe(true);
    // Back to signals: what was written ahead is dropped too.
    fireEvent.click(screen.getByRole("radio", { name: "Signals only" }));
    heard = 0;
    await act(() => vi.advanceTimersByTimeAsync(60_000));
    expect(heard).toBe(0);
  }, 30_000);

  it("ends a sample that another window cut off, so the real team is heard again", async () => {
    await open();
    fireEvent.click(await button("Hear a sample"));
    act(() => {
      localStorage.setItem("soundscape.playing", JSON.stringify({ id: "other", at: Date.now() }));
      window.dispatchEvent(new StorageEvent("storage", { key: "soundscape.playing" }));
    });
    expect(screen.queryByText("Sample.")).toBeNull();
    fireEvent.click(await button("Listen here instead"));
    expect(await screen.findByText("Listening")).toBeTruthy();
  }, 30_000);

  it("keeps volume and mute, agrees with another window, and gives way to it", async () => {
    await open();
    fireEvent.click(await button("Listen"));
    fireEvent.change(screen.getByLabelText("Volume"), { target: { value: "30" } });
    expect(JSON.parse(localStorage.getItem("soundscape.settings")!)).toMatchObject({ volume: 0.3, muted: false });
    fireEvent.click(await button("Mute"));
    expect((await button("Mute")).getAttribute("aria-pressed")).toBe("true");
    // Muted, it goes on watching.
    expect(await screen.findByText("Muted")).toBeTruthy();

    const elsewhere = (key: string, value: unknown) =>
      act(() => {
        localStorage.setItem(key, JSON.stringify(value));
        window.dispatchEvent(new StorageEvent("storage", { key }));
      });
    elsewhere("soundscape.settings", { volume: 0.8, muted: false, leftOut: [] });
    expect((screen.getByLabelText("Volume") as HTMLInputElement).value).toBe("80");
    elsewhere("soundscape.playing", { id: "other", at: Date.now() });
    expect(await button("Listen here instead")).toBeTruthy();
    expect(screen.getAllByText("Listening in another window")).toHaveLength(2);
  }, 30_000);

  it("says so when the browser can't or won't make sound, and when it stops it", async () => {
    vi.stubGlobal("AudioContext", undefined);
    await open();
    fireEvent.click(await button("Listen"));
    expect((await screen.findByRole("alert")).textContent).toContain("can't make sound here");
    expect(await button("Pause")).toBeTruthy();
    fireEvent.click(await button("Pause"));

    vi.stubGlobal("AudioContext", FakeAudio);
    refuse = true;
    fireEvent.click(await button("Listen"));
    expect((await screen.findByText(/browser stopped the sound/, {}, { timeout: 4_000 })).textContent).toBeTruthy();
    refuse = false;
    fireEvent.click(await button("Listen"));
    act(() => contexts.at(-1)!.change("interrupted"));
    expect(await screen.findByText(/browser stopped the sound/)).toBeTruthy();
    expect(await button("Listen")).toBeTruthy();
  }, 30_000);

  it("rests and says so while Workstation doesn't answer, and stops when the plugin is gone", async () => {
    const { app, draw } = await open();
    let down = false;
    const fetcher: typeof fetch = (input, init) => (down ? Promise.reject(new TypeError("down")) : app.fetcher(input, init));
    draw(true, true, fetcher);
    await screen.findByText("Nobody is working right now.");
    fireEvent.click(await button("Listen"));
    down = true;
    expect((await screen.findByRole("alert", {}, { timeout: 15_000 })).textContent).toContain("isn't answering");
    down = false;
    await waitFor(() => expect(screen.queryByRole("alert")).toBeNull(), { timeout: 15_000 });
    draw(false, false, fetcher);
    await waitFor(() => expect(thePlayer().get().playing).toBe(false), { timeout: 4_000 });
  }, 50_000);
});
