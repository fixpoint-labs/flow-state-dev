/**
 * Hooks at definition time: a hook block keeps the hook it places through
 * every rebuild, each `h.block` read is a placement of its own, and a fill is
 * a child the flow walks.
 *
 * Why it matters: a rebuild that dropped the placement would make the flow
 * refuse its fills as placed nowhere, one block shared by two placements would
 * hand one placement the other's fills, and a fill the walk missed would run
 * without the resources it declares.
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

  it("makes a new default block on each read, named for the hook, taking its input", () => {
    expect(reviewed.block).not.toBe(reviewed.block);
    expect(reviewed.block.name).toBe("reviewed");
    expect(reviewed.block.inputSchema).toBe(reviewed.inputSchema);
  });

  it("refuses .handler() with no execute", () => {
    expect(() => reviewed.handler({} as never)).toThrow(/reviewed\.handler\(\): needs an execute/);
  });
});

describe("a hook block through rebuilds", () => {
  it("keeps the hook it places through .rescue(), .as() and connectInput", () => {
    const placements = [reviewed.block, reviewed.handler({ name: "settle", execute: (input) => input })];
    for (const base of placements) {
      for (const block of [base, base.rescue([{ block: noop }]), base.as({ name: "copy" }), base.connectInput((value: unknown) => value as never)]) {
        expect(block.hookPlacement?.hook).toBe(reviewed);
      }
    }
    expect(reviewed.block.hookPlacement?.isDefault).toBe(true);
    expect(reviewed.handler({ execute: (input) => input }).hookPlacement?.isDefault).toBe(false);
  });

  it("types .handler()'s return from its own outputSchema, else the hook's", () => {
    const counted = reviewed.handler({ outputSchema: z.object({ n: z.number() }), execute: () => ({ n: 1 }) });
    expect(counted.outputSchema.parse({ n: 2 })).toEqual({ n: 2 });
  });
});

describe("a fill is a child", () => {
  it("is reached by the walk, and its resources install on the flow", () => {
    const notes = defineResource({ scope: "session", stateSchema: z.object({ n: z.number().default(0) }) });
    const fill = handler({ name: "fill", inputSchema: z.any(), resources: { notes }, execute: () => ({}) });
    const block = sequencer({ name: "review", hooks: { reviewed: [fill] } }).step(noop).tap(reviewed.block);

    expect(walkBlockGraph([block])).toContain(fill);
    const flow = defineFlow({ kind: "fill-resources", actions: { run: { inputSchema: z.any(), block } } } as never)();
    expect(Object.keys(flow.resources ?? {})).toContain("notes");
  });
});

/**
 * The lifecycle points are hooks: request, entry and block config fill them
 * with lists. Every old field is refused by name and names its replacement,
 * so a flow written against it fails where it is built, not by running with
 * its cleanup silently dropped (BP-034: no alias).
 */
describe("the old lifecycle fields, refused by name", () => {
  const run = { inputSchema: z.any(), block: noop };
  const build = (extra: Record<string, unknown>) => () => defineFlow({ kind: "old-fields", actions: { run }, ...extra } as never)();

  it.each([
    ["onStarted", /request\.onStarted was removed\. Use request\.hooks\.requestStarted/],
    ["onFinished", /request\.onFinished was removed\. Use request\.hooks\.requestFinished/],
    ["onCompleted", /request\.onCompleted was removed\. Use request\.hooks\.requestFinished/],
    ["onErrored", /request\.onErrored was removed\. Use request\.hooks\.requestFinished .*hooks\.actionErrored/]
  ])("refuses request.%s", (field, message) => {
    expect(build({ request: { [field]: noop } })).toThrow(message);
  });

  it.each([
    ["onCompleted", /action "run"\.onCompleted was removed\. Use request\.hooks\.requestFinished/],
    ["onErrored", /action "run"\.onErrored was removed\. Use the entry's hooks\.actionErrored/]
  ])("refuses an entry's %s", (field, message) => {
    expect(() => defineFlow({ kind: "old-entry", actions: { run: { ...run, [field]: noop } } } as never)()).toThrow(message);
  });

  it("refuses a sequencer's onErrored, which its field list would otherwise drop in silence", () => {
    expect(() => sequencer({ name: "old-seq", onErrored: () => {} } as never)).toThrow(/Block "old-seq": onErrored was removed/);
  });

  it("refuses a point request.hooks does not take, naming the ones it does", () => {
    expect(build({ request: { hooks: { requestCompleted: [noop] } } })).toThrow(
      /request\.hooks\.requestCompleted is not a point request raises\. It takes "requestStarted", "requestFinished"/
    );
    expect(() => defineFlow({ kind: "bad-entry-point", actions: { run: { ...run, hooks: { requestFinished: [noop] } } } } as never)()).toThrow(
      /action "run"\.hooks\.requestFinished is not a point action "run" raises\. It takes "actionErrored"/
    );
  });

  it("refuses a defineHook of a flow's own under a lifecycle point's name", () => {
    const mine = defineHook({ name: "requestFinished", inputSchema: z.any() });
    const block = sequencer({ name: "own" }).step(noop).tap(mine.block);
    expect(() => defineFlow({ kind: "own-name", actions: { run: { inputSchema: z.any(), block } } } as never)()).toThrow(
      /two hooks are named "requestFinished"/
    );
  });

  it("lets every block fill blockCompleted and blockErrored without declaring them, and walks those fills", () => {
    const fill = handler({ name: "lifecycle-fill", inputSchema: z.any(), execute: () => ({}) });
    const block = handler({ name: "filled", inputSchema: z.any(), hooks: { blockCompleted: [fill], blockErrored: [fill] }, execute: () => ({}) });
    expect(() => defineFlow({ kind: "block-points", actions: { run: { inputSchema: z.any(), block } } } as never)()).not.toThrow();
    expect(walkBlockGraph([block])).toContain(fill);
  });
});
