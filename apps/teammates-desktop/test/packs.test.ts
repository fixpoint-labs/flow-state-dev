// FIX-3156 slice 2: which opened or dropped files are plugin packs, read once for every OS (macOS's
// open-file, argv and a second instance elsewhere, a drop onto the window), and that only a pack's
// name, never its path, goes on to the page.
import { describe, expect, it } from "vitest";
import { packName, packOfDrop, packsInArgv } from "../src/packs";

describe("a pack the OS hands the app", () => {
  it("is a file whose name ends in the pack extension", () => {
    expect(packsInArgv(["/Applications/Teammates.app/Contents/MacOS/Teammates", "--flag", "/home/u/standup-0.1.0.fsd-plugin", "/home/u/notes.tgz"])).toEqual(["/home/u/standup-0.1.0.fsd-plugin"]);
    expect(packsInArgv(["C:\\Program Files\\Teammates\\Teammates.exe", "C:\\Users\\u\\Downloads\\standup-0.1.0.fsd-plugin"])).toEqual(["C:\\Users\\u\\Downloads\\standup-0.1.0.fsd-plugin"]);
  });

  it("is named to the page by its file name only", () => {
    expect(packName("/home/u/Downloads/standup-0.1.0.fsd-plugin")).toBe("standup-0.1.0.fsd-plugin");
    expect(packName("C:\\Users\\u\\standup-0.1.0.fsd-plugin")).toBe("standup-0.1.0.fsd-plugin");
  });
});

describe("a file dropped onto the window", () => {
  it("is a pack when the window would navigate to a pack file", () => {
    expect(packOfDrop("file:///home/u/standup-0.1.0.fsd-plugin")).toBe("/home/u/standup-0.1.0.fsd-plugin");
    expect(packOfDrop("file:///C:/Users/u/my%20pack-0.1.0.fsd-plugin")).toMatch(/my pack-0\.1\.0\.fsd-plugin$/);
  });

  it("is nothing for any other navigation", () => {
    expect(packOfDrop("file:///home/u/notes.tgz")).toBeUndefined();
    // D3: a pack is `.fsd-plugin` only; the old two-part name is no pack, as any other `.tgz`.
    expect(packOfDrop("file:///home/u/standup-0.1.0.fsd-plugin.tgz")).toBeUndefined();
    expect(packsInArgv(["/home/u/standup-0.1.0.fsd-plugin.tgz"])).toEqual([]);
    expect(packOfDrop("http://127.0.0.1:4100/standup-0.1.0.fsd-plugin")).toBeUndefined();
    expect(packOfDrop("not a url")).toBeUndefined();
  });

  it("is nothing, never a throw, for a file address no local path names (a host, an encoded slash)", () => {
    for (const url of ["file://server/share/x.fsd-plugin", "file:///home/u/a%2Fb.fsd-plugin"]) {
      if (process.platform === "win32" && url.startsWith("file://server")) continue;
      expect(() => packOfDrop(url)).not.toThrow();
      expect(packOfDrop(url)).toBeUndefined();
    }
  });
});
