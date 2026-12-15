// FIX-3156 slice 2: which opened or dropped files are plugin packs, read once for every OS (macOS's
// open-file, argv and a second instance elsewhere, a drop onto the window), and that only a pack's
// name, never its path, goes on to the page.
import { describe, expect, it } from "vitest";
import { isPack, packName, packOfDrop, packsInArgv } from "../src/packs";

describe("a pack the OS hands the app", () => {
  it("is a file whose name ends in the pack extension", () => {
    expect(packsInArgv(["/Applications/Teammates.app/Contents/MacOS/Teammates", "--flag", "/home/u/standup-0.1.0.fsd-plugin.tgz", "/home/u/notes.tgz"])).toEqual(["/home/u/standup-0.1.0.fsd-plugin.tgz"]);
    expect(packsInArgv(["C:\\Program Files\\Teammates\\Teammates.exe", "C:\\Users\\u\\Downloads\\standup-0.1.0.fsd-plugin.tgz"])).toEqual(["C:\\Users\\u\\Downloads\\standup-0.1.0.fsd-plugin.tgz"]);
  });

  it("is a pack only by its name, whichever way it came: macOS's open-file is checked as argv is", () => {
    expect(isPack("/Users/u/Downloads/standup-0.1.0.fsd-plugin.tgz")).toBe(true);
    expect(isPack("/Users/u/Downloads/STANDUP-0.1.0.FSD-PLUGIN.TGZ")).toBe(true);
    expect(isPack("/Users/u/Documents/notes.txt")).toBe(false);
    expect(isPack("/Users/u/Downloads/archive.tgz")).toBe(false);
  });

  it("is named to the page by its file name only", () => {
    expect(packName("/home/u/Downloads/standup-0.1.0.fsd-plugin.tgz")).toBe("standup-0.1.0.fsd-plugin.tgz");
    expect(packName("C:\\Users\\u\\standup-0.1.0.fsd-plugin.tgz")).toBe("standup-0.1.0.fsd-plugin.tgz");
  });
});

describe("a file dropped onto the window", () => {
  it("is a pack when the window would navigate to a pack file", () => {
    expect(packOfDrop("file:///home/u/standup-0.1.0.fsd-plugin.tgz")).toBe("/home/u/standup-0.1.0.fsd-plugin.tgz");
    expect(packOfDrop("file:///C:/Users/u/my%20pack-0.1.0.fsd-plugin.tgz")).toMatch(/my pack-0\.1\.0\.fsd-plugin\.tgz$/);
  });

  it("is nothing for any other navigation", () => {
    expect(packOfDrop("file:///home/u/notes.tgz")).toBeUndefined();
    expect(packOfDrop("http://127.0.0.1:4100/standup-0.1.0.fsd-plugin.tgz")).toBeUndefined();
    expect(packOfDrop("not a url")).toBeUndefined();
  });

  it("is nothing, never a throw, for a file address no local path names (a host, an encoded slash)", () => {
    for (const url of ["file://server/share/x.fsd-plugin.tgz", "file:///home/u/a%2Fb.fsd-plugin.tgz"]) {
      if (process.platform === "win32" && url.startsWith("file://server")) continue;
      expect(() => packOfDrop(url)).not.toThrow();
      expect(packOfDrop(url)).toBeUndefined();
    }
  });
});
