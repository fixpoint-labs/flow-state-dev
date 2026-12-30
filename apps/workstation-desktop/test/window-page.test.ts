// A window opened again (macOS keeps the app with no window; the Dock opens one) shows where
// things stand, never a blank page (FIX-3156).
import { describe, expect, it } from "vitest";
import { pageOnOpen } from "../src/window-page";

describe("the page a window opens on", () => {
  it("is Workstation's page once the server is ready", () => {
    expect(pageOnOpen({ serverReady: true, folderSet: true })).toBe("workstation");
  });

  it("is the status page while a set-up team's server isn't ready", () => {
    expect(pageOnOpen({ serverReady: false, folderSet: true })).toBe("status.html");
  });

  it("is the first run while no team folder is set: a window closed mid-setup comes back to it", () => {
    expect(pageOnOpen({ serverReady: false, folderSet: false })).toBe("first-run.html");
  });
});
