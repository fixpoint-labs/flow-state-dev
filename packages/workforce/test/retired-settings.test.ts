/**
 * A setting a worker flow retired (`retiredSettings`, BP-034): a worker stored
 * while the flow still took it reads without it, and runs; a hire or an edit
 * that names it is refused, by name, with nothing written. FIX-2877 D3 retires
 * Workstation's per-teammate `harness` this way.
 *
 * The stored worker is written by a host whose flow still takes the setting,
 * then read by one on the same stores whose flow has retired it.
 */
import { describe, expect, it } from "vitest";
import { inMemoryStores } from "@flow-state-dev/engine";
import { mockGenerator } from "@flow-state-dev/testing";
import { z } from "zod";
import type { RetiredSetting } from "../src/workers/worker-flow";
import { bootBoardHost, messageOf } from "./conversation-board-harness";

const LOOKS = { icon: z.string().optional() };

/** A host over `stores`; `retired` is the agent flow before (`false`) or after (`true`) it retired `harness`. */
const host = (stores: ReturnType<typeof inMemoryStores>, retired: boolean, entry: string | RetiredSetting = "harness") =>
  bootBoardHost({
    stores,
    agent: { settings: retired ? LOOKS : { ...LOOKS, harness: z.string().optional() } } as never,
    registration: { agent: retired ? { showSettings: ["icon"], retiredSettings: [entry] } : { showSettings: ["icon", "harness"] } },
    agentAnswer: mockGenerator({ name: "agent-answer", script: [{ when: () => true, then: { text: "On it." } }] })
  });

/** A user's worker, hired with a harness before the flow retired it. */
async function storedBeforeRetirement() {
  const stores = inMemoryStores();
  const before = host(stores, false);
  try {
    const hired = await before.hire("alice", { id: "scout", description: "Looks around.", settings: { icon: "🔎", harness: "codex" } });
    expect(hired.error, messageOf(hired.error)).toBeUndefined();
    expect((await before.client("alice").roster()).find((worker) => worker.id === "scout")?.settings).toEqual({ icon: "🔎", harness: "codex" });
  } finally {
    await before.dispose();
  }
  return stores;
}

describe("a setting the agent flow retired", () => {
  it("a worker stored with it still runs, and its roster row has none", async () => {
    const after = host(await storedBeforeRetirement(), true);
    try {
      expect((await after.client("alice").roster()).find((worker) => worker.id === "scout")?.settings).toEqual({ icon: "🔎" });
      const conv = await after.create("alice", "agent", { state: { workerId: "scout" } });
      expect(conv.status, JSON.stringify(conv.body)).toBeLessThan(300);
      const turn = await after.act("alice", conv.body.session!.id, "respond", { message: "hello" }, "agent");
      expect(turn.error, messageOf(turn.error)).toBeUndefined();
    } finally {
      await after.dispose();
    }
  });

  it("an edit of that worker keeps it running and drops the setting from what is stored", async () => {
    const stores = await storedBeforeRetirement();
    const after = host(stores, true);
    try {
      const edited = await after.act("alice", "roster-alice", "edit", { id: "scout", settingsPatch: { icon: "🧭" } }, "roster");
      expect(edited.error, messageOf(edited.error)).toBeUndefined();
    } finally {
      await after.dispose();
    }
    // Read by a host that still takes it: the stored row no longer carries it.
    const before = host(stores, false);
    try {
      expect((await before.client("alice").roster()).find((worker) => worker.id === "scout")?.settings).toEqual({ icon: "🧭" });
    } finally {
      await before.dispose();
    }
  });

  it("a hire or an edit naming it is refused by name, and nothing is written", async () => {
    const after = host(await storedBeforeRetirement(), true);
    try {
      const hired = await after.hire("alice", { id: "scribe", description: "Writes.", settings: { harness: "cursor" } });
      expect(messageOf(hired.error)).toContain('Worker "scribe" sets "harness", which flow "agent" no longer takes. Leave it out. Nothing was written.');
      const edited = await after.act("alice", "roster-alice", "edit", { id: "scout", settingsPatch: { harness: "cursor" } }, "roster");
      expect(messageOf(edited.error)).toContain('Worker "scout" sets "harness", which flow "agent" no longer takes.');
      expect((await after.client("alice").roster()).map((worker) => worker.id)).not.toContain("scribe");
    } finally {
      await after.dispose();
    }
  });

  // Workstation retires only the models that name an account: every other model is still a setting.
  it("a setting retired for some of its values is refused for those alone", async () => {
    const after = bootBoardHost({
      stores: inMemoryStores(),
      agent: { settings: { harness: z.string().optional() } } as never,
      registration: { agent: { showSettings: ["harness"], retiredSettings: [{ name: "harness", drops: (value) => value === "codex" }] } },
      agentAnswer: mockGenerator({ name: "agent-answer", script: [{ when: () => true, then: { text: "On it." } }] })
    });
    try {
      const refused = await after.hire("alice", { id: "scribe", description: "Writes.", settings: { harness: "codex" } });
      expect(messageOf(refused.error)).toContain('sets "harness", which flow "agent" no longer takes');
      const hired = await after.hire("alice", { id: "scout", description: "Looks.", settings: { harness: "cursor" } });
      expect(hired.error, messageOf(hired.error)).toBeUndefined();
      expect((await after.client("alice").roster()).find((worker) => worker.id === "scout")?.settings).toEqual({ harness: "cursor" });
    } finally {
      await after.dispose();
    }
  });

  // A stored value that still says something is never dropped untold.
  it("a worker stored with a value its flow won't drop can't run, naming the setting, and one it drops still runs", async () => {
    const stores = await storedBeforeRetirement();
    const talk = async (drops: (value: unknown) => boolean) => {
      const after = host(stores, true, { name: "harness", drops });
      try {
        const conv = await after.create("alice", "agent", { state: { workerId: "scout" } });
        if (conv.body.session === undefined) return JSON.stringify(conv.body);
        const turn = await after.act("alice", conv.body.session.id, "respond", { message: "hello" }, "agent");
        return turn.error === undefined ? undefined : messageOf(turn.error);
      } catch (refused) {
        return messageOf(refused);
      } finally {
        await after.dispose();
      }
    };
    expect(await talk((value) => value === "codex")).toBeUndefined();
    expect(await talk((value) => value === "cursor")).toMatch(/Worker "scout" can't run: .*harness/);
  });
});
