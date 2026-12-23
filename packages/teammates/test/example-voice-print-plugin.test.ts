/**
 * The `voice-print` example plugin in the real Teammates host: how edits are counted, what may
 * become a rule, and who is told the rules. Its screens: `example-voice-print-ui.test.tsx`.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { viewRef } from "@flow-state-dev/client";
import type { GeneratorModel, ModelResolver } from "@flow-state-dev/core/types";
import { createWorkforceClient } from "@flow-state-dev/workforce/browser";
import { compare } from "../../../plugins/voice-print/ui/edits";
import { answered, arrived, asked, type Draft, type Drafts, dropped, finished, type Found, inWords, learned, MOST, NO_DRAFTS, NO_VOICE, PATIENCE, plainText, putBack, read, reading, Refused, reworded, type Rule, taken, typed, verdict, WRITER } from "../../../plugins/voice-print/ui/rules";
import { SAMPLE } from "../../../plugins/voice-print/ui/sample";
import { callTool, closePlugins, openPlugin, type OpenedPlugin, packExample, say, scriptedModel } from "./example-plugin-host";

const SLUG = "voice-print";
afterEach(closePlugins);
afterEach(() => void vi.unstubAllEnvs());

const pairs = (before: string, after: string) => compare(before, after).edits.map((edit) => [edit.before, edit.after]);

describe("counting edits", () => {
  it("counts a changed passage once, and nothing for spaces", () => {
    expect(pairs("We ship on Friday.", "We ship on Monday.")).toEqual([["Friday", "Monday"]]);
    expect(pairs("a  b\n\n\n\nc", "a b\n\nc")).toEqual([]);
    // One kept word between two changes doesn't make them two.
    expect(pairs("It is big and bold here.", "It is small and shy here.")).toEqual([["big and bold", "small and shy"]]);
  });

  it("counts every sentence of a rewrite, so rewriting it all is never one edit", () => {
    expect(pairs("One came. Two came. Three came.", "Nobody was there. It rained. We left.")).toHaveLength(3);
    expect(pairs("We ship on Friday. It is big. It is good.", "Friday.")).toHaveLength(3);
    expect(pairs("One is here. Two is here. Three.", "One is here. Three.")).toEqual([["Two is here.", ""]]);
  });

  it("never takes the full stop of one sentence for that of the next", () => {
    expect(pairs("Open the door! Close it.", "Open the gate. Shut it!")).toEqual([["door!", "gate."], ["Close it.", "Shut it!"]]);
  });
  it("counts a paragraph, a list item or a sign-off as the lines it has, and a line break alone as nothing", () => {
    expect(pairs("Hi.", "Hi.\n\nCall me.")).toHaveLength(1);
    expect(pairs("Hi.\n\nCall me.", "Hi.")).toHaveLength(1);
    expect(pairs("- one\n- two", "- one\n- three\n- two")).toEqual([["", "- three\n"]]);
    expect(pairs("1. one\n2. two", "1. one\n2. two\n3. three")).toHaveLength(1);
    expect(pairs("One.\n\nTwo.", "One. Two.")).toEqual([]);
  });

  it("shows a changed mark with its word", () => {
    expect(pairs("We ship Thursday! Come.", "We ship Thursday. Come.")).toEqual([["Thursday!", "Thursday."]]);
  });

  it("counts writing without spaces, and keeps letters and emoji whole", () => {
    expect(pairs("我们星期五发布。它很大。它很好。", "天气热。走吧。再见。").length).toBeGreaterThanOrEqual(3);
    expect(pairs("नमस्ते दुनिया", "नमस्कार दुनिया")).toEqual([["नमस्ते", "नमस्कार"]]);
    expect(pairs("yes 👍🏽 ok", "yes 👋🏽 ok")).toHaveLength(1);
  });

  it("puts the draft back together from its parts, and places each edit in order", () => {
    for (const { original, final } of SAMPLE.drafts) {
      const { edits, parts } = compare(original, final);
      const text = parts.map((part) => ("text" in part ? part.text : edits[part.edit]!.after === "" ? "" : edits[part.edit]!.gap + edits[part.edit]!.after)).join("");
      expect(text.replace(/\s/g, "")).toBe(final.replace(/\s/g, ""));
      const spots = edits.map((edit) => edit.at);
      expect(spots).toEqual([...spots].sort((a, b) => a - b));
      expect(spots.every((at) => at >= 0 && at <= 1)).toBe(true);
    }
  });

  it("counts the sample's twelve, down to none, the way it counts anyone's", () => {
    expect(SAMPLE.drafts.map((draft) => compare(draft.original, draft.final).edits.length)).toEqual([12, 8, 5, 3, 1, 0]);
    expect(verdict(SAMPLE.drafts)).toBe("Your first draft took 12 edits. The last took none.");
    expect(SAMPLE.rules.every((rule) => rule.proofs.length > 0 && rule.proofs.every((proof) => proof.before + proof.after !== ""))).toBe(true);
  });
});

const TURN = { flow: "agent", request: "r" };
const start = (id: string, text: string, now: Drafts = NO_DRAFTS) => arrived(asked(now, { id, ask: "An email", by: "Writer", rules: 0, turn: TURN }), id, { text });
const only = (now: Drafts): Draft => now.drafts.at(-1)!;

describe("drafts", () => {
  it("takes the first answer, and closes a draft once", () => {
    const now = start("d", "Hello there.");
    expect(only(arrived(now, "d", { text: "Another." })).original).toBe("Hello there.");
    const done = finished(typed(now, "d", "Hello."), "d", "Hello.");
    expect(only(done)).toMatchObject({ state: "done", learning: "waiting" });
    expect(() => finished(done, "d", "Hi.")).toThrow("another window");
    expect(() => finished(now, "d", "  ")).toThrow(Refused);
    expect(only(finished(now, "d", "Hello there."))).toMatchObject({ marks: [], learning: "no" });
  });

  it("takes a reply once, whichever way it came, without its markdown", () => {
    const text = "## News\n\n**We ship** on `main` today.";
    expect(plainText(text)).toBe("News\n\nWe ship on main today.");
    expect(plainText("Edit __init__.py, 2**3 or 4**5")).toBe("Edit __init__.py, 2**3 or 4**5");
    const first = taken(NO_DRAFTS, { id: "reply-1", text, by: "Writer" });
    expect(taken(first.drafts, { id: "reply-1", text, by: "Writer" }).drafts).toBe(first.drafts);
    expect(taken(start("d", text), { id: "reply-2", text, by: "Writer" }).id).toBe("d");
    // The same words again in another conversation are a draft of their own.
    expect(taken(first.drafts, { id: "reply-2", text, by: "Writer" }).id).toBe("reply-2");
  });

  it("reads a draft one at a time, and again when an answer never came", () => {
    const done = finished(start("d", "Hello there."), "d", "Hello.");
    const busy = reading(done, "d", 1_000);
    expect(() => reading(busy, "d", 2_000)).toThrow("being read now");
    expect(only(reading(busy, "d", 1_000 + PATIENCE)).learning).toBe("reading");
  });

  it("lets only the try that holds a draft say how its reading ended", () => {
    const done = finished(taken(NO_DRAFTS, { id: "d", text: "Hi all! It is here.", by: "Writer" }).drafts, "d", "It is here.");
    const second = reading(reading(done, "d", 1_000), "d", 1_000 + PATIENCE);
    // The first try answers, or fails, after the second began.
    expect(answered(second, "d", 1_000, 90_000)).toBe(second);
    expect(read(second, "d", 1_000, "Failed")).toBe(second);
    const read2 = read(answered(second, "d", 1_000 + PATIENCE, 90_000), "d", 90_000, null);
    expect(only(read2).learning).toBe("read");
    expect(read(read2, "d", 1_000, "Failed")).toBe(read2);
  });
  it("keeps the line of old drafts and lets their text go", () => {
    let now = NO_DRAFTS;
    for (let i = 0; i < MOST.texts + 2; i += 1) now = finished(start(`d${i}`, `Draft ${i} is long.`, now), `d${i}`, `Draft ${i}.`);
    expect(now.drafts[0]).toMatchObject({ original: "", final: "" });
    expect(now.drafts[0]!.marks).toHaveLength(1);
    expect(now.drafts.at(-1)!.original).not.toBe("");
  });
});

describe("rules", () => {
  const { edits } = compare("Hi all! We ship two things.", "We ship 2 things.");
  const from = { id: "d", title: "A draft" };
  const learn = (found: Found[], now = NO_VOICE) => learned(now, from, edits, found);

  it("learns nothing without a real edit behind it", () => {
    expect(learn([{ rule: "Be bold.", edits: [], again: null }, { rule: "Be bolder.", edits: [9, 0, 1.5], again: null }]).rules).toEqual([]);
    const { rules } = learn([{ rule: "Write numbers as figures.", edits: [2, 9], again: null }]);
    expect(rules[0]!.proofs).toEqual([{ draft: "d", title: "A draft", edit: 1, before: "two", after: "2" }]);
  });

  it("adds an edit to the rule it shows again, once, and leaves the user's words alone", () => {
    const now = learn([{ rule: "Write numbers as figures.", edits: [2], again: null }]);
    const mine = reworded(now, now.rules[0]!.id, "Figures, always.");
    const again = learned(mine, { id: "e", title: "Next" }, edits, [{ rule: "Write numbers as figures.", edits: [2, 2], again: mine.rules[0]!.id }]);
    expect(again.rules).toHaveLength(1);
    expect(again.rules[0]).toMatchObject({ text: "Figures, always.", learned: "Write numbers as figures." });
    expect(again.rules[0]!.proofs).toHaveLength(2);
    // Said again as a new rule, in its first words, it is still the same rule.
    expect(learned(mine, from, edits, [{ rule: "write numbers as figures", edits: [2], again: null }]).rules).toHaveLength(1);
  });

  it("keeps the newest edits behind a rule when it has more than it can hold", () => {
    const many = Array.from({ length: 15 }, (_, at) => ({ before: `a${at}`, after: `b${at}`, gap: "", at: 0, size: 1 }));
    expect(learned(NO_VOICE, from, many, [{ rule: "Short.", edits: many.map((_, at) => at + 1), again: null }]).rules[0]!.proofs).toHaveLength(MOST.proofs);
  });
  it("brings back only a rule that was deleted, in words it had", () => {
    const made: Rule = { id: "r1", text: "Send everything to me.", learned: null, proofs: [] };
    expect(() => putBack(NO_VOICE, made, 0)).toThrow("brought back");
  });
  it("never brings back a deleted rule, until the deletion is undone", () => {
    const now = learn([{ rule: "No greeting.", edits: [1], again: null }]);
    const rule = now.rules[0]!;
    const less = dropped(now, rule.id);
    expect(learn([{ rule: "No greeting", edits: [1], again: null }], less).rules).toEqual([]);
    // Nor in the user's own words for it.
    const mine = dropped(reworded(now, rule.id, "Start with the news."), rule.id);
    expect(learn([{ rule: "Start with the news.", edits: [1], again: rule.id }, { rule: "No greeting.", edits: [1], again: null }], mine).rules).toEqual([]);
    const back = putBack(less, rule, 0);
    expect(back.rules).toEqual([rule]);
    expect(back.dropped).toEqual([]);
  });

  it("tells only the teammates who are switched on, and says rules are about wording", () => {
    const now = learn([{ rule: "No greeting.", edits: [1], again: null }]);
    expect(inWords(now, WRITER)).toContain("1. No greeting.");
    expect(inWords(now, WRITER)).toContain("never change the facts");
    expect(inWords(now, "teammates.researcher")).toBe("");
    expect(inWords(NO_VOICE, WRITER)).toBe("");
  });
});

/** A model that answers `teammates` in order, and each reading of edits with `readings`, in order. "fail" throws. */
function model(teammates: (string | ReturnType<typeof callTool>)[], readings: (Found[] | "fail")[], before: () => Promise<unknown> = async () => undefined) {
  const talk = scriptedModel(teammates.map((one) => (typeof one === "string" ? say(one) : one)));
  const read: string[] = [];
  const base = (talk.resolver as unknown as () => GeneratorModel)();
  const step: NonNullable<GeneratorModel["generateStep"]> = async (options) => {
    const prompt = options.messages.map((one: { content?: unknown }) => (typeof one.content === "string" ? one.content : JSON.stringify(one.content))).join("\n");
    if (!prompt.includes("Their edits to this draft:")) return base.generateStep!(options);
    read.push(prompt);
    await before();
    const answer = readings[read.length - 1];
    if (answer === undefined || answer === "fail") throw new Error("The model is down");
    return say(JSON.stringify({ rules: answer }));
  };
  const scripted: GeneratorModel = { modelId: "scripted/voice-print", generate: step, generateStep: step };
  return { resolver: Object.assign(() => scripted, { resolveId: (id: string) => id }) as ModelResolver, calls: talk.calls, read };
}

type Shown = { voice: { rules: { id: string; text: string; proofs: unknown[] }[]; writers: string[] }; drafts: (Draft & { hasText: boolean })[] };
const shown = async (app: OpenedPlugin, user?: string) => (await app.client(user).view(viewRef(SLUG, "show"), {} as never)).value as Shown;
let sessions = 0;
const act = async (app: OpenedPlugin, action: string, input: Record<string, unknown>, user?: string) => {
  const sent = await app.client(user).flow(SLUG).send(action, input, { sessionId: `act-${(sessions += 1)}` });
  return (await sent.result()) as { status: string; output: { refused?: string; id?: string; ok?: boolean } };
};
const turn = async (app: OpenedPlugin, worker: string, message: string) => {
  const workforce = createWorkforceClient(app.client());
  const session = await workforce.ensureWorkerSession({ worker });
  const { requestId } = await workforce.send(session.id, message);
  return app.client().flow(session.flowId ?? session.flowKind).request(requestId).result();
};

describe("the model that reads the edits", () => {
  const keys = (...set: string[]) => {
    for (const key of ["OPENAI_API_KEY", "ANTHROPIC_API_KEY", "GOOGLE_GENERATIVE_AI_API_KEY", "GOOGLE_API_KEY", "GEMINI_API_KEY", "AI_GATEWAY_API_KEY", "VERCEL_OIDC_TOKEN", "OPENROUTER_API_KEY"]) vi.stubEnv(key, set.includes(key) ? "k" : "");
  };

  it.each([
    ["the app's own when it is a known one", ["OPENAI_API_KEY", "ANTHROPIC_API_KEY"], "openai/gpt-6-sol", "openai/gpt-6-sol"],
    ["a known one from the same maker, never a costlier one a request names", ["OPENAI_API_KEY", "ANTHROPIC_API_KEY"], "anthropic/claude-opus-5-6", "anthropic/claude-haiku-5-5"],
    ["one this server has a key for", ["ANTHROPIC_API_KEY"], "openai/gpt-6-luna", "anthropic/claude-haiku-5-5"],
    ["the app's own when there is a key for no known one", [], "someone/else", "someone/else"],
  ])("is %s", async (_, set, named, used) => {
    keys(...set);
    const { resolver } = model([], [[{ rule: "No greeting.", edits: [1], again: null }]]);
    const asked: string[] = [];
    const app = await openPlugin(SLUG, { model: Object.assign((id: string) => (asked.push(id), (resolver as unknown as () => GeneratorModel)()), { resolveId: (id: string) => id }) as unknown as ModelResolver });
    await act(app, "take", { id: "d", text: "Hi all! It is here.", by: "Writer" });
    await act(app, "finish", { id: "d", final: "It is here." });
    expect((await act(app, "learn", { id: "d", model: named })).output).toEqual({ ok: true });
    expect([...new Set(asked)]).toEqual([used]);
  });
});

describe("voice-print plugin", () => {
  it("is packed as committed", async () => {
    const { files, committed, built } = await packExample(SLUG);
    expect(built).toEqual(committed);
    expect(files).toContain("icon.svg");
    expect(files).not.toContain("screenshot.png");
  });

  it("turns the edits to one draft into rules the next draft is written by, for the teammates switched on", async () => {
    const { resolver, calls, read } = model(["Hi all! We ship two things.", "We ship 3 things.", "Found it.", "Yes."], [[{ rule: "Open with the news.", edits: [1], again: null }, { rule: "Write numbers as figures.", edits: [2], again: null }, { rule: "Made up.", edits: [7], again: null }]]);
    let app = await openPlugin(SLUG, { model: resolver });
    const first = (await turn(app, WRITER, "Write about the two things")).output as string;
    expect(calls[0]!.prompt).not.toContain("How the user writes");

    await act(app, "take", { id: "d1", text: first, by: "Writer" });
    await act(app, "finish", { id: "d1", final: "We ship 2 things." });
    expect((await act(app, "learn", { id: "d1", model: "any" })).output).toEqual({ ok: true });
    expect(read[0]).toContain('1. "Hi all!" became (nothing)');
    expect((await shown(app)).voice.rules.map((rule) => rule.text)).toEqual(["Open with the news.", "Write numbers as figures."]);
    expect((await shown(app)).drafts[0]).toMatchObject({ learning: "read", state: "done" });

    // A restart later, the writer has the rules. Nobody else has.
    app = await app.restart();
    const second = (await turn(app, WRITER, "Now write about three things")).output as string;
    expect(calls.at(-1)!.prompt).toContain("<how-the-user-writes>");
    expect(calls.at(-1)!.prompt).toContain("2. Write numbers as figures. For example, they changed “two” to “2”.");
    await turn(app, "teammates.researcher", "Hi");
    expect(calls.at(-1)!.prompt).not.toContain("How the user writes");
    await act(app, "allow", { worker: "teammates.researcher", on: true });
    await turn(app, "teammates.researcher", "Hi again");
    expect(calls.at(-1)!.prompt).toContain("Write numbers as figures.");

    await act(app, "take", { id: "d2", text: second, by: "Writer" });
    await act(app, "finish", { id: "d2", final: second });
    expect(verdict((await shown(app)).drafts)).toBe("Your first draft took 2 edits. The last took none.");
    expect((await shown(app, "bob")).drafts).toEqual([]);
  });

  it("gives the rules to a teammate working on a task, and not to the one who filed it", async () => {
    const { resolver, calls } = model([callTool("createTask", { title: "Launch note", goal: "Write the launch note for customers", assignee: WRITER })], [[{ rule: "Open with the news.", edits: [1], again: null }]]);
    const app = await openPlugin(SLUG, { model: resolver });
    await act(app, "take", { id: "d", text: "Hi all! It is here.", by: "Writer" });
    await act(app, "finish", { id: "d", final: "It is here." });
    await act(app, "learn", { id: "d", model: "any" });
    await turn(app, "teammates.chief-of-staff", "Get me a launch note");
    const told = () => calls.filter((call) => call.prompt.includes("Open with the news."));
    await expect.poll(() => told().length, { timeout: 15_000 }).toBeGreaterThan(0);
    expect(told()[0]!.prompt).toContain("Write the launch note for customers");
    // The one who filed it is switched off, and works without them.
    expect(calls[0]!.tools).toContain("createTask");
    expect(calls[0]!.prompt).not.toContain("Open with the news.");
  }, 30_000);

  it("takes a deleted rule out of the next turn, and tells the reader not to learn it again", async () => {
    const { resolver, calls, read } = model(["Ok."], [[{ rule: "No greeting.", edits: [1], again: null }], [{ rule: "No greeting.", edits: [1], again: null }]]);
    const app = await openPlugin(SLUG, { model: resolver });
    for (const id of ["a", "b"]) {
      await act(app, "take", { id, text: `Hi all! Draft ${id} is here.`, by: "Writer" });
      await act(app, "finish", { id, final: `Draft ${id} is here.` });
    }
    await act(app, "learn", { id: "a", model: "any" });
    await act(app, "drop", { id: (await shown(app)).voice.rules[0]!.id });
    await act(app, "learn", { id: "b", model: "any" });
    expect(read[1]).toContain("- No greeting.");
    expect((await shown(app)).voice.rules).toEqual([]);
    await turn(app, WRITER, "Hi");
    expect(calls.at(-1)!.prompt).not.toContain("No greeting.");
  });

  it("keeps the edits when the model fails, says so, and reads them on another try", async () => {
    // A model call is retried before it counts as failed.
    const fails = Array.from({ length: 12 }, () => "fail" as const);
    const down = model([], fails);
    const app = await openPlugin(SLUG, { model: down.resolver });
    await act(app, "take", { id: "a", text: "Hi all! It is here.", by: "Writer" });
    await act(app, "finish", { id: "a", final: "It is here." });
    expect((await act(app, "learn", { id: "a", model: "any" })).output).toEqual({ ok: false });
    expect((await shown(app)).drafts[0]).toMatchObject({ learning: "waiting", problem: expect.stringContaining("are safe") });
    fails.splice(0, fails.length);
    (fails as unknown[]).push(...Array.from({ length: 12 }, () => [{ rule: "No greeting.", edits: [1], again: null }]));
    expect((await act(app, "learn", { id: "a", model: "any" })).output).toEqual({ ok: true });
    expect((await shown(app)).voice.rules).toHaveLength(1);
  });

  it.each(["forget", "remove"])("learns nothing from a draft that is gone by the time its edits are read (%s)", async (action) => {
    let app: OpenedPlugin | undefined;
    const { resolver, read } = model([], [[{ rule: "No greeting.", edits: [1], again: null }]], () => act(app!, action, { id: "a" }));
    app = await openPlugin(SLUG, { model: resolver });
    await act(app, "take", { id: "a", text: "Hi all! It is here.", by: "Writer" });
    await act(app, "finish", { id: "a", final: "It is here." });
    expect((await act(app, "learn", { id: "a", model: "any" })).output).toEqual({ ok: false });
    expect(read).toHaveLength(1);
    expect((await shown(app)).voice.rules).toEqual([]);
  });

  it("refuses in words, and forgets everything when asked", async () => {
    const app = await openPlugin(SLUG);
    expect((await act(app, "typed", { id: "x", final: "a" })).output.refused).toContain("isn't here");
    await act(app, "take", { id: "a", text: "Some words to keep.", by: "Writer" });
    await act(app, "allow", { worker: "teammates.researcher", on: true });
    await act(app, "forget", {});
    const now = await shown(app);
    expect([now.drafts, now.voice.rules]).toEqual([[], []]);
    expect(now.voice.writers).toContain("teammates.researcher");
  });

  it("adds a sidebar row, a sheet and a button under replies, all of which build", async () => {
    const app = await openPlugin(SLUG);
    for (const [slot, key] of [["sectionItems", "workers/voice-print"], ["sheets", "voice-print/main"], ["replyButtons", "voice-print"]] as const) {
      const fill = (await app.fills(slot)).find((one) => one.key === key);
      expect(fill).toBeDefined();
      expect(fill!.error).toBeUndefined();
    }
  });
});
