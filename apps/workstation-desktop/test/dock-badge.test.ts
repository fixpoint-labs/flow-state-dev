// The Dock badge mirrors the tab title's count, so a teammate waiting on you shows on the Dock
// with the window behind others, and the badge goes away with the count.
import { describe, expect, it } from "vitest";
import { badgeCount } from "../src/dock-badge";

describe("the Dock badge", () => {
  it("is the count the page puts in its title", () => {
    expect(badgeCount("(3) Workstation")).toBe(3);
    expect(badgeCount("(12) Workstation")).toBe(12);
  });

  it("is cleared by a title with no count: nothing waiting, or one of the app's own pages", () => {
    expect(badgeCount("Workstation")).toBe(0);
    expect(badgeCount("Workstation (2)")).toBe(0);
    expect(badgeCount("")).toBe(0);
  });
});
