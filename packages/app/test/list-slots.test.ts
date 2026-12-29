/**
 * `listSlots`: what a planner reads to know where a plugin can plug in. Every kit's slots are
 * listed, a plugin kit's own beside the app's, each with the key a fill goes under, how it is
 * filled and what fills it now, so a plugin is planned against slots that exist rather than
 * guessed ones.
 */
import { defineHook, defineKit, handler, slot } from "@flow-state-dev/core";
import { z } from "zod";
import { describe, expect, it } from "vitest";
import { listSlots, slotFills } from "../src/host/index";
import { uiSlotValue } from "../src/kit/index";

const settled = defineHook({ name: "settled", inputSchema: z.object({ id: z.string() }) });
const myApp = defineKit({
  name: "my-app",
  slots: {
    panels: slot.keyed(uiSlotValue),
    runners: slot.keyed(z.custom<() => void>((value) => typeof value === "function")),
    notes: slot.list(z.object({ text: z.string().describe("The note.") }), { files: "notes/*.md", read: (file) => ({ text: file.text }), required: true }),
    hooks: slot.hooks({ settled }),
  },
  install: () => ({ flows: [] }),
});
const noop = handler({ name: "noop", inputSchema: z.object({ id: z.string() }), outputSchema: z.object({ id: z.string() }), execute: (input) => input });
// A plugin that fills the app's slots and declares one of its own, which another plugin can fill.
const usage = defineKit({
  name: "usage",
  requires: [myApp],
  slots: { meters: slot.keyed(z.object({ label: z.string() })) },
  contributes: () => ({ [myApp.slots.panels]: { usage: { entry: "./ui/usage.tsx" } }, [myApp.slots.hooks.settled]: [noop] }),
  install: () => ({ flows: [] }),
});

describe("listSlots", () => {
  it("lists every kit's slots, a plugin's own included, with how each is filled and what fills it", () => {
    const listed = listSlots([myApp(), usage()], { [myApp.slots.notes]: [{ text: "from the app" }] });
    expect(listed.map((each) => each.slot)).toEqual(["my-app.panels", "my-app.runners", "my-app.notes", "my-app.hooks", "usage.meters"]);
    const bySlot = Object.fromEntries(listed.map((each) => [each.slot, each]));

    expect(bySlot["my-app.panels"]).toMatchObject({ kit: "my-app", kind: "keyed", ui: true, required: false, files: null, points: null, complete: true, filled: { keys: ["usage"] } });
    // A fill that is code reads as any value in JSON Schema: said, so a plan reads the kit's source for it.
    expect(bySlot["my-app.runners"]).toMatchObject({ kind: "keyed", complete: false });
    expect(bySlot["my-app.notes"]).toMatchObject({ kind: "list", ui: false, required: true, files: "notes/*.md", filled: { entries: 1 } });
    expect(JSON.stringify(bySlot["my-app.notes"]!.schema)).toContain("The note.");
    // A hooks slot's fill is a block under one point's key: the keys are what a planner copies, not a schema.
    expect(bySlot["my-app.hooks"]).toMatchObject({ kind: "hooks", points: ["my-app.hooks.settled"], schema: null, complete: false, filled: { points: { "my-app.hooks.settled": 1 } } });
    expect(bySlot["usage.meters"]).toMatchObject({ kit: "usage", kind: "keyed", filled: { keys: [] } });
  });
});

describe("slotFills", () => {
  // Why: a host decides on a fill before it builds the app, so it must read what the app would.
  it("reads what the plugins and the app put in one slot, and nothing for a slot no kit declares", () => {
    expect(slotFills([myApp(), usage()], myApp.slots.panels)).toMatchObject({ usage: { entry: "./ui/usage.tsx" } });
    expect(slotFills([myApp()], myApp.slots.notes, { [myApp.slots.notes]: [{ text: "from the app" }] })).toEqual([{ text: "from the app" }]);
    expect(slotFills([myApp()], "usage.meters")).toBeUndefined();
  });
});
