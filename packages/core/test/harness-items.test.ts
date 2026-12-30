/**
 * The item scaffolding every harness emitter shares. What it protects is the
 * stream's shape across harnesses: a tool item settles under the id and index
 * it opened with (two items never share an index), a result with no call is
 * still a whole item, a call left open at the end is closed rather than shown
 * running forever, and an item nests where its owner says.
 */
import { describe, expect, it } from "vitest";
import {
  closeHarnessToolItems,
  emitHarnessError,
  HARNESS_ITEM_VISIBILITY,
  harnessItemBase,
  harnessItemFields,
  harnessItemProvenance,
  mintHarnessItemId,
  openHarnessToolItem,
  settleHarnessToolItem,
  type HarnessOpenTool,
} from "../src/harness";

type Emitted = { type: string; item: Record<string, any> };

function fakeCtx(identity?: Record<string, unknown>) {
  const emitted: Emitted[] = [];
  const ids = new Set<string>();
  const ctx = {
    _blockIdentity: identity,
    request: { identity: { id: "req_1" } },
    response: {
      emit: async (event: Emitted) => {
        emitted.push(event);
        if (event.item?.id !== undefined) ids.add(event.item.id);
      },
      getItemCount: () => ids.size,
    },
  } as unknown as Parameters<typeof harnessItemProvenance>[0];
  return { ctx, emitted };
}

describe("provenance and base fields", () => {
  it("reads the block's identity, falling back to the block name outside one", () => {
    expect(harnessItemProvenance(fakeCtx().ctx, "codex-agent")).toEqual({
      blockName: "codex-agent",
      blockInstanceId: "codex-agent",
      parentBlockInstanceId: undefined,
      phase: "main",
    });
    const { ctx } = fakeCtx({ blockName: "b", blockInstanceId: "b#1", parentBlockInstanceId: "p", phase: "post" });
    expect(harnessItemProvenance(ctx, "x")).toEqual({ blockName: "b", blockInstanceId: "b#1", parentBlockInstanceId: "p", phase: "post" });
  });

  it("mints a kind-prefixed id, unique per call", () => {
    expect(mintHarnessItemId("tool")).toMatch(/^item_tool_\d+_[0-9a-f]+$/);
    expect(mintHarnessItemId("msg")).not.toBe(mintHarnessItemId("msg"));
  });

  it("stamps the task and runtime owner, and an explicit owner replaces the runtime one", () => {
    const { ctx } = fakeCtx({ taskId: "t1", ownedBy: "outer" });
    const provenance = harnessItemProvenance(ctx, "a");
    expect(harnessItemFields(ctx, provenance)).toMatchObject({ requestId: "req_1", itemIndex: 0, taskId: "t1", ownedBy: "outer" });
    expect(harnessItemFields(ctx, provenance, "sub", 7)).toMatchObject({ itemIndex: 7, ownedBy: "sub" });
    expect(harnessItemBase(ctx, provenance, "msg").id).toMatch(/^item_msg_/);
  });
});

describe("tool items", () => {
  it("settles a call under the id and index it opened with, though items came between", async () => {
    const { ctx, emitted } = fakeCtx();
    const open = new Map<string, HarnessOpenTool>();
    const provenance = harnessItemProvenance(ctx, "agent");
    await openHarnessToolItem(ctx, open, { provenance, blockName: "agent", callId: "c1", name: "shell", arguments: "{}" });
    await emitHarnessError(ctx, provenance, { message: "between" });
    await settleHarnessToolItem(ctx, open, {
      provenance,
      blockName: "agent",
      callId: "c1",
      output: "ok",
      orphan: { name: "unused", arguments: "unused" },
    });

    const [added, , , done] = emitted;
    expect(added).toMatchObject({
      type: "item.added",
      item: { type: "tool_output", status: "in_progress", itemIndex: 0, output: null, itemVisibility: HARNESS_ITEM_VISIBILITY },
    });
    expect(done).toMatchObject({
      type: "item.done",
      item: {
        id: added!.item.id,
        itemIndex: 0,
        status: "completed",
        blockName: "shell",
        output: "ok",
        toolCall: { callId: "c1", name: "shell", arguments: "{}", generatorBlock: "agent" },
      },
    });
    expect(done!.item.error).toBeUndefined();
    expect(open.size).toBe(0);
  });

  it("emits a failed result with no call as a whole new item, its output as the error message", async () => {
    const { ctx, emitted } = fakeCtx();
    await settleHarnessToolItem(ctx, new Map(), {
      provenance: harnessItemProvenance(ctx, "agent"),
      blockName: "agent",
      callId: "c9",
      output: { code: 1 },
      isError: true,
      orphan: { name: "shell", arguments: "{\"cmd\":\"x\"}" },
    });
    expect(emitted.map((e) => e.type)).toEqual(["item.added", "item.done"]);
    expect(emitted[1]!.item).toMatchObject({
      status: "failed",
      blockName: "shell",
      toolCall: { name: "shell", arguments: "{\"cmd\":\"x\"}" },
      error: { message: '{"code":1}' },
    });
  });

  it("keeps the owner the open carried, and falls back to the given one only when it kept none", async () => {
    const { ctx, emitted } = fakeCtx();
    const open = new Map<string, HarnessOpenTool>();
    const provenance = harnessItemProvenance(ctx, "agent");
    await openHarnessToolItem(ctx, open, { provenance, blockName: "agent", callId: "c1", name: "t", arguments: "{}", ownedBy: "sub-1" });
    expect(open.get("c1")?.ownedBy).toBe("sub-1");
    await settleHarnessToolItem(ctx, open, { provenance, blockName: "agent", callId: "c1", output: 1, ownedBy: "other", orphan: { name: "t", arguments: "{}" } });
    expect(emitted.at(-1)!.item.ownedBy).toBe("sub-1");

    await openHarnessToolItem(ctx, open, { provenance, blockName: "agent", callId: "c2", name: "t", arguments: "{}" });
    expect("ownedBy" in open.get("c2")!).toBe(false);
    await settleHarnessToolItem(ctx, open, { provenance, blockName: "agent", callId: "c2", output: 1, ownedBy: "other", orphan: { name: "t", arguments: "{}" } });
    expect(emitted.at(-1)!.item.ownedBy).toBe("other");
  });

  it("closes every call still open at the end as incomplete, keeping its index", async () => {
    const { ctx, emitted } = fakeCtx();
    const open = new Map<string, HarnessOpenTool>();
    const provenance = harnessItemProvenance(ctx, "agent");
    await openHarnessToolItem(ctx, open, { provenance, blockName: "agent", callId: "c1", name: "a", arguments: "{}" });
    await openHarnessToolItem(ctx, open, { provenance, blockName: "agent", callId: "c2", name: "b", arguments: "{}" });
    await closeHarnessToolItems(ctx, open, "agent");
    expect(emitted.slice(2).map((e) => [e.type, e.item.status, e.item.itemIndex, e.item.output])).toEqual([
      ["item.done", "incomplete", 0, null],
      ["item.done", "incomplete", 1, null],
    ]);
    expect(open.size).toBe(0);
  });
});

describe("emitHarnessError", () => {
  it("is a failed error item, added then done, with a code only when one is given", async () => {
    const { ctx, emitted } = fakeCtx();
    const provenance = harnessItemProvenance(ctx, "agent");
    await emitHarnessError(ctx, provenance, { message: "boom", code: "E1", details: { a: 1 } });
    await emitHarnessError(ctx, provenance, { message: "bare", code: "" });
    expect(emitted.map((e) => e.type)).toEqual(["item.added", "item.done", "item.added", "item.done"]);
    expect(emitted[1]!.item).toMatchObject({ type: "error", status: "failed", message: "boom", code: "E1", details: { a: 1 } });
    expect("code" in emitted[3]!.item).toBe(false);
    expect("details" in emitted[3]!.item).toBe(false);
  });
});
