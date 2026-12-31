/** What the kit and a type refuse before the app starts, and that a browser can import what's meant for it. */
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createFlowState, inMemoryStores } from "@flow-state-dev/engine";
import { findNodeBuiltinsFromEntry } from "@flow-state-dev/testing/bundle";
import { workforce } from "@flow-state-dev/workforce/kit";
import { describe, expect, it } from "vitest";
import { defineWorkItemType, workItems } from "../src/index";
import { bootApp, changeType } from "./harness";

const change = changeType({ current: () => ({}) });

describe("a work item type", () => {
  it.each(["", "Change", "pull_request", "pull request", "pull--request", "-pull", "a:b"])("refuses the name %j, which is part of every stored id", (name) => {
    expect(() => defineWorkItemType({ ...change, name })).toThrow(/lower-case words joined by dashes/);
  });
  it("refuses no outcomes, and one named `cancelled`", () => {
    expect(() => defineWorkItemType({ ...change, outcomes: [] as never })).toThrow(/no outcomes/);
    expect(() => defineWorkItemType({ ...change, outcomes: ["merged", "cancelled"] })).toThrow(/built in/);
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
