// FIX-3156 slice 2: which opened or dropped files are plugin packs, read once for every OS (macOS's
// open-file, argv and a second instance elsewhere, a drop onto the window), and that only a pack's
// name, never its path, goes on to the page.
import { mkdirSync, mkdtempSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it, vi } from "vitest";
import { willNavigate } from "../src/navigation";
import { isPack, packName, packOfDrop, packPath, packsInArgv, picked } from "../src/packs";

/** A filesystem where every path is a regular file: the name and the address decide. */
const aFile = vi.fn(() => ({ isFile: () => true }));

describe("a pack the OS hands the app", () => {
  it("is a file whose name ends in the pack extension", () => {
    expect(packsInArgv(["/Applications/Workstation.app/Contents/MacOS/Workstation", "--flag", "/home/u/standup-0.1.0.fsd-plugin", "/home/u/notes.tgz"], aFile)).toEqual(["/home/u/standup-0.1.0.fsd-plugin"]);
    expect(packsInArgv(["C:\\Program Files\\Workstation\\Workstation.exe", "C:\\Users\\u\\Downloads\\standup-0.1.0.fsd-plugin"], aFile)).toEqual(["C:\\Users\\u\\Downloads\\standup-0.1.0.fsd-plugin"]);
  });

  it("is a pack only by its name, whichever way it came: macOS's open-file is checked as argv is", () => {
    expect(isPack("/Users/u/Downloads/standup-0.1.0.fsd-plugin")).toBe(true);
    // The kit's check is case-sensitive, so this one is too: a file the kit would refuse is never offered.
    expect(isPack("/Users/u/Downloads/STANDUP-0.1.0.FSD-PLUGIN")).toBe(false);
    expect(isPack("/Users/u/Downloads/standup-0.1.0.Fsd-Plugin")).toBe(false);
    expect(isPack("/Users/u/Documents/notes.txt")).toBe(false);
    expect(isPack("/Users/u/Downloads/archive.tgz")).toBe(false);
  });

  it("is named to the page by its file name only", () => {
    expect(packName("/home/u/Downloads/standup-0.1.0.fsd-plugin")).toBe("standup-0.1.0.fsd-plugin");
    expect(packName("C:\\Users\\u\\standup-0.1.0.fsd-plugin")).toBe("standup-0.1.0.fsd-plugin");
  });
});

describe("a file dropped onto the window", () => {
  it("is a pack when the window would navigate to a pack file", () => {
    expect(packOfDrop("file:///home/u/standup-0.1.0.fsd-plugin", aFile)).toBe("/home/u/standup-0.1.0.fsd-plugin");
    expect(packOfDrop("file:///C:/Users/u/my%20pack-0.1.0.fsd-plugin", aFile)).toMatch(/my pack-0\.1\.0\.fsd-plugin$/);
  });

  it("is nothing for any other navigation", () => {
    expect(packOfDrop("file:///home/u/notes.tgz", aFile)).toBeUndefined();
    // D3: a pack is `.fsd-plugin` only; the old two-part name is no pack, as any other `.tgz`.
    expect(packOfDrop("file:///home/u/standup-0.1.0.fsd-plugin.tgz", aFile)).toBeUndefined();
    expect(packsInArgv(["/home/u/standup-0.1.0.fsd-plugin.tgz"], aFile)).toEqual([]);
    expect(packOfDrop("http://127.0.0.1:4100/standup-0.1.0.fsd-plugin", aFile)).toBeUndefined();
    expect(packOfDrop("not a url", aFile)).toBeUndefined();
  });

  // On Windows a file address with a host is a UNC path, and reading it (a stat is enough) connects
  // to that host over SMB. So a host is refused on every OS, before the address is made a path.
  it("is nothing, never a throw, and touches no file, for an address with a host or an encoded slash", () => {
    for (const url of ["file://evil.example/x.fsd-plugin", "file://server/share/x.fsd-plugin", "file:///home/u/a%2Fb.fsd-plugin"]) {
      const stat = vi.fn(() => ({ isFile: () => true }));
      expect(() => packOfDrop(url, stat)).not.toThrow();
      expect(packOfDrop(url, stat)).toBeUndefined();
      expect(stat).not.toHaveBeenCalled();
    }
  });
});

describe("the one door every pack comes through (argv, open-file, a drop, the picker)", () => {
  const dir = mkdtempSync(join(tmpdir(), "fsd-packs-"));
  afterAll(() => rmSync(dir, { recursive: true, force: true }));

  it("refuses a UNC path by its spelling, before any file is touched", () => {
    for (const path of ["\\\\attacker\\share\\x.fsd-plugin", "//attacker/share/x.fsd-plugin", "\\\\?\\C:\\x.fsd-plugin"]) {
      const stat = vi.fn(() => ({ isFile: () => true }));
      expect(packPath(path, stat)).toBeUndefined();
      expect(packsInArgv([path], stat)).toEqual([]);
      expect(stat).not.toHaveBeenCalled();
    }
  });

  it("takes only a regular file: a folder by a pack's name, or a path that isn't there, is no pack", () => {
    const file = join(dir, "standup-0.1.0.fsd-plugin");
    writeFileSync(file, "x");
    const folder = join(dir, "x.fsd-plugin");
    mkdirSync(folder);
    expect(packPath(file, statSync)).toBe(file);
    expect(packPath(folder, statSync)).toBeUndefined();
    expect(packPath(join(dir, "gone.fsd-plugin"), statSync)).toBeUndefined();
  });
});

describe("a navigation in the window", () => {
  const to = () => ({ allowed: vi.fn((url: string) => new URL(url).origin === "http://127.0.0.1:4100"), pack: vi.fn(), outside: vi.fn() });

  it("to a file is cancelled before it is read, every time; a pack goes on to be opened", () => {
    for (const url of ["file://evil.example/x.fsd-plugin", "file:///home/u/notes.txt", "file:///home/u/a%2Fb.fsd-plugin"]) {
      const event = { preventDefault: vi.fn() };
      const calls = to();
      expect(() => willNavigate(event, url, calls)).not.toThrow();
      expect(event.preventDefault).toHaveBeenCalledTimes(1);
      expect(calls.pack).not.toHaveBeenCalled();
    }
  });

  it("is cancelled when the address can't be read, never a throw that lets it through", () => {
    const event = { preventDefault: vi.fn() };
    const calls = to();
    expect(() => willNavigate(event, "not a url", calls)).not.toThrow();
    expect(event.preventDefault).toHaveBeenCalledTimes(1);
  });

  it("to the reported page goes on, and any other site opens outside", () => {
    const page = { preventDefault: vi.fn() };
    const calls = to();
    willNavigate(page, "http://127.0.0.1:4100/?screen=settings", calls);
    expect(page.preventDefault).not.toHaveBeenCalled();
    const away = { preventDefault: vi.fn() };
    willNavigate(away, "https://example.com/", calls);
    expect(away.preventDefault).toHaveBeenCalledTimes(1);
    expect(calls.outside).toHaveBeenCalledWith("https://example.com/");
  });
});

describe("a file chosen in Install Plugin…", () => {
  it("is opened when it is a pack, and otherwise the person is told why, never nothing", () => {
    expect(picked("/home/u/standup-0.1.0.fsd-plugin", aFile)).toEqual({ pack: "/home/u/standup-0.1.0.fsd-plugin" });
    expect(picked("/home/u/notes.tgz", aFile)).toEqual({ refusal: "notes.tgz isn't a plugin pack." });
    expect(picked("/home/u/x.fsd-plugin", vi.fn(() => ({ isFile: () => false })))).toEqual({ refusal: "x.fsd-plugin isn't a plugin pack." });
  });
});
