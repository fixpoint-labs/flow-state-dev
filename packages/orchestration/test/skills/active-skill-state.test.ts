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
  it("reads the binding's selected field", () => {
    const state = { activeSkills: [entry("other")], selected: [entry("foo")] };
    expect(readActiveSkills(state, "selected")).toEqual([entry("foo")]);
    expect(readActiveSkills(state, "missing")).toEqual([]);
    expect(readActiveSkills({ selected: null }, "selected")).toEqual([]);
  });
  // Only an inline entry has its body injected, so a stored entry the schema
  // refuses (a retired fork/pattern mode, a malformed record) is abandoned on
  // read rather than trusted and rendered.
  it("drops stored entries that fail the active-skill schema, keeping the valid ones", () => {
    const stored = [
      { name: "retired-fork", mode: "fork", activatedAt: 1 },
      { name: "retired-pattern", mode: "pattern", activatedAt: 1 },
      { name: "no-mode", activatedAt: 1 },
      { name: "no-time", mode: "inline" },
      "not an object",
      null,
      entry("kept"),
    ];
    expect(readActiveSkills({ activeSkills: stored })).toEqual([entry("kept")]);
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
