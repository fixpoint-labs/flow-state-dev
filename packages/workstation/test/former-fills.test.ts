// A plugin written while the app was called Teammates requires the `teammates` kit and fills `teammates.<slot>`.
// It must install unchanged: a kit that requires one nobody installs keeps the whole app from starting.
import { describe, expect, it } from "vitest";
import { defineKit } from "@flow-state-dev/core";
import { listSlots } from "@flow-state-dev/app/host";
import { workstation } from "../kit.mts";
import { fillsUnderNewName } from "../server/former-fills.ts";

const plugin = (host: string) =>
  defineKit({
    name: "decisions",
    requires: [{ kitName: host, slots: {} }],
    contributes: ({ hasSlot }) => ({
      [`${host}.panelTabs`]: { decisions: { title: "Decisions", entry: "/tab.tsx" } },
      ...(hasSlot(`${host}.sheets`) ? { [`${host}.sheets`]: { decision: { title: "Decision", entry: "/sheet.tsx" } } } : {}),
    }),
    install: () => ({ flows: [] }),
  })();

const filled = (kit: ReturnType<typeof plugin>) => listSlots([workstation(), kit], {}).filter((slot) => JSON.stringify(slot).includes("decisions"));

describe("a plugin that names the app's old kit", () => {
  it("fills the same slots as one that names the new kit, and is still named as who filled them", () => {
    expect(() => filled(plugin("teammates"))).toThrow(/requires kit "teammates"/);
    const slots = filled(fillsUnderNewName(plugin("teammates")));
    expect(slots.length).toBeGreaterThan(0);
    expect(slots).toEqual(filled(plugin("workstation")));
  });

  it("leaves a plugin that names the new kit alone", () => {
    const kit = plugin("workstation");
    expect(fillsUnderNewName(kit)).toBe(kit);
  });
});
