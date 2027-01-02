/** What the kit and a type refuse before the app starts, and that a browser can import what's meant for it. */
import path from "node:path";
import { fileURLToPath } from "node:url";
import { handler } from "@flow-state-dev/core";
import { createFlowState, inMemoryStores } from "@flow-state-dev/engine";
import { findNodeBuiltinsFromEntry } from "@flow-state-dev/testing/bundle";
import { workforce } from "@flow-state-dev/workforce/kit";
import { describe, expect, it } from "vitest";
import { z } from "zod";
import { defineWorkItemType, workItems } from "../src/index";
import { bootApp, changeType } from "./harness";

const change = changeType({ current: () => ({}) });

describe("a work item type", () => {
  it.each(["", "Change", "pull_request", "pull request", "pull--request", "-pull", "a:b"])("refuses the name %j, which is part of every stored id", (name) => {
    expect(() => defineWorkItemType({ ...change, name })).toThrow(/lower-case words joined by dashes/);
  });
  it("refuses no outcomes, and one named `cancelled`", () => {
    expect(() => defineWorkItemType({ ...change, outcomes: [] as never })).toThrow(/no outcomes/);
    expect(() => defineWorkItemType({ ...change, outcomes: ["merged", "cancelled"] } as never)).toThrow(/built in/);
  });
  const act = handler({ name: "setup-act", inputSchema: z.any(), outputSchema: z.any(), execute: () => null });
  it.each([
    ["tools behind a function, which would hide what they store", { tools: () => [] }, /plain list/],
    ["a plan nobody writes", { plan: { judge: act } }, /no `act` to write it/],
    ["an empty list of milestones", { milestones: {} }, /leave them out/],
    ["a milestone under the plan's name", { milestones: { plan: { act } } }, /plan's own name/],
    ["a name that looks like a number, which would move it to the front", { milestones: { draft: { act }, 2: { act } } }, /"2" looks like a number/],
    ["a milestone that nothing does or checks", { milestones: { draft: {} } }, /neither an act nor a judge/],
    ["rounds with nothing to run again", { milestones: { draft: { judge: act, rounds: 2 } } }, /no act to run again/],
    ["no rounds", { milestones: { draft: { act, rounds: 0 } } }, /1 or more/],
    ["another word for what follows the rounds", { milestones: { draft: { act, afterRounds: "stop" } } }, /"ask", "moveOn" or a block/],
  ])("refuses %s", (_what, over, why) => {
    expect(() => defineWorkItemType({ ...change, ...over } as never)).toThrow(why);
  });
});

describe("the kit", () => {
  it("refuses to start without workforce", () => {
    expect(() => createFlowState({ kits: [workItems()], stores: { default: { primary: inMemoryStores() } } } as never)).toThrow(/workforce/);
  });
  it("refuses a type under another name", async () => {
    await expect(bootApp({ types: () => ({ request: change }) })).rejects.toThrow(/filled under "request"/);
  });
  it("refuses a type that didn't come from defineWorkItemType", async () => {
    await expect(bootApp({ types: () => ({ change: { ...change } }) })).rejects.toThrow(/defineWorkItemType/);
  });
  it("needs workforce by its own name, so an app can list the two in any order", () => {
    expect(workItems.requires).toContain(workforce);
  });
});

describe("@flow-state-dev/work-items/browser", () => {
  it("reaches no Node built-in, here or in a workspace package it imports", () => {
    const entry = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../src/browser.ts");
    expect(findNodeBuiltinsFromEntry(entry, { followWorkspacePackages: true })).toEqual([]);
  });
  it("is what a page imports to show an item and look again", async () => {
    const entry = await import("@flow-state-dev/work-items/browser");
    expect(entry.workItemView()).toEqual({ flow: "work-item", view: "item" });
    expect(typeof entry.lookAtWorkItem).toBe("function");
  });
});
