/** Comments on a document in the `artifacts` plugin: the rules they follow, Maker's answers in the real host, and the screen. */
import "./example-plugin-dom"; // First: the DOM testing-library looks for.
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { viewRef } from "@flow-state-dev/client";
import { provideHostLibraries } from "@flow-state-dev/app/react";
import { FlowProvider } from "@flow-state-dev/react";
import { createWorkforceClient } from "@flow-state-dev/workforce/browser";
import { answered, isOn, keptOf, NO_TALK, requestFor, send, sentences, sentOf, traced, undone, write, wrongAnswers, type Comment, type Talk } from "../../../plugins/artifacts/ui/comments";
import { drawnIn, newWords } from "../../../plugins/artifacts/ui/marks";
import type { Artifact } from "../../../plugins/artifacts/ui/rules";
import { callTool, closePlugins, loadScreen, openPlugin, say, scriptedModel, type OpenedPlugin } from "./example-plugin-host";

vi.setConfig({ testTimeout: 20_000 });
const SLUG = "artifacts";
const MAKER = "artifacts.maker";
const DOC = "# Launch plan\n\nWe launch on 14 April. It costs **900** euro a month.\n\n- Tell the press\n- Tell the press\n";

beforeAll(() => provideHostLibraries({}));
afterEach(async () => {
  cleanup();
  localStorage.clear();
  await closePlugins();
});

const comment = (id: string, quote: string, text = "Change it"): Comment => ({ id, on: "k1", quote, text, state: "sent" });
const talkOf = (...comments: Comment[]): Talk => ({ comments, rounds: [] });

describe("the version that answers comments", () => {
  const sent = [comment("a", "14 April"), comment("b", "900")];
  it("marks every change, and undoing them all gives the old text back", () => {
    const { text, marks } = traced(DOC, [{ find: "It costs **900** euro a month.", replace: "It costs **700** euro. Tax comes on top.", comments: [2] }, { find: "14 April", replace: "21 April", comments: [1, 2] }, { find: "# Launch", replace: "# Our launch", comments: [] }], sent);
    expect(text).toContain("We launch on 21 April. It costs **700** euro. Tax comes on top.");
    expect(marks.map((mark) => mark.comments)).toEqual([[], ["a", "b"], ["b"]]);
    for (const mark of marks) expect(text.slice(mark.at, mark.at + mark.after.length)).toBe(mark.after);
    expect(undone(text, marks, marks.map((_, at) => at)).text).toBe(DOC);
    // One undone moves the others, which can be undone after it all the same.
    const one = undone(text, marks, [0]);
    expect(one.marks).toHaveLength(2);
    expect(undone(one.text, one.marks, [0, 1]).text).toBe(DOC);
  });
  it("holds that for any changes, in any order of undoing", () => {
    let seed = 7;
    const roll = (most: number) => (seed = (seed * 48_271) % 2_147_483_647) % most;
    for (let round = 0; round < 300; round += 1) {
      const parts = Array.from({ length: 12 }, (_, at) => `Part ${at} says ${roll(99)}. And more${roll(2) === 0 ? "\n\n" : ", "}`);
      const old = parts.join("");
      const changes = parts.flatMap((part, at) => (roll(3) === 0 ? [{ find: part, replace: ["", `New ${at}.`, `${part}Added. `, part.replace("says", "tells")][roll(4)]!, comments: [1] }] : [])).sort(() => roll(3) - 1);
      let now = traced(old, changes, sent);
      while (now.marks.length > 0) now = undone(now.text, now.marks, [roll(now.marks.length)]) as typeof now;
      expect(now.text).toBe(old);
    }
  });
  it("refuses what it couldn't mark truly", () => {
    const change = (find: string, comments = [1]) => ({ find, replace: "x", comments });
    for (const [changes, why] of [[[change("nowhere")], "isn't in it"], [[change("Tell the press")], "more than once"], [[change("14 April"), change("on x")], "already changed"], [[change("14", [3])], "names comment 3"]] as const) expect(() => traced(DOC, changes, sent)).toThrow(why);
    const { marks } = traced(DOC, [change("14 April")], sent);
    const answer = (one: number, outcome: "changed" | "unchanged" | "needs_info") => ({ comment: one, outcome, note: "" });
    expect(wrongAnswers(sent, [answer(1, "changed")], marks)).toContain("Comment 2 has no answer");
    expect(wrongAnswers(sent, [answer(1, "changed"), answer(2, "changed")], marks)).toContain("no change names it");
    expect(wrongAnswers(sent, [answer(1, "needs_info"), answer(2, "unchanged")], marks)).toContain("a change names it");
    expect(wrongAnswers(sent, [answer(1, "changed"), answer(2, "unchanged")], marks)).toBeUndefined();
  });
  it("cuts text into sentences that join to the same text", () => {
    expect(sentences("One. Two, e.g. this.\nThree")).toEqual(["One. ", "Two, e.g. this.\n", "Three"]);
    expect(sentences(DOC).join("")).toBe(DOC);
  });
  it("sends one without an answer again, and keeps nothing for a version that is gone", () => {
    const talk = send(talkOf({ ...comment("a", "x"), state: "draft" }, { ...comment("b", "y") }), ["a"]);
    expect(sentOf(talk).map((one) => one.id)).toEqual(["a"]);
    const done = answered(talk, "k2", [{ comment: 1, outcome: "unchanged", note: "It is right." }], [{ at: 0, before: "x", after: "y", comments: [] }]);
    expect(done.comments.map((one) => one.state)).toEqual(["answered", "draft"]);
    expect(keptOf(done, ["k9"])).toEqual({ comments: [done.comments[1]], rounds: [] });
    expect(() => send(NO_TALK, [])).toThrow();
    expect(() => write(NO_TALK, { id: "a", on: "k", quote: "", text: " " })).toThrow();
  });
  it("keeps the document's words out of what counts as the user's", () => {
    const [head, ...own] = requestFor("a-1", 3, [comment("a", "14 April\nand more", "Later"), comment("b", "", "Shorter")]).split("\n\n");
    expect(head).toContain("“14 April and more”");
    expect(head).not.toContain("\n");
    expect(own).toEqual(["1. Later", "2. Shorter"]);
  });
  it("finds in the drawing what a change put there, and tells a change on the comment's words from one elsewhere", () => {
    const { text, marks } = traced(DOC, [{ find: "900** euro", replace: "700** euro", comments: [2] }, { find: "- Tell the press\n- Tell the press", replace: "- Tell the press\n- Tell everyone", comments: [] }], sent);
    const root = document.createElement("div");
    root.innerHTML = "<h1>Launch plan</h1><p>We launch on 14 April. It costs <strong>700</strong> euro a month.</p><ul><li>Tell the press</li><li>Tell everyone</li></ul>";
    const find = drawnIn(root);
    expect(marks.map((mark, at) => find(newWords(String(at), mark, text)!)?.toString())).toEqual(["700", "everyone"]);
    expect(find({ words: "Tell the press", nth: 2 })?.startContainer.textContent).toBe("Tell the press");
    root.innerHTML = "<table><tr><td>Announce</td><td>14 April</td></tr><tr><td>Announce</td><td>21 April</td></tr></table>";
    const table = "| Step | When |\n| --- | --- |\n| Announce | 14 April |\n";
    const later = traced(`${table}| Announce | 15 April |\n`, [{ find: "| Announce | 15 April |", replace: "| Announce | 21 April |", comments: [1] }], sent);
    expect(drawnIn(root)(newWords("a", later.marks[0]!, later.text)!)?.toString()).toBe("21");
    expect([isOn(marks[0]!, "900 euro"), isOn(marks[0]!, "14 April")]).toEqual([true, false]);
  });
});

const using = (app: OpenedPlugin) => {
  const view = async <T,>(name: string, id: string) => (await app.client().view(viewRef(SLUG, name), { id } as never)).value as T;
  const act = async (action: string, input: Record<string, unknown>) => {
    const sent = await app.client().flow(SLUG).send(action, input, { sessionId: `test-${Math.random()}` });
    return (await sent.result({ pollMs: 50 })).output as { ok: boolean; said?: string; id?: string; version?: number; message?: string };
  };
  const one = async (id: string) => (await view<{ artifact: Artifact }>("one", id)).artifact;
  return {
    act,
    one,
    talk: (id: string) => view<Talk>("comments", id),
    text: async (id: string) => (await app.client().view(viewRef(SLUG, "content"), { key: (await one(id)).versions.at(-1)!.key } as never)).value as { text: string },
    add: (content: string) => act("save", { title: "Launch plan", kind: "document", content, note: "", by: "" }),
  };
};
const turn = async (app: OpenedPlugin, message: string) => {
  const workforce = createWorkforceClient(app.client());
  const session = await workforce.ensureWorkerSession({ worker: MAKER });
  const { requestId } = await workforce.send(session.id, message);
  expect((await app.client().flow(session.flowId ?? session.flowKind).request(requestId).result()).status).toBe("completed");
};

describe("Maker's answers", () => {
  it("keeps each with the version it made, over a restart, and undoes one change", async () => {
    const steps: ReturnType<typeof say>[] = [];
    const { resolver, calls } = scriptedModel(steps);
    const app = await openPlugin(SLUG, { model: resolver });
    const { act, add, one, talk, text } = using(app);
    const { id } = await add(DOC);
    const { key } = (await one(id!)).versions[0]!;
    await act("comment", { artifact: id, comment: { id: "a", on: key, quote: "14 April", text: "A week later" } });
    await act("comment", { artifact: id, comment: { id: "b", on: key, quote: "900", text: "Is this right?" } });
    const { message } = await act("sendComments", { artifact: id, ids: ["a", "b"] });
    const answers = [{ comment: 1, outcome: "changed", note: "Moved it." }, { comment: 2, outcome: "needs_info", note: "What does it cost?" }];
    const changes = [{ find: "14 April", replace: "21 April", comments: [1] }, { find: "Launch plan", replace: "The launch", comments: [] }];
    steps.push(callTool("answerComments", { artifact: id!, newest: 1, changes, answers: answers.slice(0, 1), note: "Later" }), callTool("answerComments", { artifact: id!, newest: 1, changes, answers, note: "Later" }), say("Done."));
    await turn(app, message!);
    expect(calls[1]!.prompt).toContain("Not saved. Comment 2 has no answer.");
    expect((await text(id!)).text).toBe(DOC.replace("14", "21").replace("Launch plan", "The launch"));

    const after = using(await app.restart());
    const { versions } = await after.one(id!);
    expect(versions[1]).toMatchObject({ n: 2, by: MAKER, note: "Later" });
    const kept = await after.talk(id!);
    expect(kept.comments).toMatchObject([{ on: versions[1]!.key, state: "answered", outcome: "changed", note: "Moved it." }, { state: "answered", outcome: "needs_info" }]);
    expect(await after.act("undoChanges", { artifact: id, newest: 1, marks: [0] })).toMatchObject({ ok: false });
    expect(await after.act("undoChanges", { artifact: id, newest: 2, marks: [0] })).toMatchObject({ ok: true, version: 3 });
    expect((await after.text(id!)).text).toBe(DOC.replace("14", "21"));
    const last = await after.talk(id!);
    expect(last.rounds).toMatchObject([{ marks: [{ comments: ["a"] }] }]);
    expect(last.comments[0]!.on).toBe((await after.one(id!)).versions[2]!.key);

    await after.act("remove", { id });
    expect(await after.talk(id!)).toEqual(NO_TALK);
  });

  it("keeps answers that change nothing without a new version", async () => {
    const steps: ReturnType<typeof say>[] = [];
    const { resolver } = scriptedModel(steps);
    const app = await openPlugin(SLUG, { model: resolver });
    const { act, add, one, talk } = using(app);
    const { id } = await add(DOC);
    const { key } = (await one(id!)).versions[0]!;
    await act("comment", { artifact: id, comment: { id: "a", on: key, quote: "900", text: "Why so much?" } });
    const { message } = await act("sendComments", { artifact: id, ids: ["a"] });
    steps.push(callTool("answerComments", { artifact: id!, newest: 1, changes: [], answers: [{ comment: 1, outcome: "unchanged", note: "It includes tax." }], note: "" }), say("Answered."));
    await turn(app, message!);
    expect((await one(id!)).versions).toHaveLength(1);
    expect((await talk(id!)).comments).toMatchObject([{ on: key, state: "answered", note: "It includes tax." }]);
  });
});

describe("the screen", () => {
  it("comments on selected words, sends all with what is in the box, and shows each answer beside its change", async () => {
    const steps: ReturnType<typeof say>[] = [say("")];
    const { resolver, calls } = scriptedModel(steps);
    const [app, Page] = await Promise.all([openPlugin(SLUG, { model: resolver }), loadScreen<{ item?: string }>(SLUG, "main-page.tsx")]);
    const { add, one, text } = using(app);
    const { id } = await add(DOC);
    const press = async (name: string | RegExp) => fireEvent.click(await screen.findByRole("button", { name }));
    render(<FlowProvider userId="alice" baseUrl="" fetcher={app.fetcher}><Page item={id} /></FlowProvider>);
    const words = (await screen.findByText(/We launch on 14 April/)).firstChild!;
    Range.prototype.getBoundingClientRect ??= () => new DOMRect();
    const range = document.createRange();
    range.setStart(words, 13);
    range.setEnd(words, 21);
    document.getSelection()!.removeAllRanges();
    document.getSelection()!.addRange(range);
    // The words can stand there a moment before the page listens for a selection.
    await waitFor(() => {
      fireEvent(document, new Event("selectionchange"));
      expect(screen.getByRole("button", { name: "Comment" })).toBeTruthy();
    });
    await press("Comment");
    fireEvent.change(screen.getByRole("textbox", { name: "Your comment" }), { target: { value: "A week later" } });
    await press("Save comment");
    expect(await screen.findByRole("listitem", { name: "Comment: A week later" })).toBeTruthy();

    steps.splice(0, 1, callTool("answerComments", { artifact: id!, newest: 1, changes: [{ find: "14 April", replace: "21 April", comments: [1] }, { find: "Launch plan", replace: "The launch", comments: [] }], answers: [{ comment: 1, outcome: "changed", note: "Moved it." }, { comment: 2, outcome: "needs_info", note: "Who reads it?" }], note: "Later" }), say("Done."));
    fireEvent.change(screen.getByRole("textbox", { name: "Anything else about the document" }), { target: { value: "Plainer" } });
    await press("Send your comment to Maker");
    const card = await screen.findByRole("listitem", { name: "Answered: A week later" }, { timeout: 10_000 });
    expect(calls[0]!.prompt).toMatch(/1: In the part “14 April”\. 2: On the whole document\./);
    expect([card.querySelector("del")!.textContent, card.querySelector("ins")!.textContent]).toEqual(["14", "21"]);
    expect(within(await screen.findByRole("listitem", { name: "Answered: Plainer" })).getByText("Who reads it?")).toBeTruthy();
    const unasked = screen.getByRole("listitem", { name: "A change you didn’t ask for" });
    // The conversation shows the user's own words, each under the part it is about.
    expect(screen.getByText(/^1\. In the part “14 April”/).textContent).toBe("1. In the part “14 April”:\nA week later\n\n2. On the whole document:\nPlainer");
    const undo = within(unasked).getByRole<HTMLButtonElement>("button", { name: "Undo" });
    await waitFor(() => expect(undo.disabled).toBe(false), { timeout: 5_000 });
    fireEvent.click(undo);
    await waitFor(async () => expect((await one(id!)).versions).toHaveLength(3), { timeout: 5_000 });
    expect((await text(id!)).text).toBe(DOC.replace("14", "21"));
    await waitFor(() => expect(screen.queryByRole("listitem", { name: "A change you didn’t ask for" })).toBeNull(), { timeout: 5_000 });
    expect(await screen.findByRole("listitem", { name: "Answered: A week later" })).toBeTruthy();
  });
});
