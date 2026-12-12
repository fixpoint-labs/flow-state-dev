/**
 * `skillFromFiles`: one skill from the files of its folder, as the shared walk
 * hands them over. Finding the files (links, unreadable entries, OS droppings)
 * is the walk's and tested there; this is the parse.
 */
import { describe, expect, it } from "vitest";
import { skillFromFiles, skillsFromFiles } from "../../src/skills/read-directory";

const manifest = (name: string, extra = "") => `---\nname: ${name}\ndescription: The ${name} skill.${extra}\n---\n\nDo ${name}.\n`;

describe("skillFromFiles", () => {
  it("builds the skill from its SKILL.md and carries every supporting file, by path", () => {
    const skill = skillFromFiles("review", [
      { path: "scripts/run.sh", content: "echo" },
      { path: "SKILL.md", content: manifest("review") },
      { path: "references/api.md", content: "api" },
    ]);
    expect(skill.name).toBe("review");
    expect(skill.skillMd).toBe(manifest("review"));
    expect(skill.files).toEqual([
      { path: "references/api.md", content: "api" },
      { path: "scripts/run.sh", content: "echo" },
    ]);
  });

  it("refuses a folder with no SKILL.md, naming it", () => {
    expect(() => skillFromFiles("review", [{ path: "notes.md", content: "x" }])).toThrow(/Missing SKILL\.md in "review\/"/);
  });

  it("refuses a manifest whose declared name does not match its folder", () => {
    expect(() => skillFromFiles("review", [{ path: "SKILL.md", content: manifest("other") }])).toThrow();
  });

  it("refuses a folder name that breaks the skill naming rule", () => {
    expect(() => skillFromFiles("Bad_Name", [{ path: "SKILL.md", content: manifest("Bad_Name") }])).toThrow();
  });

  it("groups a skills folder's files into its skills, passing over a loose file and naming one that does not build", () => {
    const { skills, errors } = skillsFromFiles([
      { path: "README.md", content: "not a skill" },
      { path: "review/SKILL.md", content: manifest("review") },
      { path: "review/notes.md", content: "notes" },
      { path: "broken/notes.md", content: "no manifest" },
    ]);
    expect(skills.map((skill) => [skill.name, (skill.files ?? []).map((file) => file.path)])).toEqual([["review", ["notes.md"]]]);
    expect(errors.map((entry) => [entry.name, entry.error.message])).toEqual([["broken", 'Missing SKILL.md in "broken/"']]);
  });
});
