import { describe, expect, it } from "vitest";
import { displayName, roleWord, showRoleLabel, titleCaseDisplay } from "../src/lib/roster";
import { rosterEntry } from "./scripted-server";

describe("contributor names in title case", () => {
  it("capitalizes each word for the Contributors section", () => {
    expect(titleCaseDisplay("researcher")).toBe("Researcher");
    expect(titleCaseDisplay("writer")).toBe("Writer");
    expect(titleCaseDisplay("note taker")).toBe("Note Taker");
    expect(titleCaseDisplay("Lead")).toBe("Lead");
  });
});

describe("the sidebar role label", () => {
  it("hides when the id's last segment is the same words as the display name", () => {
    expect(showRoleLabel(rosterEntry({ id: "teammates.researcher", name: "Researcher" }))).toBe(false);
    expect(showRoleLabel(rosterEntry({ id: "team.note-taker", name: "Note Taker" }))).toBe(false);
    expect(showRoleLabel(rosterEntry({ id: "team.writer", name: "writer" }))).toBe(false);
  });

  it("shows when the display name differs from the id's last segment", () => {
    const custom = rosterEntry({ id: "team.lead-writer", name: "Alex" });
    expect(showRoleLabel(custom)).toBe(true);
    expect(displayName(custom)).toBe("Alex");
    expect(roleWord(custom)).toBe("lead writer");
  });
});