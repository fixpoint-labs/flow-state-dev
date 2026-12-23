// FIX-3176: one app's data root is named from its app name, which must not point outside data/.
import { join, relative } from "node:path";
import { describe, expect, it } from "vitest";
import { FLOW_STATE_DIR, PLUGIN_KIT_DIR, PLUGIN_MANIFEST, PLUGINS_DIR, flowStateDataPath } from "../src/flow-state-dir";

describe("flowStateDataPath", () => {
  it("names <root>/.flow-state/data/<app>", () => {
    expect(flowStateDataPath("/work", "my-app")).toBe(join("/work", ".flow-state", "data", "my-app"));
  });

  it.each(["../escape", "a/b", "My-App", ""])("refuses %j as an app name", (app) => {
    expect(() => flowStateDataPath("/work", app)).toThrow(/can't name an app's data folder/);
  });

  // A plugin sits at the same place under the user's `~/.flow-state/` as under a trusted folder's,
  // so one reader of `<scope>/.flow-state/plugins/<name>/` serves both scope kinds.
  it.each([
    ["user", "/home/person"],
    ["trusted folder", "/work/project"],
  ])("places a plugin's manifest and kit the same way under a %s scope", (_kind, root) => {
    const plugin = join(root, FLOW_STATE_DIR, PLUGINS_DIR, "demo");
    expect(relative(root, join(plugin, PLUGIN_MANIFEST))).toBe(join(".flow-state", "plugins", "demo", "package.json"));
    expect(relative(root, join(plugin, PLUGIN_KIT_DIR))).toBe(join(".flow-state", "plugins", "demo", "kit"));
  });
});
