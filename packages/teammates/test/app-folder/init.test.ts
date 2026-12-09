/** `teammates init`: a folder that starts, and one it won't overwrite. */
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { readEnvFile } from "../../server/env-file.ts";
import { initAppFolder, InitRefusal } from "../../server/init.ts";
import { resolveSettings } from "../../server/settings.ts";

const dirs: string[] = [];
afterEach(() => dirs.splice(0).forEach((d) => rmSync(d, { recursive: true, force: true })));
const parent = () => {
  const dir = mkdtempSync(join(tmpdir(), "teammates-init-"));
  dirs.push(dir);
  return dir;
};

describe("teammates init", () => {
  it("makes a folder whose settings read, with its keys and data kept out of git", () => {
    const dir = join(parent(), "my-team");
    initAppFolder(dir, { keys: { OPENAI_API_KEY: "sk-test" } });
    expect(resolveSettings(dir, {}).name).toBe("My Team");
    expect(readEnvFile(dir)).toEqual({ OPENAI_API_KEY: "sk-test" });
    expect(readFileSync(join(dir, ".gitignore"), "utf8")).toMatch(/^\.teammates\/$/m);
    expect(readFileSync(join(dir, ".gitignore"), "utf8")).toMatch(/^\.env\.local$/m);
    expect(existsSync(join(dir, "kits"))).toBe(true);
  });

  it("picks the model a given key reaches, so an Anthropic key alone starts a team that answers", () => {
    const dir = join(parent(), "a");
    initAppFolder(dir, { keys: { ANTHROPIC_API_KEY: "sk-ant" } });
    expect(resolveSettings(dir, {}).model).toBe("anthropic/claude-sonnet-5-5");
  });

  it("refuses a folder that already holds an app, and one with other files, writing nothing", () => {
    const dir = join(parent(), "b");
    initAppFolder(dir);
    expect(() => initAppFolder(dir)).toThrow(InitRefusal);
    const other = join(parent(), "c");
    mkdirSync(other);
    writeFileSync(join(other, "notes.txt"), "mine");
    expect(() => initAppFolder(other)).toThrow(/isn't empty/);
    expect(existsSync(join(other, "teammates.json"))).toBe(false);
  });
});
