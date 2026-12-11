/**
 * Spec POC (characterization, throwaway): what `main` does today with a kit
 * hook fill no block declares. Not a production test and not discovered by
 * any default run. Run it from the repository root:
 *
 *   cp specs/issues/FIX-3185/poc/characterize/today.test.ts packages/engine/test/flowstate/zz-poc-3185.test.ts \
 *     && (cd packages/engine && npx vitest run test/flowstate/zz-poc-3185.test.ts); \
 *     rm -f packages/engine/test/flowstate/zz-poc-3185.test.ts
 *
 * On `main` at f7c89de858, all four pass: the first and fourth are the two
 * behaviours the spec changes or leaves; the second is the control; the third
 * shows a misspelled point is already refused at construction.
 */
import { afterEach, expect, it } from "vitest";
import { z } from "zod";
import { defineFlow, defineHook, defineKit, handler, slot, sequencer } from "@flow-state-dev/core";
import { SESSION_HOOK_FILLS } from "@flow-state-dev/core/internal";
import { createFlowState, inMemoryStores, type FlowState } from "../../src";

const states: FlowState[] = [];
afterEach(async () => { for (const s of states.splice(0)) await s.dispose().catch(() => undefined); });
const stores = { dev: { primary: inMemoryStores() } };
const settled = defineHook({ name: "test.settled", inputSchema: z.any() });
const fill = handler({ name: "app-settled", inputSchema: z.any(), execute: () => ({}) });
const noop = handler({ name: "noop", inputSchema: z.any(), execute: () => ({}) });

const built: any[] = [];
function host(declare: boolean) {
  return defineKit({
    name: "host",
    slots: { hooks: slot.hooks({ settled }) },
    install: ({ slots }) => {
      const main = declare ? sequencer({ name: "main", inputSchema: z.any() }).step(noop).hook(settled) : noop;
      const f = defineFlow({ kind: "host-flow", session: { [SESSION_HOOK_FILLS]: slots.hooks }, actions: { go: { inputSchema: z.any(), block: main } } } as never)(); built.push(f); return { flows: [f] };
    },
  });
}

it("today: a fill for a point no block in the kit's flows declares is accepted silently", async () => {
  const h = host(false);
  const state = createFlowState({ kits: [h()], fill: { [h.slots.hooks.settled]: [fill] }, stores });
  states.push(state);
  await expect(state.ready()).resolves.toBeUndefined();
  const lists = [...built.at(-1).hookFills.values()].flatMap((m: Map<unknown, unknown[]>) => [...m.values()]).flat();
  expect(lists).not.toContain(fill);
});

it("control: the same fill reaches a block that declares the point", async () => {
  const h = host(true);
  const state = createFlowState({ kits: [h()], fill: { [h.slots.hooks.settled]: [fill] }, stores });
  states.push(state);
  await expect(state.ready()).resolves.toBeUndefined();
  const lists = [...built.at(-1).hookFills.values()].flatMap((m: Map<unknown, unknown[]>) => [...m.values()]).flat();
  expect(lists.map((b: any) => b.name)).toContain("app-settled");
});

it("today: a misspelled point is already refused by name at construction", () => {
  const h = host(false);
  expect(() => createFlowState({ kits: [h()], fill: { ["host.hooks.setled"]: [fill] }, stores })).toThrow(/fills "setled" on hooks slot "host.hooks", which takes "settled"/);
});

it("today: an .at() fill throws in a second flow of the same kit that lacks the named block", async () => {
  const k = defineKit({
    name: "two",
    slots: { hooks: slot.hooks({ settled }) },
    install: ({ slots }) => {
      const review = sequencer({ name: "review", inputSchema: z.any() }).step(noop).hook(settled);
      const a = defineFlow({ kind: "flow-a", session: { [SESSION_HOOK_FILLS]: slots.hooks }, actions: { go: { inputSchema: z.any(), block: review } } } as never)();
      const b = defineFlow({ kind: "flow-b", session: { [SESSION_HOOK_FILLS]: slots.hooks }, actions: { go: { inputSchema: z.any(), block: noop } } } as never)();
      return { flows: [a, b] };
    },
  });
  const state = createFlowState({ kits: [k()], fill: { [k.slots.hooks.at("review").settled]: [fill] }, stores });
  states.push(state);
  await expect(state.ready()).rejects.toThrow(/flow-b/);
});
