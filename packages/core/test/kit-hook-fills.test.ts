/**
 * A kit's hook fills, as a flow receives them on its session config and the
 * one resolver places them.
 *
 * Why it matters: a kit fills points in flows it never defined (an app's own
 * worker flows), so the session config is its only way in. Its fills must
 * land after the block's own (ER-2's order), only on blocks that declare the
 * point, and `.at(name)` must name exactly one block, since block names repeat:
 * a fill that quietly lands on two blocks, or on none, is a job done twice or
 * never.
 */
import { describe, expect, it } from "vitest";
import { z } from "zod";
import { defineFlow, defineHook, defineKit, defineResource, handler, sequencer, slot } from "../src";
import { parseHookSlotKey, REQUEST_FINISHED, REQUEST_STARTED, SESSION_HOOK_FILLS } from "../src/internal";
import type { HookSlotFill } from "../src";

const reviewed = defineHook({ name: "test.reviewed", inputSchema: z.any() });
const noop = handler({ name: "noop", inputSchema: z.any(), execute: () => ({}) });
const fill = (name: string) => handler({ name, inputSchema: z.any(), execute: () => ({}) });

/** A flow whose session carries `fills`, as a kit's session config does. */
function flowWith(kind: string, block: ReturnType<typeof sequencer>, fills: HookSlotFill[], request?: Record<string, unknown>) {
  return defineFlow({
    kind,
    session: { [SESSION_HOOK_FILLS]: fills },
    ...(request !== undefined ? { request } : {}),
    actions: { run: { inputSchema: z.any(), block } }
  } as never)();
}

/** The fills the flow resolved for the hook block `block`'s placement of `hook`. */
function fillsOf(flow: { hookFills?: ReadonlyMap<unknown, ReadonlyMap<unknown, readonly { name: string }[]>> }, block: object, hook: unknown) {
  return flow.hookFills?.get(block)?.get(hook)?.map((b) => b.name);
}

describe("a kit's hooks slot keys", () => {
  const kit = defineKit({ name: "demo", slots: { hooks: slot.hooks({ reviewed }) }, install: () => ({ flows: [] }) });

  it("is one key per point, and .at(name) before the point names one declaring block", () => {
    expect(kit.slots.hooks.reviewed).toBe("demo.hooks.reviewed");
    // Not a character: a key is a string, so .at() lives on the slot, not the key.
    expect(parseHookSlotKey(kit.slots.hooks.at("a.b \"c\")").reviewed)).toEqual({ slot: "demo.hooks", point: "reviewed", at: 'a.b "c")' });
    expect(parseHookSlotKey(kit.slots.hooks.reviewed)).toEqual({ slot: "demo.hooks", point: "reviewed" });
  });
});

describe("kit fills on the session config", () => {
  it("join each placement after its placing block's own fills, and their resources install", () => {
    const notes = defineResource({ scope: "session", stateSchema: z.object({ n: z.number().default(0) }) });
    const kitFill = handler({ name: "kit-fill", inputSchema: z.any(), resources: { notes }, execute: () => ({}) });
    const point = reviewed.block;
    const block = sequencer({ name: "review", hooks: { [reviewed.name]: [fill("own")] } }).step(noop).tap(point);
    const flow = flowWith("kit-order", block, [{ hook: reviewed, block: kitFill }]);
    expect(fillsOf(flow as never, point, reviewed)).toEqual(["own", "kit-fill"]);
    expect(Object.keys(flow.resources ?? {})).toContain("notes");
  });

  it("is nothing in a flow that places no hook block of the point", () => {
    const block = sequencer({ name: "plain" }).step(noop);
    expect(() => flowWith("kit-no-point", block, [{ hook: reviewed, block: fill("kit-fill") }])).not.toThrow();
  });

  // The engine refuses a kit fill none of its kit's flows joins, so the flow
  // must say which it joined, by the resolver's own placement and not a re-derivation.
  it("records which kit fills it joined: one a block places and a request point, not one nothing places", () => {
    const quiet = defineHook({ name: "test.quiet", inputSchema: z.any() });
    const block = sequencer({ name: "review" }).step(noop).tap(reviewed.block);
    const joined: HookSlotFill = { hook: reviewed, block: fill("joined") };
    const request: HookSlotFill = { hook: REQUEST_STARTED.hook, block: fill("request") };
    const dead: HookSlotFill = { hook: quiet, block: fill("dead") };
    const flow = flowWith("kit-joined", block, [joined, request, dead]);
    expect(flow.joinedKitFills).toEqual(new Set([joined, request]));
  });

  it("refuses a second hook under the kit's point name", () => {
    const other = defineHook({ name: reviewed.name, inputSchema: z.any() });
    const block = sequencer({ name: "review" }).step(noop).tap(other.block);
    expect(() => flowWith("kit-clash", block, [{ hook: reviewed, block: fill("kit-fill") }])).toThrow(/two hooks are named "test.reviewed"/);
  });
});

describe(".at(name)", () => {
  it("fills only the one hook block of that name", () => {
    const target = reviewed.block.as({ name: "target" });
    const other = reviewed.block.as({ name: "other" });
    const block = sequencer({ name: "root" }).step(noop).tap(target).tap(other);
    const flow = flowWith("at-one", block, [{ hook: reviewed, at: "target", block: fill("kit-fill") }]);
    expect(fillsOf(flow as never, target, reviewed)).toEqual(["kit-fill"]);
    expect(fillsOf(flow as never, other, reviewed)).toEqual([]);
  });

  it("is refused when two hook blocks share the name", () => {
    const a = reviewed.block.as({ name: "twin" });
    const b = reviewed.handler({ name: "twin", execute: (input) => input });
    const block = sequencer({ name: "root" }).step(noop).tap(a).tap(b);
    expect(() => flowWith("at-two", block, [{ hook: reviewed, at: "twin", block: fill("kit-fill") }])).toThrow(
      /2 hook blocks named "twin" place it/
    );
  });

  it("is refused when no hook block has the name", () => {
    const block = sequencer({ name: "review" }).step(noop).tap(reviewed.block);
    expect(() => flowWith("at-none", block, [{ hook: reviewed, at: "missing", block: fill("kit-fill") }])).toThrow(
      /no hook block named "missing" in this flow places "test.reviewed"/
    );
  });

  it("is refused when .at() names the placing block, not the hook block", () => {
    const block = sequencer({ name: "named" }).step(noop).tap(reviewed.block);
    expect(() => flowWith("at-placer", block, [{ hook: reviewed, at: "named", block: fill("kit-fill") }])).toThrow(/no hook block named "named"/);
  });
});

describe("kit fills of the request points", () => {
  it("join lifecycleFills after request.hooks", () => {
    const block = sequencer({ name: "root" }).step(noop);
    const flow = flowWith(
      "kit-request",
      block,
      [
        { hook: REQUEST_STARTED.hook, block: fill("kit-started") },
        { hook: REQUEST_FINISHED.hook, block: fill("kit-finished") }
      ],
      { hooks: { requestStarted: [fill("own-started")] } }
    );
    expect(flow.lifecycleFills?.requestStarted.map((b) => b.name)).toEqual(["own-started", "kit-started"]);
    expect(flow.lifecycleFills?.requestFinished.map((b) => b.name)).toEqual(["kit-finished"]);
  });

  it("refuses .at() on a request point: the request raises it, not a block", () => {
    const block = sequencer({ name: "root" }).step(noop);
    expect(() => flowWith("kit-request-at", block, [{ hook: REQUEST_STARTED.hook, at: "root", block: fill("kit-started") }])).toThrow(
      /the request raises "requestStarted", not a block/
    );
  });
});
