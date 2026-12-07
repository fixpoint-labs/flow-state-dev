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

  it("refuses the old request.onFinished set on a flow copy too", () => { // retired-name-refusal
    const flow = defineFlow({ kind: "old-copy", actions: { run } } as never);
    expect(() => flow({ request: { onFinished: noop } } as never)).toThrow(/request\.onFinished was removed/); // retired-name-refusal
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

  it("keeps the base's other request points when a flow copy fills one", () => {
    // A copy that fills requestFinished must not drop the base's requestStarted
    // fill (a worker load, a session setup) with no error.
    const started = handler({ name: "started", inputSchema: z.any(), execute: () => ({}) });
    const finished = handler({ name: "finished", inputSchema: z.any(), execute: () => ({}) });
    const flow = defineFlow({ kind: "copy-keeps", actions: { run }, request: { hooks: { requestStarted: [started] } } } as never);
    const copy = flow({ request: { hooks: { requestFinished: [finished] } } } as never);
    expect(copy.lifecycleFills?.requestStarted).toEqual([started]);
    expect(copy.lifecycleFills?.requestFinished).toEqual([finished]);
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
    const block = sequencer({ name: "own" }).step(noop).hook(mine);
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
