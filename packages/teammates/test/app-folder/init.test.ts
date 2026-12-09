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
  it("makes a folder whose settings read, with its keys and data kept out of git", async () => {
    const dir = join(parent(), "my-team");
    await initAppFolder(dir, { keys: { OPENAI_API_KEY: "sk-test" } });
    expect(resolveSettings(dir, {}).name).toBe("My Team");
    expect(readEnvFile(dir)).toEqual({ OPENAI_API_KEY: "sk-test" });
    expect(readFileSync(join(dir, ".gitignore"), "utf8")).toMatch(/^\.teammates\/$/m);
    expect(readFileSync(join(dir, ".gitignore"), "utf8")).toMatch(/^\.env\.local$/m);
    expect(existsSync(join(dir, "kits"))).toBe(true);
  });

  // `npx @flow-state-dev/teammates init` installs nothing in the folder, so an unscoped `npx teammates`
  // would ask npm for another package.
  it("writes a README whose commands run without an install", async () => {
    const dir = join(parent(), "readme");
    await initAppFolder(dir);
    const readme = readFileSync(join(dir, "README.md"), "utf8");
    expect(readme).toContain("npx @flow-state-dev/teammates start");
    expect(readme).not.toMatch(/npx teammates/);
  });

  it("picks the model a given key reaches, so an Anthropic key alone starts a team that answers", async () => {
    const dir = join(parent(), "a");
    await initAppFolder(dir, { keys: { ANTHROPIC_API_KEY: "sk-ant" } });
    expect(resolveSettings(dir, {}).model).toBe("anthropic/claude-sonnet-5-5");
  });

  // `init --yes`, or a terminal where the key is already exported, is given no key: the one in the
  // environment is the one the team will answer with, so the model must be one that key reaches.
  it("picks the model a key already in the environment reaches when it is given none, and a given model over both", async () => {
    const dir = join(parent(), "env");
    await initAppFolder(dir, {}, { ANTHROPIC_API_KEY: "sk-ant" });
    expect(resolveSettings(dir, {}).model).toBe("anthropic/claude-sonnet-5-5");
    const chosen = join(parent(), "chosen");
    await initAppFolder(chosen, { model: "openai/gpt-6-luna" }, { ANTHROPIC_API_KEY: "sk-ant" });
    expect(resolveSettings(chosen, {}).model).toBe("openai/gpt-6-luna");
  });

  it("refuses a folder that already holds an app, and one with other files, writing nothing", async () => {
    const dir = join(parent(), "b");
    await initAppFolder(dir);
    await expect(initAppFolder(dir)).rejects.toThrow(InitRefusal);
    const other = join(parent(), "c");
    mkdirSync(other);
    writeFileSync(join(other, "notes.txt"), "mine");
    await expect(initAppFolder(other)).rejects.toThrow(/isn't empty/);
    expect(existsSync(join(other, "teammates.json"))).toBe(false);
  });

  // A pasted key often carries a trailing space; refusing it must leave no app folder behind, or
  // the next `init` refuses the folder as "already a Teammates app folder".
  it("refuses a key that won't read back before writing anything, so init can run again", async () => {
    const dir = join(parent(), "d");
    await expect(initAppFolder(dir, { keys: { OPENAI_API_KEY: "sk-pasted " } })).rejects.toThrow(/OPENAI_API_KEY/);
    expect(existsSync(dir)).toBe(false);
    await initAppFolder(dir, { keys: { OPENAI_API_KEY: "sk-pasted" } });
    expect(existsSync(join(dir, "teammates.json"))).toBe(true);
  });
});
