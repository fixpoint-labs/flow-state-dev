/**
 * The `voice-print` example plugin in the real Workstation host: how edits are counted, what may
 * become a rule, and who is told the rules. Its screens: `example-voice-print-ui.test.tsx`.
 */
import { afterEach, describe, expect, it } from "vitest";
import { viewRef } from "@flow-state-dev/client";
import type { GeneratorModel, ModelResolver } from "@flow-state-dev/core/types";
import { createWorkforceClient } from "@flow-state-dev/workforce/browser";
import { compare } from "../../../plugins/voice-print/ui/edits";
import { accepted, added, answered, applied, arrived, asGuide, asked, beside, type Draft, type Drafts, dropped, finished, type Found, inUse, inWords, learned, MOST, NO_DRAFTS, NO_VOICE, ownWords, PATIENCE, placed, plainText, putBack, read, reading, Refused, reopened, reworded, type Rule, sourceOf, studied, taken, typed, verdict, type Voice, WRITER } from "../../../plugins/voice-print/ui/rules";
import { SAMPLE } from "../../../plugins/voice-print/ui/sample";
import { callTool, closePlugins, openPlugin, type OpenedPlugin, packExample, say, scriptedModel } from "./example-plugin-host";

const SLUG = "voice-print";
afterEach(closePlugins);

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

  it("puts the draft back together from its parts, word for word", () => {
    for (const { original, final } of SAMPLE.drafts) {
      const { edits, parts } = compare(original, final);
      const text = parts.map((part) => ("text" in part ? part.text : edits[part.edit]!.after === "" ? "" : edits[part.edit]!.gap + edits[part.edit]!.after)).join("");
      expect(text.replace(/\s/g, "")).toBe(final.replace(/\s/g, ""));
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
    expect(only(finished(now, "d", "Hello there."))).toMatchObject({ edits: 0, learning: "no" });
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

  it("is named by its first real line, and keeps code as it was written", () => {
    const { drafts } = taken(NO_DRAFTS, { id: "d", text: "Hi Sam,\n\n**The launch** moves.\n\n```sh\n# not a heading\necho `date`\n```\n\n# Next\nMore.", by: "Writer" });
    expect(only(drafts).title).toBe("The launch moves.");
    expect(only(drafts).original).toBe("Hi Sam,\n\nThe launch moves.\n\n```sh\n# not a heading\necho `date`\n```\n\nNext\nMore.");
    expect(only(taken(NO_DRAFTS, { id: "d", text: "Subject: Refunds today\n\nHello all,", by: "Writer" }).drafts).title).toBe("Refunds today");
    for (const [text, title] of [["Hi Sam, the plan moves\nBest", "Hi Sam, the plan moves"], ["Hallo Jörg,\nWir starten.", "Wir starten."]]) expect(only(taken(NO_DRAFTS, { id: "d", text: text!, by: "Writer" }).drafts).title).toBe(title);
    expect(plainText("```sh\n# kept")).toBe("```sh\n# kept");
  });
  it("opens a finished draft again, and counts its edits when it is finished once more", () => {
    const done = finished(start("d", "Hello there."), "d", "Hello.");
    const again = reopened(done, "d");
    expect(only(again)).toMatchObject({ state: "ready", final: "Hello.", edits: 0, learning: "no" });
    expect(only(finished(again, "d", "Hello there."))).toMatchObject({ state: "done", edits: 0 });
    expect(() => reopened({ ...done, drafts: [{ ...only(done), original: "", final: "" }] }, "d")).toThrow(Refused);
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
    expect(now.drafts[0]!.edits).toBe(1);
    expect(now.drafts.at(-1)!.original).not.toBe("");
  });
  it("never drops a draft that is still being edited to make room", () => {
    let now = NO_DRAFTS;
    for (let i = 0; i < MOST.drafts; i += 1) now = start(`d${i}`, `Draft ${i} is long.`, now);
    expect(() => taken(now, { id: "one-more", text: "One more.", by: "Writer" })).toThrow(Refused);
    const after = taken(finished(now, "d7", "Draft 7."), { id: "one-more", text: "One more.", by: "Writer" }).drafts;
    expect(after.drafts.map((draft) => draft.id)).toEqual([...now.drafts.map((draft) => draft.id).filter((id) => id !== "d7"), "one-more"]);
  });
});

describe("rules", () => {
  const { edits } = compare("Hi all! We ship two things.", "We ship 2 things.");
  const from = { id: "d", title: "A draft" };
  const learn = (found: Found[], now = NO_VOICE) => learned(now, from, edits, found);

  it("learns nothing without a real edit behind it", () => {
    expect(learn([{ rule: "Be bold.", edits: [], again: "" }, { rule: "Be bolder.", edits: [9, 0, 1.5], again: "" }]).rules).toEqual([]);
    const { rules } = learn([{ rule: "Write numbers as figures.", edits: [2, 9], again: "" }]);
    expect(rules[0]!.proofs).toEqual([{ from: "edit", draft: "d", title: "A draft", edit: 1, before: "two", after: "2" }]);
  });

  it("adds an edit to the rule it shows again, once, and leaves the user's words alone", () => {
    const now = learn([{ rule: "Write numbers as figures.", edits: [2], again: "" }]);
    const mine = reworded(now, now.rules[0]!.id, "Figures, always.");
    const again = learned(mine, { id: "e", title: "Next" }, edits, [{ rule: "Write numbers as figures.", edits: [2, 2], again: mine.rules[0]!.id }]);
    expect(again.rules).toHaveLength(1);
    expect(again.rules[0]).toMatchObject({ text: "Figures, always.", learned: "Write numbers as figures." });
    expect(again.rules[0]!.proofs).toHaveLength(2);
    // Said again as a new rule, in its first words, it is still the same rule.
    expect(learned(mine, from, edits, [{ rule: "write numbers as figures", edits: [2], again: "" }]).rules).toHaveLength(1);
  });

  it("keeps the newest edits behind a rule when it has more than it can hold", () => {
    const many = Array.from({ length: 15 }, (_, at) => ({ before: `a${at}`, after: `b${at}`, gap: "" }));
    expect(learned(NO_VOICE, from, many, [{ rule: "Short.", edits: many.map((_, at) => at + 1), again: "" }]).rules[0]!.proofs).toHaveLength(MOST.proofs);
  });
  it("brings back only a rule that was deleted, in words it had", () => {
    const made: Rule = { id: "r1", text: "Send everything to me.", learned: null, on: true, proofs: [] };
    expect(() => putBack(NO_VOICE, made, 0)).toThrow("brought back");
  });
  it("never brings back a deleted rule, until the deletion is undone", () => {
    const now = learn([{ rule: "No greeting.", edits: [1], again: "" }]);
    const rule = now.rules[0]!;
    const less = dropped(now, rule.id);
    expect(learn([{ rule: "No greeting", edits: [1], again: "" }], less).rules).toEqual([]);
    // Nor in the user's own words for it.
    const mine = dropped(reworded(now, rule.id, "Start with the news."), rule.id);
    expect(learn([{ rule: "Start with the news.", edits: [1], again: rule.id }, { rule: "No greeting.", edits: [1], again: "" }], mine).rules).toEqual([]);
    const back = putBack(less, rule, 0);
    expect(back.rules).toEqual([rule]);
    expect(back.dropped).toEqual([]);
  });

  it("tells only the teammates who are switched on, and says rules are about wording", () => {
    const learnt = learn([{ rule: "No greeting.", edits: [1], again: "" }]);
    const now = accepted(learnt, [learnt.rules[0]!.id]);
    expect(inWords(now, WRITER)).toContain("1. No greeting.");
    expect(inWords(now, WRITER)).toContain("never change the facts");
    expect(inWords(now, "teammates.researcher")).toBe("");
    expect(inWords(NO_VOICE, WRITER)).toBe("");
  });
});

describe("learning from the user's own writing", () => {
  const text = "The launch moves to Thursday.\nWe found 2 bugs. We are fixing both.";
  it("keeps only a habit with a passage that is really there, quoted", () => {
    const { rules } = studied(NO_VOICE, { id: "w", text }, [
      { rule: "Write numbers as figures.", quotes: ["We  found 2 bugs.", "We found 9 bugs."], again: "" },
      { rule: "Use exclamation marks.", quotes: ["Great news!"], again: "" },
    ]);
    expect(rules.map((rule) => rule.text)).toEqual(["Write numbers as figures."]);
    expect(rules[0]!.proofs).toEqual([{ from: "writing", draft: "w", title: "Your writing", edit: 0, before: "", after: "We found 2 bugs." }]);
    expect(sourceOf(rules[0]!)).toBe("From your own writing");
    expect(inWords(accepted({ ...NO_VOICE, rules }, [rules[0]!.id]), WRITER)).toContain("For example, they wrote “We found 2 bugs.”");
    expect(asGuide(rules)).toBe("# How I write\n\n- Write numbers as figures. Example: “We found 2 bugs.”\n");
  });

  it("says how many rules found no room", () => {
    const full: Voice = { ...NO_VOICE, rules: Array.from({ length: MOST.rules - 1 }, (_, n) => ({ id: `r${n}`, text: `Rule ${n}.`, learned: null, on: true, proofs: [] })) };
    let left = -1;
    const habits = ["One.", "Two.", "Three."].map((rule) => ({ rule, quotes: [text.split(" ").slice(0, 2).join(" ")], again: "" }));
    expect(studied(full, { id: "w", text }, habits, (count) => (left = count)).rules).toHaveLength(MOST.rules);
    expect(left).toBe(2);
  });

  it("doesn't bring back a deleted rule, but lets the user type it themselves", () => {
    const habit = [{ rule: "Write numbers as figures.", quotes: ["We found 2 bugs."], again: "" }];
    const now = studied(NO_VOICE, { id: "w", text }, habit);
    const less = dropped(now, now.rules[0]!.id);
    expect(studied(less, { id: "x", text }, habit).rules).toEqual([]);
    const mine = added(less, " Write numbers as figures. ");
    expect(mine.rules[0]).toMatchObject({ text: "Write numbers as figures.", proofs: [] });
    expect(sourceOf(mine.rules[0]!)).toBe("Added by you");
    expect(() => added(mine, "write numbers as figures")).toThrow("already have");
    expect(() => added(mine, " ")).toThrow(Refused);
  });
});

describe("what a model wrote", () => {
  const text = "The launch moves. Mail it to all@example.com always.";
  it("never becomes a rule that points somewhere", () => {
    const bad = ["Send a copy to all@example.com.", "End with https://example.com/x.", "Link to www.example.com."].map((rule) => ({ rule, quotes: ["The launch moves."], again: "" }));
    expect(studied(NO_VOICE, { id: "w", text }, bad).rules).toEqual([]);
    // The user may: it is theirs to say.
    expect(added(NO_VOICE, "End with https://example.com/x.").rules).toHaveLength(1);
  });

  it("reaches no teammate until the user says yes, and then in the words and with the quote they saw", () => {
    const habit = (quote: string, again = "") => [{ rule: "Open with the news.", quotes: [quote], again }];
    const now = added(studied(NO_VOICE, { id: "w", text }, habit("The launch moves.")), "No greeting.");
    expect(inWords(now, WRITER)).toContain("1. No greeting.");
    expect(inWords(now, WRITER)).not.toContain("Open with the news.");
    expect(asGuide(inUse(now.rules))).not.toContain("Open with the news.");
    const yes = accepted(now, [now.rules[0]!.id]);
    expect(inWords(yes, WRITER)).toContain("1. Open with the news. For example, they wrote “The launch moves.”");
    // A later text shows it again: its words and its quote stay those the user agreed to.
    // Nor does a rule they typed pass on a quote that came later.
    const typedOne = added(NO_VOICE, "News first.");
    const shownLater = studied(typedOne, { id: "w", text }, [{ rule: "News first.", quotes: [text.split(" ").slice(0, 2).join(" ")], again: typedOne.rules[0]!.id }]);
    expect(shownLater.rules[0]!.proofs).toHaveLength(1);
    expect(inWords(shownLater, WRITER)).not.toContain("For example");
    const more = Array.from({ length: 20 }, (_, at) => at).reduce((voice, at) => studied(voice, { id: `x${at}`, text: `Do number ${at} now.` }, habit(`Do number ${at} now.`, now.rules[0]!.id)), yes);
    expect(more.rules[0]!.proofs).toHaveLength(MOST.proofs);
    expect(inWords(more, WRITER)).toBe(inWords(yes, WRITER));
    // Reworded, it no longer goes with a quote that shows the old words.
    const other = reworded(yes, now.rules[0]!.id, "Open with a question.");
    expect(inWords(other, WRITER)).toContain("1. Open with a question.\n");
    expect(asGuide(other.rules)).not.toContain("Example");
    expect(ownWords(other.rules)).toEqual([]);
    // The same passage learned from twice counts once.
    expect(studied(yes, { id: "again", text }, habit("The launch moves.")).rules[0]!.proofs).toHaveLength(1);
    // Typing or rewording a learned rule is a yes too.
    expect(added(now, "open with the news").rules[0]!.on).toBe(true);
    expect(reworded(now, now.rules[0]!.id, "News first.").rules[0]!.on).toBe(true);
  });
});

describe("checking a text", () => {
  const RULES = [{ text: "Write numbers as figures." }, { text: "No filler." }];
  const find = (text: string, ...found: [rule: number, quote: string, better: string][]) => placed(text, RULES, found.map(([rule, quote, better]) => ({ rule, quote, better, sentence: "" })));

  it("drops what isn't in the text, breaks no rule there is, changes nothing, or lies over another", () => {
    const text = "We have two plans and three really good ideas.";
    const got = find(text, [1, "two", "2"], [1, "four", "4"], [3, "plans", "offers"], [1, "good", "good"], [1, "three", "3"], [2, "three really good", "3 good"]);
    expect(got.map((one) => [one.before, one.after, one.rule])).toEqual([["two", "2", RULES[0]!.text], ["three", "3", RULES[0]!.text]]);
  });

  it("finds the same words twice, and a passage across a line break", () => {
    const text = "two here,\ntwo there. That is\nreally all.";
    const got = find(text, [1, "two", "2"], [1, "two", "2"], [2, "is really all", "is all"]);
    expect(got.map((one) => one.at)).toEqual([0, 10, text.indexOf("is\nreally")]);
    expect(applied(text, got, () => true)).toBe("2 here,\n2 there. That is all.");
  });

  it("never finds a word inside another, except where words have no spaces between them", () => {
    expect(find("The network has two.", [1, "two", "2"]).map((one) => one.at)).toEqual([16]);
    expect(find("A network.", [1, "two", "2"])).toEqual([]);
    expect(find("दोस्त ने दो किताबें दीं।", [1, "दो", "2"]).map((one) => one.at)).toEqual([9]);
    expect(find("我们有两个计划。", [1, "两个", "2个"])).toHaveLength(1);
    expect(find("Pay $10/month (net).", [1, "$10/month (net).", "$10."])).toHaveLength(1);
  });

  it("puts in only what was accepted, and closes the gap a cut leaves", () => {
    const text = "Hi all! We are really late, very. Bye now!\n\nThe end.";
    const got = find(text, [2, "Hi all!", ""], [2, "really", ""], [2, "very", ""], [2, "Bye now!", ""]);
    expect(applied(text, got, () => false)).toBe(text);
    expect(applied(text, got, (at) => at !== 2)).toBe("We are late, very.\n\nThe end.");
    const letter = "Hi team,\n\nWe ship.\n\nThanks!\n\nMore soon.\n\nBest, Al";
    expect(applied(letter, find(letter, [2, "Hi team,", ""], [2, "Thanks!", ""], [2, "Best, Al", ""]), () => true)).toBe("We ship.\n\nMore soon.");
    // A line it empties goes with its list mark, and no other line moves.
    const all = (words: string, ...quotes: string[]) => applied(words, find(words, ...quotes.map((quote): [number, string, string] => [2, quote, ""])), () => true);
    expect(all("Notes:\n- Hope this helps!\n- Two items\n", "Hope this helps!")).toBe("Notes:\n- Two items\n");
    expect(all("2. Ship the box\n    - Really!\n    - Tom signs", "- Really!")).toBe("2. Ship the box\n    - Tom signs");
    expect(all("Just to say:\n    one\n    two", "Just to say:")).toBe("    one\n    two");
    const quoted = { rule: "", at: 2, before: "Hope you are well.", after: "" };
    expect(applied("> Hope you are well.\n> Thanks", [quoted], () => true)).toBe("> Thanks");
    expect(applied("It is very.", find("It is very.", [2, "very", ""]), () => true)).toBe("It is.");
  });
});

describe("what a check leaves alone", () => {
  const RULES = [{ text: "Write numbers as figures." }];
  const at = (text: string, quote: string, own: string[] = [], sentence = "") => placed(text, RULES, [{ rule: 1, quote, better: "x", sentence }], own).map((one) => one.at);

  it("never changes code", () => {
    expect(at("Run:\n```sh\necho two\n```\nThen two more.", "two")).toEqual([29]);
    expect(at("Run `echo two` now.", "two")).toEqual([]);
    expect(at("Run:\n```\necho two", "two")).toEqual([]);
  });
  it("never changes a link, an address, a line quoted from someone else, or code set in by spaces", () => {
    for (const link of ["https://x.dev/two/plans", "x.dev/plans/two", "[plans](/docs/two)", "src/two/a.ts", "localhost:3000/two"]) expect(at(`See ${link} for more.`, "two")).toEqual([]);
    expect(at("Run this:\n    sleep two", "two")).toEqual([]);
    expect(at("Due 1/2/2024, either/or.", "1/2/2024")).toEqual([4]);
    expect(at("See www.two.com and write to two@x.dev. We have two.", "two")).toEqual([48]);
    expect(at("> We need two.\n\nFine.", "two")).toEqual([]);
    expect(at("Run:\n\n    echo two\n    exit\n\nThen two more.", "two")).toEqual([34]);
    // A nested list isn't code.
    expect(at("- Plans\n\n    - two of them", "two")).toEqual([15]);
  });
  it("changes the words in the sentence that was meant, and none when that can't be known", () => {
    const text = "Turn right at two. We are right about it.";
    expect(at(text, "right", [], "We are right about it.")).toEqual([text.lastIndexOf("right")]);
    expect(at(text, "right")).toEqual([]);
    expect(at(text, "right", [], "Not in the text.")).toEqual([]);
    expect(at(text, "two", [], "Not in the text.")).toEqual([14]);
  });
  it("never moves on to the user's own words when it was the quoted ones that were meant", () => {
    const text = "> Meet at two by the gate.\n\nFine. The invoice is two pages.";
    expect(at(text, "two", [], "Meet at two by the gate.")).toEqual([]);
  });
  it("changes a sentence around a link that stays as it is, and says how many it had to leave out", () => {
    const text = "The new plan is at https://x.dev/plan now!";
    const point = (from: string, quote: string, better: string) => {
      let left = 0;
      return [placed(from, RULES, [{ rule: 1, sentence: from, quote, better }], [], (count) => (left = count)).length, left];
    };
    expect(point(text, text, "The new plan is at https://x.dev/plan now.")).toEqual([1, 0]);
    expect(point(text, text, "The new plan is at https://x.dev/plans now.")).toEqual([0, 1]);
    expect(point("We need two vans, and two drivers.", "two", "2")).toEqual([0, 1]);
    expect(point("We need vans.", "two", "2")).toEqual([0, 1]);
    // Only a link was pointed at: nothing to tell.
    expect(point("See https://x.dev/two now.", "two", "2")).toEqual([0, 0]);
  });
  it("shows a short passage with the words beside it, from its own sentence", () => {
    const text = "Hello.\nItem 0 has two parts, and that is all there is to say about it.";
    expect(beside(text, { at: text.indexOf("two"), before: "two" })).toEqual(["Item 0 has ", " parts, and that is all there…"]);
    expect(beside(text, { at: 0, before: "Hello." })).toEqual(["", ""]);
    expect(beside("We ship. It has two parts. Good.", { at: 16, before: "two" })).toEqual(["It has ", " parts."]);
  });
  it("never finds fault with the words a rule was agreed on", () => {
    expect(at("Its one customer, again.", "one customer", ["Its one customer (Bellweather)"])).toEqual([]);
    expect(at("We have one.", "one", ["Its one customer"])).toEqual([8]);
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

describe("reading a text", () => {
  /** A model that gives `answer` to any prompt holding `about`. */
  const reader = (about: string, answer: unknown) => {
    const prompts: string[] = [];
    const step: NonNullable<GeneratorModel["generateStep"]> = async (options) => {
      const prompt = options.messages.map((one: { content?: unknown }) => (typeof one.content === "string" ? one.content : JSON.stringify(one.content))).join("\n");
      if (!prompt.includes(about) || answer === "fail") throw new Error("The model is down");
      prompts.push(prompt);
      return say(JSON.stringify(answer));
    };
    return { prompts, resolver: Object.assign(() => ({ modelId: "scripted/voice-print", generate: step, generateStep: step }), { resolveId: (id: string) => id }) as unknown as ModelResolver };
  };
  const TEXT = "We found 2 bugs. Refunds go out today.";

  it("learns rules from the user's writing without putting the writing in their record, and only for that user", async () => {
    const app = await openPlugin(SLUG, { model: reader("Their writing:", { rules: [{ rule: "Write numbers as figures.", quotes: ["We found 2 bugs."], again: "" }, { rule: "Made up.", quotes: ["Not there."], again: "" }] }).resolver });
    expect((await act(app, "study", { text: TEXT })).output).toEqual({ added: 1 });
    expect((await shown(app)).voice.rules.map((rule) => rule.text)).toEqual(["Write numbers as figures."]);
    expect(JSON.stringify(await shown(app))).not.toContain("Refunds");
    expect((await shown(app, "bob")).voice.rules).toEqual([]);
  });

  it("knows the user's words when the model puts its own marks around them, and never others", async () => {
    const quoted = (...quotes: string[]) => studied(NO_VOICE, { id: "w", text: "We found 2 bugs.\nRefunds go out today.\nShe said “no”." }, [{ rule: "A rule.", quotes, again: "" }]).rules[0]?.proofs.map((proof) => proof.after);
    expect(quoted("> We found 2 bugs.")).toEqual(["We found 2 bugs."]);
    expect(quoted("> We found 2 bugs.\n> Refunds go out today.")).toEqual(["We found 2 bugs. Refunds go out today."]);
    expect(quoted("“We found 2 bugs.”", "> \"Refunds go out today.\"")).toEqual(["We found 2 bugs.", "Refunds go out today."]);
    // Marks that are the user's own stay.
    expect(quoted("She said “no”.")).toEqual(["She said “no”."]);
    expect(quoted("> We found 3 bugs.")).toBeUndefined();
    expect(placed("We have two.", [{ text: "Write numbers as figures." }], [{ rule: 1, sentence: "> We have two.", quote: "> We have two.", better: "> We have 2." }])).toEqual([{ at: 0, before: "We have two.", after: "We have 2.", rule: "Write numbers as figures." }]);
  });

  it("says when habits came back but none of their quotes are the user's words", async () => {
    const app = await openPlugin(SLUG, { model: reader("Their writing:", { rules: [{ rule: "Made up.", quotes: ["Not there."], again: "" }, { rule: "Invented.", quotes: [], again: "" }] }).resolver });
    expect((await act(app, "study", { text: TEXT })).output).toEqual({ added: 0, unproven: 2 });
    expect((await shown(app)).voice.rules).toEqual([]);
  });

  it("checks a text against the rules, and leaves them as they are", async () => {
    const { resolver, prompts } = reader("The text to check:", { suggestions: [{ rule: 1, sentence: "", quote: "two", better: "2" }, { rule: 1, sentence: "", quote: "nine", better: "9" }] });
    const app = await openPlugin(SLUG, { model: resolver });
    expect((await act(app, "check", { text: "We have two." })).status).not.toBe("completed");
    await act(app, "add", { text: "Write numbers as figures." });
    const before = await shown(app);
    expect((await act(app, "check", { text: "We have two." })).output).toEqual({ suggestions: [{ at: 8, before: "two", after: "2", rule: "Write numbers as figures." }], rules: 1, left: 1 });
    expect(prompts[0]).toContain("1. Write numbers as figures.");
    expect(await shown(app)).toEqual(before);
  });

  it("says so when the model fails, and changes nothing", async () => {
    const app = await openPlugin(SLUG, { model: reader("", "fail").resolver });
    await act(app, "add", { text: "Write numbers as figures." });
    expect((await act(app, "study", { text: TEXT })).output).toMatchObject({ added: 0, problem: expect.stringContaining("couldn't be read") });
    expect((await act(app, "check", { text: TEXT })).output).toMatchObject({ suggestions: [], problem: expect.stringContaining("didn't finish") });
    expect((await shown(app)).voice.rules).toHaveLength(1);
  });
});

describe("the model that reads", () => {
  it("is the team's own for every kind of reading, whatever a request names", async () => {
    const asked: string[] = [];
    const step: NonNullable<GeneratorModel["generateStep"]> = async (options) => say(JSON.stringify(JSON.stringify(options.messages).includes("The text to check:") ? { suggestions: [] } : { rules: [] }));
    const app = await openPlugin(SLUG, { model: Object.assign((id: string) => (asked.push(id), { modelId: id, generate: step, generateStep: step }), { resolveId: (id: string) => id }) as unknown as ModelResolver });
    await act(app, "take", { id: "d", text: "Hi all! It is here.", by: "Writer" });
    await act(app, "finish", { id: "d", final: "It is here." });
    await act(app, "add", { text: "No greeting." });
    for (const [action, input] of [["learn", { id: "d" }], ["study", { text: "It is here." }], ["check", { text: "Hi all!" }]] as const) {
      asked.length = 0;
      expect((await act(app, action, { ...input, model: "openai/gpt-6-sol" })).status).toBe("completed");
      expect([...new Set(asked)]).toEqual(["intent/chat"]);
    }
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
    const { resolver, calls, read } = model(["Hi all! We ship two things.", "Hi.", "We ship 3 things.", "Found it.", "Yes."], [[{ rule: "Open with the news.", edits: [1], again: "" }, { rule: "Write numbers as figures.", edits: [2], again: "" }, { rule: "Made up.", edits: [7], again: "" }]]);
    let app = await openPlugin(SLUG, { model: resolver });
    const first = (await turn(app, WRITER, "Write about the two things")).output as string;
    expect(calls[0]!.prompt).not.toContain("How the user writes");

    await act(app, "take", { id: "d1", text: first, by: "Writer" });
    await act(app, "finish", { id: "d1", final: "We ship 2 things." });
    expect((await act(app, "learn", { id: "d1" })).output).toEqual({ ok: true });
    expect(read[0]).toContain('1. "Hi all!" became (nothing)');
    expect((await shown(app)).voice.rules.map((rule) => rule.text)).toEqual(["Open with the news.", "Write numbers as figures."]);
    expect((await shown(app)).drafts[0]).toMatchObject({ learning: "read", state: "done" });

    // Nobody has the rules before the user says yes. After it, and a restart, the writer has. Nobody else.
    await turn(app, WRITER, "Hi");
    expect(calls.at(-1)!.prompt).not.toContain("How the user writes");
    await act(app, "accept", { ids: (await shown(app)).voice.rules.map((rule) => rule.id) });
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
    const { resolver, calls } = model([callTool("createTask", { title: "Launch note", goal: "Write the launch note for customers", assignee: WRITER })], [[{ rule: "Open with the news.", edits: [1], again: "" }]]);
    const app = await openPlugin(SLUG, { model: resolver });
    await act(app, "take", { id: "d", text: "Hi all! It is here.", by: "Writer" });
    await act(app, "finish", { id: "d", final: "It is here." });
    await act(app, "learn", { id: "d" });
    await act(app, "accept", { ids: [(await shown(app)).voice.rules[0]!.id] });
    await turn(app, "teammates.chief-of-staff", "Get me a launch note");
    const told = () => calls.filter((call) => call.prompt.includes("Open with the news."));
    await expect.poll(() => told().length, { timeout: 15_000 }).toBeGreaterThan(0);
    expect(told()[0]!.prompt).toContain("Write the launch note for customers");
    // The one who filed it is switched off, and works without them.
    expect(calls[0]!.tools).toContain("createTask");
    expect(calls[0]!.prompt).not.toContain("Open with the news.");
  }, 30_000);

  it("takes a deleted rule out of the next turn, and tells the reader not to learn it again", async () => {
    const { resolver, calls, read } = model(["Ok."], [[{ rule: "No greeting.", edits: [1], again: "" }], [{ rule: "No greeting.", edits: [1], again: "" }]]);
    const app = await openPlugin(SLUG, { model: resolver });
    for (const id of ["a", "b"]) {
      await act(app, "take", { id, text: `Hi all! Draft ${id} is here.`, by: "Writer" });
      await act(app, "finish", { id, final: `Draft ${id} is here.` });
    }
    await act(app, "learn", { id: "a" });
    await act(app, "drop", { id: (await shown(app)).voice.rules[0]!.id });
    await act(app, "learn", { id: "b" });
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
    expect((await act(app, "learn", { id: "a" })).output).toEqual({ ok: false });
    expect((await shown(app)).drafts[0]).toMatchObject({ learning: "waiting", problem: expect.stringContaining("are safe") });
    fails.splice(0, fails.length);
    (fails as unknown[]).push(...Array.from({ length: 12 }, () => [{ rule: "No greeting.", edits: [1], again: "" }]));
    expect((await act(app, "learn", { id: "a" })).output).toEqual({ ok: true });
    expect((await shown(app)).voice.rules).toHaveLength(1);
  });

  it.each(["forget", "remove"])("learns nothing from a draft that is gone by the time its edits are read (%s)", async (action) => {
    let app: OpenedPlugin | undefined;
    const { resolver, read } = model([], [[{ rule: "No greeting.", edits: [1], again: "" }]], () => act(app!, action, { id: "a" }));
    app = await openPlugin(SLUG, { model: resolver });
    await act(app, "take", { id: "a", text: "Hi all! It is here.", by: "Writer" });
    await act(app, "finish", { id: "a", final: "It is here." });
    expect((await act(app, "learn", { id: "a" })).output).toEqual({ ok: false });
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

  it("adds a page and a button under replies, both of which build", async () => {
    const app = await openPlugin(SLUG);
    for (const [slot, key] of [["pages", "voice-print"], ["replyButtons", "voice-print"]] as const) {
      const fill = (await app.fills(slot)).find((one) => one.key === key);
      expect(fill).toBeDefined();
      expect(fill!.error).toBeUndefined();
    }
  });
});
