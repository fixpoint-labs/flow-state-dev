// What the app keeps between launches: the team folder, and the ports its page was served on, which
// is what lets the page's own choices (pins, order, theme) outlive a relaunch.
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { memoryIn, rememberedFolder, rememberFolder, rememberPort } from "../src/memory";

let dir: string;
let file: string;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "workstation-memory-"));
  file = join(dir, "app-data", "desktop.json");
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

describe("desktop.json", () => {
  it("keeps the first port first, so a launch that had to use another goes back to it", () => {
    rememberFolder(file, "/team");
    rememberPort(file, "/team", 5001);
    rememberPort(file, "/team", 5002);
    rememberPort(file, "/team", 5001);
    expect(memoryIn(file)).toEqual({ folder: "/team", ports: [5001, 5002] });
  });

  it("drops the ports of another folder, whose page's choices are not this one's", () => {
    rememberPort(file, "/team", 5001);
    rememberFolder(file, "/other");
    expect(memoryIn(file)).toEqual({ folder: "/other", ports: [] });
  });

  it("reads the file an earlier version wrote, and a broken one as nothing kept", () => {
    writeFileSync(join(dir, "old.json"), JSON.stringify({ folder: "/team" }));
    writeFileSync(join(dir, "broken.json"), "{");
    expect(memoryIn(join(dir, "old.json"))).toEqual({ folder: "/team", ports: [] });
    expect(memoryIn(join(dir, "broken.json"))).toEqual({ ports: [] });
    expect(memoryIn(join(dir, "none.json"))).toEqual({ ports: [] });
  });
});

describe("the folder opened last", () => {
  const account = () => join(dir, "Application Support");
  beforeEach(() => {
    mkdirSync(join(account(), "Teammates"), { recursive: true });
    writeFileSync(join(account(), "Teammates", "desktop.json"), JSON.stringify({ folder: "/real-team" }));
  });

  it("is the one kept under the app's old name, until the app keeps one of its own", () => {
    const userData = join(account(), "Workstation");
    expect(rememberedFolder(userData)).toBe("/real-team");
    rememberFolder(join(userData, "desktop.json"), "/team");
    expect(rememberedFolder(userData)).toBe("/team");
  });

  // A check that starts the app on a fresh data folder must not open, and write in, the person's own team.
  it("is none for an app started on a data folder elsewhere, whatever the account holds", () => {
    expect(rememberedFolder(join(dir, "fresh-home", "app-data"))).toBeUndefined();
  });
});
