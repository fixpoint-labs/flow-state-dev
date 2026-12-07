/**
 * Hooks at definition time: a declaration stays on its block through every
 * rebuild, and a fill is a child the flow walks.
 *
 * Why it matters: a rebuild that dropped a declaration would make the flow
 * refuse its fills as undeclared, and a fill the walk missed would run without
 * the resources it declares.
 */
import { describe, expect, it } from "vitest";
import { z } from "zod";
import { defineFlow, defineHook, defineResource, handler, sequencer } from "../src";
import { walkBlockGraph } from "../src/helpers/block-graph";

const reviewed = defineHook({ name: "reviewed", inputSchema: z.object({ verdict: z.string() }) });
const noop = handler({ name: "noop", inputSchema: z.any(), execute: () => ({}) });

describe("defineHook", () => {
  it("refuses a hook with no name or no inputSchema", () => {
    expect(() => defineHook({ name: " ", inputSchema: z.any() })).toThrow(/non-empty name/);
    expect(() => defineHook({ name: "x", inputSchema: undefined as never })).toThrow(/needs an inputSchema/);
  });
});

describe("a declaration through rebuilds", () => {
  it("stays on a sequencer through later steps, .rescue(), .as() and connectInput", () => {
    const base = sequencer({ name: "review" }).step(noop).hook(reviewed, { rescue: "report" });
    const rebuilt = [
      base.step(noop),
      base.rescue([{ block: noop }]),
      base.as({ name: "copy" }),
      base.connectInput((value: unknown) => value)
    ];
    for (const block of rebuilt) {
      expect(block.declaredHooks?.map((declaration) => [declaration.hook, declaration.rescue])).toEqual([[reviewed, "report"]]);
    }
  });

  it("stays on a handler through .rescue() and .as()", () => {
    const settle = handler({ name: "settle", inputSchema: z.any(), declares: [{ hook: reviewed, alongside: true }], execute: () => ({}) });
    for (const block of [settle, settle.rescue([{ block: noop }]), settle.as({ name: "copy" })]) {
      expect(block.declaredHooks?.map((declaration) => [declaration.hook, declaration.alongside])).toEqual([[reviewed, true]]);
    }
  });

  it("refuses a declaration that is not a hook", () => {
    expect(() => handler({ name: "bad", inputSchema: z.any(), declares: [{ name: "reviewed" } as never], execute: () => ({}) })).toThrow(
      /declares something that is not a hook/
    );
  });
});

describe("a fill is a child", () => {
  it("is reached by the walk, and its resources install on the flow", () => {
    const notes = defineResource({ scope: "session", stateSchema: z.object({ n: z.number().default(0) }) });
    const fill = handler({ name: "fill", inputSchema: z.any(), resources: { notes }, execute: () => ({}) });
    const block = sequencer({ name: "review", hooks: { reviewed: [fill] } }).step(noop).hook(reviewed);

    expect(walkBlockGraph([block])).toContain(fill);
    const flow = defineFlow({ kind: "fill-resources", actions: { run: { inputSchema: z.any(), block } } } as never)();
    expect(Object.keys(flow.resources ?? {})).toContain("notes");
  });
});

describe("a declaration's rescue handler is a child", () => {
  it("is reached by the walk, and its resources install on the flow", () => {
    const ledger = defineResource({ scope: "session", stateSchema: z.object({ n: z.number().default(0) }) });
    const recover = handler({ name: "recover", inputSchema: z.any(), resources: { ledger }, execute: () => ({}) });
    const block = sequencer({ name: "review" }).step(noop).hook(reviewed, { rescue: [{ block: recover }] });

    expect(walkBlockGraph([block])).toContain(recover);
    const flow = defineFlow({ kind: "rescue-resources", actions: { run: { inputSchema: z.any(), block } } } as never)();
    expect(Object.keys(flow.resources ?? {})).toContain("ledger");
  });
});
