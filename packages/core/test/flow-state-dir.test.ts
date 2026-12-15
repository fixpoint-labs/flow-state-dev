// FIX-3176: one app's data root is named from its app name, which must not point outside data/.
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { flowStateDataPath } from "../src/flow-state-dir";

describe("flowStateDataPath", () => {
  it("names <root>/.flow-state/data/<app>", () => {
    expect(flowStateDataPath("/work", "my-app")).toBe(join("/work", ".flow-state", "data", "my-app"));
  });

  it.each(["../escape", "a/b", "My-App", ""])("refuses %j as an app name", (app) => {
    expect(() => flowStateDataPath("/work", app)).toThrow(/can't name an app's data folder/);
  });
});
