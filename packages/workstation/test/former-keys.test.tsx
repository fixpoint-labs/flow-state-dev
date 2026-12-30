// @vitest-environment happy-dom
// What a browser remembered while the app was called Teammates (pins, theme, unread marks, drafts) must outlive the rename.
import { afterEach, describe, expect, it } from "vitest";
import { renameFormerKeys } from "../src/lib/former-keys";

afterEach(() => window.localStorage.clear());

describe("a browser's own choices", () => {
  it("carry over once, and never over a choice made since", () => {
    const storage = window.localStorage;
    storage.setItem("teammates.railPins", '["teammates.writer"]');
    storage.setItem("teammates:draft:s1", "half a line");
    storage.setItem("teammates.theme", "light");
    storage.setItem("workstation.theme", "dark");
    renameFormerKeys();
    // A pin names a worker by its stored id, which kept its name.
    expect(storage.getItem("workstation.railPins")).toBe('["teammates.writer"]');
    expect(storage.getItem("workstation:draft:s1")).toBe("half a line");
    expect(storage.getItem("workstation.theme")).toBe("dark");
    expect(Object.keys(storage).filter((key) => key.startsWith("teammates"))).toEqual([]);
  });
});
