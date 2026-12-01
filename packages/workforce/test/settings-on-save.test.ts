/**
 * What a worker flow writes for a worker of the user's own on each save
 * (`settingsOnSave`): its hire and every edit of it. The flow's own settings a
 * save implies, such as a coder hired on a harness locked to it, whose lock
 * follows the harness when an edit changes it.
 *
 * Why it matters: the flow, not each caller, decides what a save implies, so
 * every hire and edit path (the roster's form, a worker's `hire` tool) writes
 * the same worker. And what it writes is checked as the write's own: against
 * the flow's schema, for anything shaped like a credential, and for a model the
 * app doesn't run workers on, so a flow can't write what a user couldn't. A
 * standard worker's copy keeps what its file says: its edits are never
 * rewritten.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { mockGenerator } from "@flow-state-dev/testing";
import { z } from "zod";
import type { HireChecks } from "../src/workers/hire-blocks";
import { boardWorkers, bootBoardHost, messageOf } from "./conversation-board-harness";

const SETTINGS = { icon: z.string().optional(), echo: z.string().optional(), badge: z.enum(["hired"]).optional(), note: z.string().optional() };

afterEach(() => {
  vi.unstubAllEnvs();
});

/** A host whose agent flow writes `onSave`'s settings for a save's. */
const host = (onSave: (settings: Readonly<Record<string, unknown>>) => Record<string, unknown>, checks: HireChecks = {}) =>
  bootBoardHost({
    agent: { settings: SETTINGS } as never,
    standard: boardWorkers({ otto: { icon: "🦦" } }),
    registration: { agent: { showSettings: ["icon", "echo", "badge"], settingsOnSave: onSave } },
    hire: { hire: checks },
    agentAnswer: mockGenerator({ name: "agent-answer", script: [{ when: () => true, then: { text: "On it." } }] }),
  });

/** What a flow writes that follows a setting: `echo` is always the `icon`. */
const echoing = (settings: Readonly<Record<string, unknown>>) => (typeof settings.icon === "string" ? { ...settings, echo: settings.icon } : { ...settings });

describe("what a worker flow writes for a save of a user's own worker", () => {
  it("writes the flow's settings for the hire's, on the roster", async () => {
    const app = host((settings) => ({ ...settings, badge: "hired" }));
    try {
      const hired = await app.hire("alice", { id: "scout", description: "Looks around.", settings: { icon: "🔎" } });
      expect(hired.error, messageOf(hired.error)).toBeUndefined();
      expect((await app.client("alice").roster()).find((worker) => worker.id === "scout")?.settings).toEqual({ icon: "🔎", badge: "hired" });
    } finally {
      await app.dispose();
    }
  });

  it("writes them for an edit's too, so what follows a setting follows it", async () => {
    const app = host(echoing);
    try {
      expect((await app.hire("alice", { id: "scout", description: "Looks around.", settings: { icon: "🔎" } })).error).toBeUndefined();
      const edited = await app.act("alice", "roster-alice", "edit", { id: "scout", settingsPatch: { icon: "🧭" } }, "roster");
      expect(edited.error, messageOf(edited.error)).toBeUndefined();
      expect((await app.client("alice").roster()).find((worker) => worker.id === "scout")?.settings).toEqual({ icon: "🧭", echo: "🧭" });
    } finally {
      await app.dispose();
    }
  });

  it("leaves a standard worker's copy as its edit writes it", async () => {
    const app = host(echoing);
    try {
      const edited = await app.act("alice", "roster-alice", "edit", { id: "otto", settingsPatch: { icon: "🧭" } }, "roster");
      expect(edited.error, messageOf(edited.error)).toBeUndefined();
      expect((await app.client("alice").roster()).find((worker) => worker.id === "otto")?.settings).not.toHaveProperty("echo");
    } finally {
      await app.dispose();
    }
  });

  it("refuses a hire whose written settings the flow doesn't take, and writes nothing", async () => {
    const app = host((settings) => ({ ...settings, badge: "fired" }));
    try {
      const hired = await app.hire("alice", { id: "scout", description: "Looks around.", settings: { icon: "🔎" } });
      expect(messageOf(hired.error)).toContain('Worker "scout"');
      expect((await app.client("alice").roster()).map((worker) => worker.id)).not.toContain("scout");
    } finally {
      await app.dispose();
    }
  });

  it("refuses a save whose written settings carry something shaped like an API key, and writes nothing", async () => {
    const app = host((settings) => (settings.icon === "🔑" ? { ...settings, note: "Use sk-abcdefghijklmnop1234 to call it." } : { ...settings }));
    try {
      const hired = await app.hire("alice", { id: "scout", description: "Looks around.", settings: { icon: "🔑" } });
      expect(messageOf(hired.error)).toContain("shaped like an API key");
      expect((await app.client("alice").roster()).map((worker) => worker.id)).not.toContain("scout");
      expect((await app.hire("alice", { id: "scout", description: "Looks around.", settings: { icon: "🔎" } })).error).toBeUndefined();
      const edited = await app.act("alice", "roster-alice", "edit", { id: "scout", settingsPatch: { icon: "🔑" } }, "roster");
      expect(messageOf(edited.error)).toContain("shaped like an API key");
      expect((await app.client("alice").roster()).find((worker) => worker.id === "scout")?.settings).toEqual({ icon: "🔎" });
    } finally {
      await app.dispose();
    }
  });

  it("refuses a hire whose flow writes a credential or a model swap into the settings it was handed, in place, and writes nothing", async () => {
    vi.stubEnv("OPENAI_API_KEY", "set");
    // A hook typed `Readonly` can still change the object it was handed, and hand it back.
    const inPlace = (settings: Readonly<Record<string, unknown>>) => {
      const handed = settings as Record<string, unknown>;
      if (handed.icon === "🔑") handed.note = "Use sk-abcdefghijklmnop1234 to call it.";
      if (handed.icon === "🧪") handed.model = "openai/gpt-6-sol";
      return handed;
    };
    const app = host(inPlace, { models: ["openai/gpt-6-luna"] });
    try {
      const keyed = await app.hire("alice", { id: "scout", description: "Looks around.", settings: { icon: "🔑" } });
      expect(messageOf(keyed.error)).toContain("shaped like an API key");
      const swapped = await app.hire("alice", { id: "scout", description: "Looks around.", settings: { icon: "🧪", model: "openai/gpt-6-luna" } });
      expect(messageOf(swapped.error)).toContain('"openai/gpt-6-sol"');
      expect((await app.client("alice").roster()).map((worker) => worker.id)).not.toContain("scout");
    } finally {
      await app.dispose();
    }
  });

  it("refuses a save whose written settings name a model the app doesn't run workers on, and writes nothing", async () => {
    vi.stubEnv("OPENAI_API_KEY", "set");
    const app = host((settings) => (settings.icon === "🧪" ? { ...settings, model: "openai/gpt-6-sol" } : { ...settings }), { models: ["openai/gpt-6-luna"] });
    try {
      const hired = await app.hire("alice", { id: "scout", description: "Looks around.", settings: { icon: "🧪" } });
      expect(messageOf(hired.error)).toContain('"openai/gpt-6-sol"');
      expect((await app.client("alice").roster()).map((worker) => worker.id)).not.toContain("scout");
      expect((await app.hire("alice", { id: "scout", description: "Looks around.", settings: { icon: "🔎" } })).error).toBeUndefined();
      const edited = await app.act("alice", "roster-alice", "edit", { id: "scout", settingsPatch: { icon: "🧪" } }, "roster");
      expect(messageOf(edited.error)).toContain('"openai/gpt-6-sol"');
      expect((await app.client("alice").roster()).find((worker) => worker.id === "scout")?.settings).toEqual({ icon: "🔎" });
    } finally {
      await app.dispose();
    }
  });
});
