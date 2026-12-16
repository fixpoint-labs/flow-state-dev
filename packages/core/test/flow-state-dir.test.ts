// FIX-3176: one app's data root is named from its app name, which must not point outside data/.
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { FLOW_STATE_DIR, PLUGIN_KIT_DIR, PLUGIN_MANIFEST, PLUGINS_DIR, flowStateDataPath } from "../src/flow-state-dir";

describe("flowStateDataPath", () => {
  it("names <root>/.flow-state/data/<app>", () => {
    expect(flowStateDataPath("/work", "my-app")).toBe(join("/work", ".flow-state", "data", "my-app"));
  });

  it.each(["../escape", "a/b", "My-App", ""])("refuses %j as an app name", (app) => {
    expect(() => flowStateDataPath("/work", app)).toThrow(/can't name an app's data folder/);
  });
});

describe("plugin layout in a scope", () => {
  it("resolves a plugin's manifest and kit under <scope>/.flow-state/plugins/<name>/, apart from data/", () => {
    const pluginRoot = join("/work", FLOW_STATE_DIR, PLUGINS_DIR, "my-plugin");
    expect(pluginRoot).toBe(join("/work", ".flow-state", "plugins", "my-plugin"));
    expect(join(pluginRoot, PLUGIN_MANIFEST)).toBe(join(pluginRoot, "plugin.json"));
    expect(join(pluginRoot, PLUGIN_KIT_DIR)).toBe(join(pluginRoot, "kit"));
    expect(pluginRoot.startsWith(flowStateDataPath("/work", "my-plugin"))).toBe(false);
  });
});
