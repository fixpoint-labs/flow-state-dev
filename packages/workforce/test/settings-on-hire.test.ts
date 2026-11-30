/**
 * What a hire on a worker flow writes for the settings it was given
 * (`settingsOnHire`): the flow's own settings a hire implies, such as a coder
 * hired on a harness locked to it.
 *
 * Why it matters: the flow, not each caller, decides what a hire implies, so
 * every hire path (the roster's form, a worker's `hire` tool) writes the same
 * worker. And what it writes is checked against the flow's schema like any
 * other settings, so it can't write what a hire couldn't.
 */
import { describe, expect, it } from "vitest";
import { mockGenerator } from "@flow-state-dev/testing";
import { z } from "zod";
import { bootBoardHost, messageOf } from "./conversation-board-harness";

const SETTINGS = { icon: z.string().optional(), badge: z.enum(["hired"]).optional() };

/** A host whose agent flow writes `onHire`'s settings for a hire's. */
const host = (onHire: (settings: Readonly<Record<string, unknown>>) => Record<string, unknown>) =>
  bootBoardHost({
    agent: { settings: SETTINGS } as never,
    registration: { agent: { showSettings: ["icon", "badge"], settingsOnHire: onHire } },
    agentAnswer: mockGenerator({ name: "agent-answer", script: [{ when: () => true, then: { text: "On it." } }] }),
  });

describe("what a hire on a worker flow writes for its settings", () => {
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
});
