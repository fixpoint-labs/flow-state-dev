/**
 * A capability preset carrying `hooks`: refused on the dynamic `uses` path, and
 * split by the internal helper so each preset lands on exactly one block.
 *
 * Why it matters: fills resolve when the flow is built, so a fill that arrives
 * at run time would either run nowhere or need a second lookup. And a
 * fill-carrying capability listed once by an app reaches two blocks: if either
 * copy kept a preset the other has, a fill would run twice or a context
 * section would vanish.
 */
import { describe, expect, it } from "vitest";
import { z } from "zod";
import { defineCapability } from "../src/capability/define-capability";
import { getBaseCapability, resolveActivePresets } from "../src/capability/merge";
import { defineFlow } from "../src/flow/defineFlow";
import { answerCompleted } from "../src/hooks/points";
import { generator } from "../src/blocks/generator";
import { handler } from "../src/blocks/handler";
import { sequencer } from "../src/blocks/sequencer";
import { splitHookCapabilities } from "../src/internal";

const fill = handler({ name: "record", inputSchema: z.any(), execute: () => ({}) });

const remembering = defineCapability({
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

describe("a capability reached through a dynamic uses entry", () => {
  it("is refused at run time when a preset it has on carries hooks, naming the capability and the preset", async () => {
    const gen = generator({ name: "dyn", model: "intent/utility", prompt: "p", uses: [() => [remembering]] });
    const context = (gen.config as unknown as { context: Array<(i: unknown, c: unknown) => unknown> }).context;
    const dynamicResolver = context[context.length - 1]!;
    await expect(dynamicResolver({}, {} as never)).rejects.toThrow(
      /Capability "remembering" preset "record" carries hooks.*dynamic uses/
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

describe("splitHookCapabilities", () => {
  it("lands each active preset on exactly one copy: hooks on the declaring one, the generator's surface on the answering one", () => {
    const { answering, declaring } = splitHookCapabilities([remembering]);
    expect(answering).toHaveLength(1);
    expect(declaring).toHaveLength(1);
    expect(active(answering[0] as never)).toEqual(["notes", "lookup", "older"]);
    expect(active(declaring[0]!)).toEqual(["record"]);
  });

  it("keeps the app's own toggles on both copies", () => {
    const { answering, declaring } = splitHookCapabilities([remembering.with({ notes: false, quiet: true })]);
    expect(active(answering[0] as never)).toEqual(["lookup", "older", "quiet"]);
    expect(active(declaring[0]!)).toEqual(["record"]);
  });

  it("puts nothing on the declaring block for a capability whose hooks preset is off, and leaves the answering ref as the app passed it", () => {
    const off = remembering.with({ record: false });
    const { answering, declaring } = splitHookCapabilities([off]);
    expect(answering[0]).toBe(off);
    expect(declaring).toEqual([]);
  });

  it("passes a dynamic entry and a capability without hooks to the answering block untouched", () => {
    const plain = defineCapability({ name: "plain", presets: { a: { context: "a" } } });
    const dynamic = () => [];
    const { answering, declaring } = splitHookCapabilities([plain, dynamic]);
    expect(answering).toEqual([plain, dynamic]);
    expect(declaring).toEqual([]);
  });

  it("builds a sequencer from the declaring copies, which the sequencer guard would refuse for the whole capability", () => {
    expect(() => sequencer({ name: "declares", uses: [remembering] })).toThrow(/declares context/);
    const { declaring } = splitHookCapabilities([remembering]);
    expect(() => sequencer({ name: "declares", uses: declaring })).not.toThrow();
  });

  // An app may compose memory through a capability of its own. Normal merging
  // flattens that bundle, so the nested capture reaches whichever block lists
  // the bundle: the split must read the same closure, or the generator gets a
  // fill it does not declare and the declaring block gets nothing.
  it("splits a fill-carrying capability another capability composes, so the flow builds and the fill sits on the declaring block", () => {
    const bundle = defineCapability({ name: "bundle", uses: [remembering] });
    const { answering, declaring } = splitHookCapabilities([bundle]);
    expect(declaring.map((ref) => [getBaseCapability(ref).name, active(ref)])).toEqual([["remembering", ["record"]]]);

    const answer = generator({ name: "answer", model: "intent/utility", prompt: "p", uses: answering });
    const run = sequencer({ name: "run", uses: declaring }).step(answer).tap(answerCompleted.block);
    expect(() => defineFlow({ kind: "bundled", actions: { run: { block: run } } } as never)()).not.toThrow();
    // And the generator's own merge keeps the copy with capture off.
    expect(answer.capabilityHooks).toBeUndefined();
  });

  it("refuses a preset that carries hooks beside the generator's surface, which can land on neither block alone", () => {
    const mixed = defineCapability({
      name: "mixed",
      presets: { both: { context: "c", hooks: { answerCompleted: [fill] } } }
    });
    expect(() => splitHookCapabilities([mixed])).toThrow(/Capability "mixed" preset "both" carries hooks and context/);
  });
});
