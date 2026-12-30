/**
 * The `the-newsroom` example plugin in the real Teammates host: what is packed, the rules that move a
 * story and send it back, and what each desk's teammate can and can't do. Its screens, which start
 * the teammates: `example-the-newsroom-ui.test.tsx`.
 */
import { afterEach, describe, expect, it } from "vitest";
import { viewRef } from "@flow-state-dev/client";
import { createWorkforceClient } from "@flow-state-dev/workforce/browser";
import { apply, assignment, DESK, type Desk, type Edit, EMPTY, type HandOn, locate, LONGEST, MOST, type Newsroom, NO_SOURCE, nowOn, PATIENCE, Refused, sentBack, type Story } from "../../../plugins/the-newsroom/ui/rules";
import { changes } from "../../../plugins/the-newsroom/ui/changes";
import { BOUNCED, FRAMES } from "../../../plugins/the-newsroom/ui/sample";
import { callTool, closePlugins, openPlugin, type OpenedPlugin, packExample, say, scriptedModel } from "./example-plugin-host";

const SLUG = "the-newsroom";
const ID = "newsroom-1";
afterEach(closePlugins);

const hand = (work: HandOn, more: { fix?: string; open?: string } = {}): Edit => ({ do: "handOn", id: ID, work, ...more });
const SEND: Edit = { do: "send", id: ID, kind: "update", tip: "The bridge opens again" };
const PITCH: HandOn = { desk: "pitch", headline: "The bridge is back", angle: "It opens after a year.", questions: ["When?"] };
const REPORT: HandOn = { desk: "report", facts: [{ text: "It opens on Monday.", source: "notes/bridge.md" }] };
const WRITE: HandOn = { desk: "write", headline: "Bridge opens", body: "The bridge opens on “Monday” — at last.\n\nBikes can cross too." };
const CHECK: HandOn = { desk: "check", checks: [{ fact: "f1", holds: true, says: "Opens Monday" }] };
const back = (from: Desk, to: string, more: { quote?: string; reason?: string } = {}): Edit => ({ do: "sendBack", id: ID, from, to, problems: [{ quote: "opens on", reason: "The notice says Thursday.", ...more }] });
const play = (edits: readonly Edit[], from: Newsroom = EMPTY) => edits.reduce((now, edit) => apply(now, edit, 0), from);
const only = (now: Newsroom): Story => now.stories[0]!;
const TO_CHECK = [SEND, hand(PITCH), hand(REPORT), hand(WRITE)];

describe("how a story goes round", () => {
  it("goes desk by desk, and back to the desk that has to fix it with the reason and the exact words", () => {
    const checking = play(TO_CHECK);
    expect(only(checking).place).toBe("check");
    // The quote is found whichever quotation marks and dashes the model typed.
    const returned = play([back("check", "report", { quote: 'on "Monday" - at last' })], checking);
    expect(only(returned)).toMatchObject({ place: "report", returns: [{ from: "check", to: "report", about: [{ quote: "on “Monday” — at last", reason: "The notice says Thursday." }], fix: null }] });
    expect(assignment(only(returned), false)).toContain("Fact-checker sent it back to you: “The notice says Thursday.”");

    // It can't go on until the desk says what it did about it.
    expect(() => play([hand(REPORT)], returned)).toThrow("Say in `fix`");
    const fixed = play([hand(REPORT, { fix: "I read the new notice." }), hand(WRITE), hand(CHECK), hand({ ...WRITE, desk: "copy" })], returned);
    expect(only(fixed)).toMatchObject({ place: "done", draft: { by: "copy" }, returns: [{ fix: "I read the new notice." }] });
    expect(nowOn(only(fixed))).toBe("Finished");
  });

  it("doesn't pass on a wrong fact the story uses while it can still go back", () => {
    const verdict = (more: object) => hand({ desk: "check", checks: [{ fact: "f1", holds: false, note: "The notice says Thursday.", ...more }] });
    const checking = play(TO_CHECK);
    expect(() => play([verdict({})], checking)).toThrow("f1 doesn't hold");
    // One the draft never mentions is no reason to go round again, and nobody has to hear of it.
    expect(only(play([verdict({ unused: true })], checking))).toMatchObject({ place: "copy", facts: [] });
  });

  it("can't loop: past the limit a send-back is refused, and what isn't settled is on the finished story", () => {
    let now = play(TO_CHECK);
    for (let i = 0; i < MOST.returns; i += 1) now = play([back("check", "write"), hand(WRITE, { fix: "Changed it." })], now);
    expect(only(now).place).toBe("check");
    expect(() => play([back("check", "write")], now)).toThrow(`${MOST.returns} times, which is the limit`);
    expect(() => play([hand({ desk: "check", checks: [{ fact: "f1", holds: false }] })], now)).toThrow("needs a few words");
    // The limit is the story's, not one desk's.
    const copy = play([hand({ desk: "check", checks: [{ fact: "f1", holds: false, note: "The notice says Thursday." }] }, { open: "The day is in doubt." })], now);
    expect(() => play([back("copy", "write")], copy)).toThrow("limit");
    const done = only(play([hand({ ...WRITE, desk: "copy" })], copy));
    expect(done).toMatchObject({ place: "done", facts: [{ check: { holds: false, note: "The notice says Thursday." } }], open: [{ desk: "check", text: "The day is in doubt." }] });
    expect(nowOn(done)).toBe("Finished. Check a few things first");
    // Before the limit only the reporter may leave a point open: the others are told to send it back instead.
    const early = play([SEND, hand(PITCH), hand(REPORT, { open: "Nobody says why." })]);
    expect(only(early).open).toEqual([{ desk: "report", text: "Nobody says why." }]);
    expect(() => play([hand(WRITE, { open: "Nobody says why it closed." })], early)).toThrow("can still be sent back");
    // A change the user asks for starts the count again.
    expect(sentBack(only(play([{ do: "change", id: ID, to: "write", reason: "Shorter." }], { stories: [done], version: 0 })))).toBe(0);
  });

  it("refuses words the draft doesn't hold, a missing source, a fact left out, and a desk that isn't earlier", () => {
    const checking = play(TO_CHECK);
    expect(() => play([back("check", "report", { quote: "opens on Friday" })], checking)).toThrow("aren't in the draft");
    expect(() => play([back("check", "report", { quote: "" })], checking)).toThrow("exact words");
    expect(() => play([back("check", "report", { reason: " " })], checking)).toThrow("needs a few words");
    expect(() => play([back("check", "copy")], checking)).toThrow("before yours: pitch, report, write");
    expect(() => play([hand({ desk: "check", checks: [] })], checking)).toThrow("whether f1 holds");
    // "It holds" is worth little without the words that show it.
    expect(() => play([hand({ desk: "check", checks: [{ fact: "f1", holds: true }] })], checking)).toThrow("in its own words");
    expect(() => play([SEND, hand(PITCH), hand({ desk: "report", facts: [{ text: "It opens.", source: NO_SOURCE }] })])).toThrow("needs a source");
    expect(() => play([SEND, hand(PITCH), hand({ desk: "report", facts: [{ text: "It opens.", source: "" }] })])).toThrow("source of fact 1");
    expect(() => play([SEND, hand(PITCH), hand({ desk: "report", facts: [] })])).toThrow("at least one fact");
    expect(() => play([{ ...SEND, tip: "x".repeat(LONGEST.tip + 1) } as Edit])).toThrow("too long");
  });

  it("lets only the desk that has the story act on it, and nobody once the user stopped it", () => {
    const reporting = play([SEND, hand(PITCH)]);
    expect(() => play([hand(WRITE)], reporting)).toThrow("Reporter has it");
    const stopped = play([{ do: "stop", id: ID }], reporting);
    expect(() => play([hand(REPORT)], stopped)).toThrow("stopped");
    expect(only(play([{ do: "resume", id: ID }, hand(REPORT)], stopped)).place).toBe("write");
  });

  it("finds a quote across line breaks, and nothing for an empty one", () => {
    expect(locate("a  b\nc", "b c")).toEqual([3, 6]);
    expect(locate("a (b) c", "(b)")).toEqual([2, 5]);
    expect(locate("abc", " ")).toBeNull();
  });

  it("plays the sample through the same rules, with the send-back as its second step", () => {
    expect(FRAMES[BOUNCED - 1]!.place).toBe("check");
    expect(FRAMES[BOUNCED]).toMatchObject({ place: "write", returns: [{ about: [{ quote: "5 times faster" }, { quote: "included in every plan" }], fix: null }] });
    expect(FRAMES.at(-1)).toMatchObject({ place: "done", facts: [{ check: { holds: true } }, { check: { holds: true } }, { check: { holds: true } }] });
    expect(FRAMES.at(-1)!.draft!.body).not.toContain("5 times");
  });

  it("keeps the lines, lists and subheadings of a text, and drops the bold", () => {
    const body = "Two things are  new:\n\n## For you\n* **Faster** exports\n- Sign-on\n\n\nThanks,\nAnna";
    expect(only(play([SEND, hand(PITCH), hand(REPORT), hand({ ...WRITE, body })])).draft!.body).toBe("Two things are new:\n\n## For you\n- Faster exports\n- Sign-on\n\nThanks,\nAnna");
  });
});

describe("the user's own draft", () => {
  const OWN: Edit = { do: "send", id: ID, kind: "email", tip: "", draft: "Subject: The bridge\n\nHi all,\n\nIt opens on Monday. 900 people asked for it.\n\nAnna" };
  const FOUND: HandOn = { desk: "report", facts: [{ text: "It opens on Thursday.", source: "notes/bridge.md" }, { text: "900 people asked for it.", source: NO_SOURCE }] };
  const verdicts: HandOn = { desk: "check", checks: [{ fact: "f1", holds: true, says: "Opens Thursday" }, { fact: "f2", holds: false }] };

  it("is looked up and checked first, and only goes to the writer with something to correct", () => {
    const checking = play([OWN, hand(FOUND)]);
    expect(only(checking)).toMatchObject({ place: "check", draft: { headline: "The bridge", by: "you" } });
    // What nothing backs is the user's to settle, so it doesn't go round for that. It is on the finished text instead.
    const clean = only(play([hand(verdicts)], checking));
    expect(clean).toMatchObject({ place: "copy", facts: [{ check: { holds: true } }, { check: { holds: false, note: "Nothing I could open backs this." } }] });
    expect(() => play([hand({ desk: "check", checks: [{ fact: "f1", holds: true, says: "x" }, { fact: "f2", holds: true, says: "x" }] })], checking)).toThrow("has no source");
    // The copy editor doesn't cut it for them either.
    expect(() => play([{ do: "sendBack", id: ID, from: "copy", to: "write", problems: [{ quote: "900 people asked for it", reason: "No source." }] }], play([hand(verdicts)], checking))).toThrow("hand it on");
    const back2 = play([{ do: "sendBack", id: ID, from: "check", to: "write", problems: [{ quote: "on Monday", reason: "The notice says Thursday." }] }], checking);
    expect(only(back2).place).toBe("write");
    const again = only(play([hand({ desk: "write", headline: "The bridge", body: "Hi all,\n\nIt opens on Thursday." }, { fix: "Corrected the day." })], back2));
    expect(again).toMatchObject({ place: "check", yours: { body: "Hi all,\n\nIt opens on Monday. 900 people asked for it.\n\nAnna" } });
  });

  it("goes through when it has nothing to look up, and says that nothing was checked", () => {
    const thanks: Edit = { do: "send", id: ID, kind: "email", tip: "", draft: "Hi Anna,\n\nThank you!\n\nBest wishes" };
    const through = play([thanks, hand({ desk: "report", facts: [] }), hand({ desk: "check", checks: [] }), hand({ desk: "copy", headline: "", body: "Hi Anna,\n\nThank you!\n\nBest wishes" })]);
    expect(nowOn(only(through))).toBe("Finished. It has no facts to check");
  });

  it("was never pitched, so it can't be sent back there, and new facts the user asks for do reach the writer", () => {
    const checking = play([OWN, hand(FOUND)]);
    expect(() => play([{ do: "sendBack", id: ID, from: "check", to: "pitch", problems: [{ quote: "on Monday", reason: "No." }] }], checking)).toThrow("goes back to the writer, who corrects it: write");
    // A real fact-checker sent it to the reporter three times, and nobody corrected a word.
    expect(() => play([{ do: "sendBack", id: ID, from: "check", to: "report", problems: [{ quote: "on Monday", reason: "No." }] }], checking)).toThrow("goes back to the writer");
    expect(() => play([{ do: "sendBack", id: ID, from: "report", to: "pitch", problems: [{ reason: "No." }] }], play([OWN]))).toThrow("no desk before yours");
    const done = play([hand(verdicts), hand({ desk: "copy", headline: "The bridge", body: "Hi." })], checking);
    expect(only(play([{ do: "change", id: ID, to: "report", reason: "Say where." }, hand(FOUND, { fix: "Added it." })], done)).place).toBe("write");
  });

  it("takes a first line as the headline only when it reads like one", () => {
    const headline = (draft: string) => only(play([{ ...OWN, draft } as Edit])).draft!.headline;
    expect(headline("# New in 2.3\nExports are faster.")).toBe("New in 2.3");
    expect(headline("New in 2.3\n\nExports are faster.")).toBe("New in 2.3");
    expect(headline("Hi Anna,\n\nExports are faster.")).toBe("");
    expect(headline("Exports are faster")).toBe("");
    expect(() => play([{ ...OWN, draft: " \n" } as Edit])).toThrow("empty");
  });

  it("shows what changed, word by word, and puts together to the new text", () => {
    const pieces = changes("Hi,\n\nIt is 5 times faster now.", "Hi,\n\nIt is up to 3 times faster now.");
    expect(pieces.filter((one) => one.kind !== "same")).toEqual([{ kind: "gone", text: "5 " }, { kind: "new", text: "up to 3 " }]);
    expect(pieces.filter((one) => one.kind !== "gone").map((one) => one.text).join("")).toBe("Hi,\n\nIt is up to 3 times faster now.");
    // A line that went doesn't swallow the change to the line above it.
    const long = changes("- Sign-on is there for every plan\n\n900 people asked for it.\n\nBye", "- Sign-on is there for Business\n\nBye");
    expect(long.filter((one) => one.kind !== "same").map((one) => [one.kind, one.text.trim()])).toEqual([["gone", "every plan"], ["new", "Business"], ["gone", "900 people asked for it."]]);
    // Words and lines cut from the end keep the space or line break they stood behind.
    expect(changes("The bridge opens Monday.", "The bridge opens")).toEqual([{ kind: "same", text: "The bridge opens" }, { kind: "gone", text: " Monday." }]);
    expect(changes("It opens.\nBye", "It opens.")).toEqual([{ kind: "same", text: "It opens." }, { kind: "gone", text: "\nBye" }]);
    expect(changes("same", "same")).toEqual([{ kind: "same", text: "same" }]);
  });
});

describe("who starts a desk", () => {
  const take = (after: string | null = null, landing = 1): Edit => ({ do: "take", id: ID, landing, after });
  const sent = (requestId: string): Edit => ({ do: "sent", id: ID, landing: 1, flow: "agent", requestId });

  it("is one window only, until that window has had its time", () => {
    const taken = apply(play([SEND]), take(), 1_000);
    expect(() => apply(taken, take(), 1_000 + PATIENCE)).toThrow(Refused);
    expect(only(apply(taken, take(), 1_001 + PATIENCE)).run).toMatchObject({ tries: 1, sent: null });
    // Once it was sent, no wait frees it.
    expect(() => apply(apply(taken, sent("r1"), 1_000), take(), 9 * PATIENCE)).toThrow(Refused);
  });

  it("reminds a teammate once, and then the story says it stopped", () => {
    const first = play([SEND, take(), sent("r1")]);
    expect(() => play([take("r0")], first)).toThrow(Refused);
    const second = play([take("r1"), sent("r2")], first);
    expect(only(second).run!.tries).toBe(2);
    expect(() => play([take("r2")], second)).toThrow(Refused);
    const stalled = play([{ do: "stall", id: ID, landing: 1, after: "r2", why: "It ended." }], second);
    expect(nowOn(only(stalled))).toBe("Pitch editor got stuck");
    expect(only(play([{ do: "resume", id: ID }], stalled))).toMatchObject({ place: "pitch", landing: 2, run: null, halt: null });
  });

  it("can't start or stop a desk the story has left", () => {
    const moved = play([SEND, take(), sent("r1"), hand(PITCH)]);
    expect(() => play([take("r1")], moved)).toThrow(Refused);
    expect(() => play([{ do: "stall", id: ID, landing: 1, after: "r1", why: "Late." }], moved)).toThrow(Refused);
    expect(only(moved)).toMatchObject({ place: "report", landing: 2, run: null });
  });
});

const shown = async (app: OpenedPlugin, user?: string) => (await app.client(user).view(viewRef(SLUG, "show"), {} as never)).value as Newsroom;
let sessions = 0;
const edit = async (app: OpenedPlugin, one: unknown, user?: string) => {
  const sent = await app.client(user).flow(SLUG).send("edit", { edit: one }, { sessionId: `edit-${(sessions += 1)}` });
  return (await sent.result()) as { status: string; output: { newsroom: Newsroom; refused?: string } };
};
const turn = async (app: OpenedPlugin, worker: string, message: string) => {
  const workforce = createWorkforceClient(app.client());
  const session = await workforce.ensureWorkerSession({ worker });
  const { requestId } = await workforce.send(session.id, message);
  return app.client().flow(session.flowId ?? session.flowKind).request(requestId).result();
};

describe("the-newsroom plugin", () => {
  it("is packed as committed", async () => {
    const { files, committed, built } = await packExample(SLUG);
    expect(built).toEqual(committed);
    expect(files).toContain("icon.svg");
    expect(files).not.toContain("screenshot.png");
  });

  it("gives each desk its own tools, tells a teammate why it was refused, and keeps the stories per user and over a restart", async () => {
    const { resolver, calls } = scriptedModel([
      callTool("fileNewsroomFacts", { story: ID, facts: REPORT.desk === "report" ? REPORT.facts : [] }),
      say("Not mine yet."),
      callTool("readNewsroomStory", { story: ID }),
      callTool("pitchNewsroomStory", { story: ID, headline: PITCH.desk === "pitch" ? PITCH.headline : "", angle: "It opens after a year.", questions: ["When?"] }),
      say("Pitched."),
      say("Hello."),
    ]);
    let app = await openPlugin(SLUG, { model: resolver });
    expect((await edit(app, SEND)).output.refused).toBeUndefined();

    await turn(app, DESK.report.worker, "Go on");
    expect(calls[0]!.tools).toEqual(expect.arrayContaining(["fileNewsroomFacts", "sendNewsroomStoryBack", "fetch"]));
    expect(calls[0]!.tools).not.toContain("passNewsroomCheck");
    expect(calls[1]!.prompt).toContain("Pitch editor has it");
    expect(only(await shown(app)).place).toBe("pitch");

    await turn(app, DESK.pitch.worker, "Go on");
    expect(calls[3]!.prompt).toContain("What the user asked for, in their words: The bridge opens again");
    expect(only(await shown(app))).toMatchObject({ place: "report", pitch: { headline: "The bridge is back" } });
    expect((await shown(app, "bob")).stories).toEqual([]);

    await turn(app, "teammates.writer", "Hi");
    expect(calls.at(-1)!.tools.filter((name) => name.includes("Newsroom"))).toEqual([]);

    app = await app.restart();
    expect(only(await shown(app)).place).toBe("report");
  });

  it("doesn't let a page do a desk's work", async () => {
    const app = await openPlugin(SLUG);
    await edit(app, SEND);
    expect((await edit(app, hand(PITCH))).status).toBe("failed");
    expect(only(await shown(app)).place).toBe("pitch");
  });
});
