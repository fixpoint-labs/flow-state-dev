import { describe, expect, it } from "vitest";
import { displayName, roleLabel } from "../src/lib/roster";
import { rosterEntry } from "./scripted-server";

describe("the sidebar role label", () => {
  it("hides when the id's last segment is the same words as the display name", () => {
    expect(roleLabel(rosterEntry({ id: "teammates.researcher", name: "Researcher" }), "Team")).toBeUndefined();
    expect(roleLabel(rosterEntry({ id: "team.note-taker", name: "Note Taker" }), "Team")).toBeUndefined();
    expect(roleLabel(rosterEntry({ id: "team.writer", name: "Writer" }), "Team")).toBeUndefined();
  });

  it("shows when the display name differs from the id's last segment", () => {
    const custom = rosterEntry({ id: "team.lead-writer", name: "Alex" });
    expect(roleLabel(custom, "Team")).toBe("lead writer");
    expect(displayName(custom)).toBe("Alex");
  });

  it("doesn't repeat the heading it is under, nor the name once that is gone", () => {
    expect(roleLabel(rosterEntry({ id: "artifacts-maker", name: "Maker" }), "Artifacts")).toBeUndefined();
    expect(roleLabel(rosterEntry({ id: "field-crew-lead", name: "Head Surveyor" }), "Field Crew")).toBe("lead");
    // Under another heading its whole role stands.
    expect(roleLabel(rosterEntry({ id: "artifacts-maker", name: "Maker" }), "Sessions")).toBe("artifacts maker");
    // Words that only begin alike are not the heading's.
    expect(roleLabel(rosterEntry({ id: "artifactsmith", name: "Sam" }), "Artifacts")).toBe("artifactsmith");
  });
});
