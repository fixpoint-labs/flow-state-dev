/** The `soundscape` example plugin: what is packed, how work becomes voices, and how voices become music. Its screens: `example-soundscape-ui.test.tsx`. */
import { afterEach, describe, expect, it } from "vitest";
import { createWorkforceClient } from "@flow-state-dev/workforce/browser";
import { begin, chime, compose, HEARD, landing, LAST, semitones, TUNES, type Chord, type Note, type Score } from "../../../plugins/soundscape/ui/score";
import { changes, inWords, marksOf, readWork, TUNE_COUNT, tunesOf, type Inbox, type Voice } from "../../../plugins/soundscape/ui/work";
import { closePlugins, openPlugin, packExample, say, scriptedModel } from "./example-plugin-host";

const SLUG = "soundscape";
afterEach(closePlugins);

describe("soundscape plugin", () => {
  it("is packed as committed", async () => {
    const { files, committed, built } = await packExample(SLUG);
    expect(built).toEqual(committed);
    expect(files).toContain("icon.svg");
    expect(files).not.toContain("screenshot.png");
  });

  it("adds a sidebar row that opens nothing over the chat, and a panel tab, and both build", async () => {
    const app = await openPlugin(SLUG);
    for (const [slot, key] of [["sectionItems", "workers/soundscape"], ["panelTabs", "soundscape"]] as const) {
      const fill = (await app.fills(slot)).find((one) => one.key === key);
      expect(fill).toBeDefined();
      expect(fill!.error).toBeUndefined();
      expect(fill!.fields?.opens).toBeUndefined();
    }
    // Without one, the panel draws the tab as the letter S.
    expect((await app.fills("panelTabs")).find((one) => one.key === "soundscape")!.fields?.icon).toBe("volume");
  });

  it("only listens: a teammate gets no tool and no words from it", async () => {
    const { resolver, calls } = scriptedModel([say("Hello.")]);
    const app = await openPlugin(SLUG, { model: resolver });
    const workforce = createWorkforceClient(app.client());
    const session = await workforce.ensureWorkerSession({ worker: "teammates.writer" });
    const { requestId } = await workforce.send(session.id, "Hi");
    expect((await app.client().flow(session.flowId ?? session.flowKind).request(requestId).result()).status).toBe("completed");
    expect(calls).toHaveLength(1);
    expect(calls[0]!.tools.length).toBeGreaterThan(0);
    expect(`${calls[0]!.tools.join(" ")} ${calls[0]!.prompt}`).not.toMatch(/soundscape/i);
  });
});

const NOW = 1_800_000_000_000;
const HOUR = 3_600_000;
type Task = Inbox["tasks"][number];
const task = (id: string, more: Partial<Task> = {}): Task => ({ boardRef: "c.tasks", ownerSessionId: "c", id, title: `Task ${id}`, status: "running", assignee: "teammates.writer", error: null, updatedAt: NOW, startedAt: NOW, completedAt: null, ...more });
const waits = (taskId: string, hold = "q1"): Inbox["items"][number] => ({
  id: `item-${taskId}`,
  since: NOW,
  task: { board: "c.tasks", taskId },
  holds: [{ id: hold, answerable: true, ask: { kind: "question", prompt: "Which one?" }, source: { kind: "task", flowId: "agent", sessionId: "c", action: "updateTask_tasks", taskId } }],
});
const TEAM = [{ id: "teammates.writer", name: "Writer" }, { id: "teammates.coder", name: "Coder" }];
const read = (inbox: Partial<Inbox>, more: Partial<Parameters<typeof readWork>[0]> = {}) => readWork({ inbox: { items: [], tasks: [], ...inbox }, team: TEAM, talks: [], now: NOW, leftOut: [], ...more });

describe("the team's work as voices", () => {
  it("hears work under way and work that waits on you, and nothing that only waits its turn", () => {
    const { voices } = read({
      tasks: [task("a"), task("b"), task("queued", { status: "queued", startedAt: null }), task("child", { status: "waiting" }), task("done", { status: "done" }), task("off", { status: "cancelled" })],
      items: [waits("b")],
    });
    expect(voices.map((voice) => [voice.what, voice.state])).toEqual([["Task b", "stuck"], ["Task a", "working"]]);
    expect(voices[0]).toMatchObject({ who: "Writer", questions: [{ prompt: "Which one?" }] });
    expect(inWords(voices)).toBe("1 stuck · 1 working");
  });

  it("hears a fresh failure as stuck, and not one from days ago", () => {
    const failed = (id: string, ago: number) => task(id, { status: "failed", completedAt: NOW - ago });
    expect(read({ tasks: [failed("new", HOUR), failed("old", 48 * HOUR)] }).voices.map((voice) => [voice.what, voice.failed])).toEqual([["Task new", true]]);
  });

  it("keeps one voice for a conversation that goes from answering to asking", () => {
    const talks = [{ id: "s1", worker: "teammates.coder", running: true, updatedAt: NOW }];
    const asks: Inbox["items"][number] = { id: "x", since: NOW, task: null, holds: [{ ...waits("z").holds[0]!, detail: { sessionId: "s1", workerId: "teammates.coder" } }] };
    const before = read({}, { talks }).voices[0]!;
    const after = read({ items: [asks] }).voices[0]!;
    expect([before.state, after.state]).toEqual(["working", "stuck"]);
    expect([after.id, after.who, after.tune]).toEqual([before.id, "Coder", before.tune]);
  });

  it("stays quiet about what was left out until something new holds it", () => {
    const stuck = read({ tasks: [task("a")], items: [waits("a")] }).voices[0]!;
    const leftOut = marksOf(stuck);
    expect(read({ tasks: [task("a")], items: [waits("a")] }, { leftOut }).voices).toEqual([]);
    expect(read({ tasks: [task("a")], items: [waits("a", "q2")] }, { leftOut }).voices).toHaveLength(1);
    // Two questions left out, and one of them answered elsewhere: nothing new, so still quiet.
    const both: Inbox["items"][number] = { ...waits("a"), holds: [...waits("a").holds, ...waits("a", "q2").holds] };
    const marks = marksOf(read({ tasks: [task("a")], items: [both] }).voices[0]!);
    expect(read({ tasks: [task("a")], items: [waits("a", "q2")] }, { leftOut: marks }).voices).toEqual([]);
  });

  it("gives each teammate a tune of their own, the same every time", () => {
    const ids = Array.from({ length: TUNE_COUNT }, (_, index) => `teammates.t${index}`);
    const tunes = tunesOf(ids);
    expect(new Set(tunes.values()).size).toBe(TUNE_COUNT);
    expect(tunesOf([...ids].reverse())).toEqual(tunes);
  });

  it("lands the last note when work goes on, chimes when it is done, and does neither when it was cancelled", () => {
    const working = read({ tasks: [task("a")] });
    const stuck = read({ tasks: [task("a")], items: [waits("a")] });
    const words = ({ landed, finished }: ReturnType<typeof changes>) => [landed.length, finished.length];
    expect(words(changes(stuck, working, []))).toEqual([1, 0]);
    // Answered, and queued to go on.
    expect(words(changes(stuck, read({ tasks: [task("a", { status: "queued" })] }), []))).toEqual([1, 0]);
    expect(words(changes(stuck, read({ tasks: [task("a", { status: "done" })] }), []))).toEqual([1, 1]);
    expect(words(changes(working, read({ tasks: [task("a", { status: "done" })] }), []))).toEqual([0, 1]);
    expect(words(changes(working, read({ tasks: [task("a", { status: "cancelled" })] }), []))).toEqual([0, 0]);
    expect(words(changes(stuck, read({ tasks: [task("a", { status: "cancelled" })] }), []))).toEqual([0, 0]);
    expect(words(changes(stuck, read({ tasks: [task("a")], items: [waits("a")] }, { leftOut: marksOf(stuck.voices[0]!) }), marksOf(stuck.voices[0]!)))).toEqual([0, 0]);
  });
});

const voice = (id: string, tune: number, state: Voice["state"] = "working"): Voice => ({ id, who: id, what: id, tune, state, since: null, failed: false, questions: [] });
/** `seconds` of music as the player writes it, a little at a time. */
function listen(score: Score, voices: readonly Voice[], from: number, seconds: number): { score: Score; notes: Note[]; chords: Chord[] } {
  const notes: Note[] = [];
  const chords: Chord[] = [];
  for (let now = from; now < from + seconds; now += 0.4) {
    const written = compose(score, voices, now, now + 1);
    score = written.score;
    notes.push(...written.notes);
    chords.push(...written.chords);
  }
  return { score, notes: notes.sort((a, b) => a.at - b.at), chords };
}

describe("the music", () => {
  it("ends every tune at home, from a note that isn't", () => {
    expect(TUNES).toHaveLength(TUNE_COUNT);
    for (const tune of TUNES) {
      expect(tune).toHaveLength(LAST + 1);
      expect(semitones(tune[LAST]!) % 12).toBe(0);
      expect(semitones(tune[LAST - 1]!) % 12).not.toBe(0);
    }
    expect(new Set(TUNES.map(String)).size).toBe(TUNE_COUNT);
  });

  it("leaves out the last note only while stuck, with silence after it, and lands it once", () => {
    const busy = [voice("a", 1), voice("b", 5)];
    const first = listen(begin(0, 7), busy, 0, 60);
    expect(first.notes.some((note) => note.voice === "a" && note.place === LAST)).toBe(true);

    const second = listen(first.score, [voice("a", 1, "stuck"), voice("b", 5)], 60, 90);
    const stuck = second.notes.filter((note) => note.voice === "a");
    expect(stuck[0]!.at - 60).toBeLessThan(2);
    expect(stuck.some((note) => note.place === LAST)).toBe(false);
    for (const last of stuck.filter((note) => note.place === LAST - 1)) {
      expect(second.notes.filter((note) => note.at > last.at && note.at < last.at + 3)).toEqual([]);
    }
    // The other teammate is still there, softer.
    const other = second.notes.filter((note) => note.voice === "b" && note.at > 63);
    expect(other.length).toBeGreaterThan(5);
    expect(Math.max(...other.map((note) => note.loud))).toBeLessThan(Math.min(...stuck.map((note) => note.loud)));

    expect(landing(voice("a", 1), 150)).toMatchObject({ voice: "a", place: LAST, step: TUNES[1]![LAST] });
  });

  it("is never crowded over an hour, however much work there is", () => {
    const many = Array.from({ length: 9 }, (_, index) => voice(`v${index}`, index));
    const { notes, chords } = listen(begin(0, 3), many, 0, 3_600);
    expect(new Set(notes.map((note) => note.voice)).size).toBe(HEARD);
    for (let minute = 0; minute < 60; minute += 1) {
      const heard = notes.filter((note) => note.at >= minute * 60 && note.at < minute * 60 + 60).length;
      expect(heard).toBeGreaterThan(30);
      expect(heard).toBeLessThanOrEqual(65);
    }
    expect(chords).toHaveLength(151);
    const rest = listen(begin(0, 3), [], 0, 600);
    expect(rest.notes).toEqual([]);
    expect(rest.chords.length).toBeGreaterThan(20);
  });

  it("without music, brings stuck work back ever less often and says nothing else", () => {
    let score = begin(0, 7);
    const starts: number[] = [];
    for (let now = 0; now < 600; now += 0.4) {
      const written = compose(score, [voice("a", 1), voice("b", 2, "stuck")], now, now + 1, false);
      score = written.score;
      expect(written.chords).toEqual([]);
      expect(written.notes.every((note) => note.voice === "b" && note.place !== LAST)).toBe(true);
      starts.push(...written.notes.filter((note) => note.place === 0).map((note) => note.at));
    }
    const gaps = starts.slice(1).map((at, index) => Math.round(at - starts[index]!));
    expect(starts[0]).toBeLessThan(5);
    expect(gaps).toEqual([30, 60, 120, 120, 120, 120]);
  });

  it("goes on from now after the computer slept, and hears new work soon", () => {
    const { score } = listen(begin(0, 1), [voice("a", 1)], 0, 30);
    const woke = compose(score, [voice("a", 1)], 7_200, 7_201);
    expect(woke.notes.length).toBeLessThanOrEqual(5);
    expect(woke.notes.every((note) => note.at >= 7_200)).toBe(true);
    const joined = listen(score, [voice("a", 1), voice("b", 2)], 30, 3);
    expect(joined.notes[0]!.voice).toBe("b");
  });

  it("chimes upwards, ending on home's own chord", () => {
    const notes = chime(voice("a", 1), 4);
    expect(notes.map((note) => note.step)).toEqual([5, 8, 10]);
    expect(notes[0]!.at).toBe(4);
  });
});
