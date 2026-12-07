import { describe, expect, it } from "vitest";
import {
  pushActiveSkill,
  readActiveSkills,
  type ActiveSkillEntry,
} from "../../src/skills/active-skill-state";

const entry = (
  name: string,
  mode: "inline" = "inline",
  input?: string,
): ActiveSkillEntry => ({
  name,
  mode,
  input,
  activatedAt: 1,
});

describe("readActiveSkills", () => {
  it("returns [] for missing/invalid state", () => {
    expect(readActiveSkills(null)).toEqual([]);
    expect(readActiveSkills({})).toEqual([]);
    expect(readActiveSkills({ activeSkills: "not an array" })).toEqual([]);
  });
  it("preserves stored entries in the binding's selected field", () => {
    const stored = [{ name: "", mode: "fork" }, { name: "legacy" }];
    const state = { activeSkills: [entry("other")], selected: stored };
    expect(readActiveSkills(state, "selected")).toBe(stored);
    expect(readActiveSkills(state, "missing")).toEqual([]);
    expect(readActiveSkills({ selected: null }, "selected")).toEqual([]);
  });
  it("returns the array when present", () => {
    expect(readActiveSkills({ activeSkills: [entry("foo")] })).toEqual([
      entry("foo"),
    ]);
  });
});

describe("pushActiveSkill", () => {
  it("appends a new entry", () => {
    const out = pushActiveSkill([], entry("foo"));
    expect(out).toEqual([entry("foo")]);
  });
  it("replaces existing entry with same name+mode", () => {
    const initial = [entry("foo", "inline", "old")];
    const out = pushActiveSkill(initial, entry("foo", "inline", "new"));
    expect(out).toHaveLength(1);
    expect(out[0]!.input).toBe("new");
  });
});
