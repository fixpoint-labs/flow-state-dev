// The Plugins screen says what each plugin adds to the rail. The fills view lists a slot's fills
// without the kit that gave them, so the start records each plugin's own `contributes` as it plans
// the kits: its sidebars and pages, and nothing it gives other slots.
import { describe, expect, it } from "vitest";
import { defineKit } from "@flow-state-dev/core";
import { listSlots } from "@flow-state-dev/app/host";
import { workstation } from "../kit.mts";
import { fillsUnderNewName } from "../server/former-fills.ts";
import { recordingAdds, type PluginAdds } from "../server/plugin-adds.ts";

const plugin = (host: string) =>
  defineKit({
    name: "decisions",
    requires: [{ kitName: host, slots: {} }],
    contributes: () => ({
      [`${host}.sidebars`]: { decisions: { title: "Decisions", icon: "scale", entry: "/list.tsx", opens: "decisions" } },
      [`${host}.pages`]: { decisions: { title: "Decision ledger", entry: "/page.tsx" } },
      [`${host}.panelTabs`]: { decision: { title: "Decision", entry: "/tab.tsx" } },
    }),
    install: () => ({ flows: [] }),
  })();

describe("what a plugin adds to the rail", () => {
  it("is recorded as the start plans the kits: its sidebars and pages, not its other fills, and the fills are unchanged", () => {
    const adds: PluginAdds = {};
    const recorded = listSlots([workstation(), recordingAdds(plugin("workstation"), "decisions", adds)], {});
    expect(adds).toEqual({
      decisions: [
        { kind: "sidebar", key: "decisions", title: "Decisions", icon: "scale" },
        { kind: "page", key: "decisions", title: "Decision ledger" },
      ],
    });
    expect(recorded).toEqual(listSlots([workstation(), plugin("workstation")], {}));
  });

  it("reads a plugin that names the app's old kit under the new one's slots", () => {
    const adds: PluginAdds = {};
    listSlots([workstation(), recordingAdds(fillsUnderNewName(plugin("teammates")), "decisions", adds)], {});
    expect(adds.decisions?.map((add) => add.kind)).toEqual(["sidebar", "page"]);
  });
});
