/**
 * A mixin preset carrying `hooks`: refused on the dynamic `uses` path, and
 * split by the internal helper so each preset lands on exactly one block.
 *
 * Why it matters: fills resolve when the flow is built, so a fill that arrives
 * at run time would either run nowhere or need a second lookup. And a
 * fill-carrying mixin listed once by an app reaches two blocks: if either
 * copy kept a preset the other has, a fill would run twice or a context
 * section would vanish.
 */
import { describe, expect, it } from "vitest";
import { z } from "zod";
import { defineMixin } from "../src/mixin/define-mixin";
import { getBaseMixin, resolveActivePresets } from "../src/mixin/merge";
import { defineFlow } from "../src/flow/defineFlow";
import { answerCompleted } from "../src/hooks/points";
import { generator } from "../src/blocks/generator";
import { handler } from "../src/blocks/handler";
import { sequencer } from "../src/blocks/sequencer";
import { splitHookMixins } from "../src/internal";

const fill = handler({ name: "record", inputSchema: z.any(), execute: () => ({}) });

const remembering = defineMixin({
  name: "remembering",
  presets: {
    notes: { context: "notes" },
    lookup: { tools: [] },
    older: { history: { afterRequestId: "r0" } },
    quiet: { context: "quiet" },
    record: { hooks: { answerCompleted: [fill] } },
    default: ["notes", "lookup", "older", "record"]
  }
});

const active = (ref: Parameters<typeof resolveActivePresets>[0]) => resolveActivePresets(ref).map((p) => p.name);

describe("a mixin reached through a dynamic uses entry", () => {
  it("is refused at run time when a preset it has on carries hooks, naming the mixin and the preset", async () => {
    const gen = generator({ name: "dyn", model: "intent/utility", prompt: "p", uses: [() => [remembering]] });
    const context = (gen.config as unknown as { context: Array<(i: unknown, c: unknown) => unknown> }).context;
    const dynamicResolver = context[context.length - 1]!;
    await expect(dynamicResolver({}, {} as never)).rejects.toThrow(
      /Mixin "remembering" preset "record" carries hooks.*dynamic uses/
    );
  });

  it("is not refused when the hook-carrying preset is off", async () => {
    const gen = generator({
      name: "dyn",
      model: "intent/utility",
      prompt: "p",
      uses: [() => [remembering.with({ record: false })]]
    });
    const context = (gen.config as unknown as { context: Array<(i: unknown, c: unknown) => unknown> }).context;
    await expect(context[context.length - 1]!({}, {} as never)).resolves.toBeDefined();
  });
});

describe("splitHookMixins", () => {
  it("lands each active preset on exactly one copy: hooks on the declaring one, the generator's surface on the answering one", () => {
    const { answering, declaring } = splitHookMixins([remembering]);
    expect(answering).toHaveLength(1);
    expect(declaring).toHaveLength(1);
    expect(active(answering[0] as never)).toEqual(["notes", "lookup", "older"]);
    expect(active(declaring[0]!)).toEqual(["record"]);
  });

  it("keeps the app's own toggles on both copies", () => {
    const { answering, declaring } = splitHookMixins([remembering.with({ notes: false, quiet: true })]);
    expect(active(answering[0] as never)).toEqual(["lookup", "older", "quiet"]);
    expect(active(declaring[0]!)).toEqual(["record"]);
  });

  it("puts nothing on the declaring block for a mixin whose hooks preset is off, and leaves the answering ref as the app passed it", () => {
    const off = remembering.with({ record: false });
    const { answering, declaring } = splitHookMixins([off]);
    expect(answering[0]).toBe(off);
    expect(declaring).toEqual([]);
  });

  it("passes a dynamic entry and a mixin without hooks to the answering block untouched", () => {
    const plain = defineMixin({ name: "plain", presets: { a: { context: "a" } } });
    const dynamic = () => [];
    const { answering, declaring } = splitHookMixins([plain, dynamic]);
    expect(answering).toEqual([plain, dynamic]);
    expect(declaring).toEqual([]);
  });

  it("builds a sequencer from the declaring copies, which the sequencer guard would refuse for the whole mixin", () => {
    expect(() => sequencer({ name: "declares", uses: [remembering] })).toThrow(/declares context/);
    const { declaring } = splitHookMixins([remembering]);
    expect(() => sequencer({ name: "declares", uses: declaring })).not.toThrow();
  });

  // An app may compose memory through a mixin of its own. Normal merging
  // flattens that bundle, so the nested capture reaches whichever block lists
  // the bundle: the split must read the same closure, or the generator gets a
  // fill it does not declare and the declaring block gets nothing.
  it("splits a fill-carrying mixin another mixin composes, so the flow builds and the fill sits on the declaring block", () => {
    const bundle = defineMixin({ name: "bundle", uses: [remembering] });
    const { answering, declaring } = splitHookMixins([bundle]);
    expect(declaring.map((ref) => [getBaseMixin(ref).name, active(ref)])).toEqual([["remembering", ["record"]]]);

    const answer = generator({ name: "answer", model: "intent/utility", prompt: "p", uses: answering });
    const run = sequencer({ name: "run", uses: declaring }).step(answer).tap(answerCompleted.block);
    expect(() => defineFlow({ kind: "bundled", actions: { run: { block: run } } } as never)()).not.toThrow();
    // And the generator's own merge keeps the copy with capture off.
    expect(answer.mixinHooks).toBeUndefined();
  });

  it("refuses a preset that carries hooks beside the generator's surface, which can land on neither block alone", () => {
    const mixed = defineMixin({
      name: "mixed",
      presets: { both: { context: "c", hooks: { answerCompleted: [fill] } } }
    });
    expect(() => splitHookMixins([mixed])).toThrow(/Mixin "mixed" preset "both" carries hooks and context/);
  });
});
