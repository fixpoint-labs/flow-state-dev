/**
 * An app folder's settings: what the file says, what a variable says over it, and a bad value
 * named by the key a person has to fix, in the file or in the variable.
 */
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { DEFAULT_MODEL, DEFAULT_PORT, resolveSettings, SettingsError, writeSettings } from "../../server/settings.ts";

const dirs: string[] = [];
afterEach(() => dirs.splice(0).forEach((d) => rmSync(d, { recursive: true, force: true })));
const folder = (settings?: unknown) => {
  const dir = mkdtempSync(join(tmpdir(), "teammates-settings-"));
  dirs.push(dir);
  if (settings !== undefined) writeFileSync(join(dir, "teammates.json"), JSON.stringify(settings));
  return dir;
};

describe("an app folder's settings", () => {
  it("starts on the defaults with no file at all, keeping its data in .teammates", () => {
    const dir = folder();
    const s = resolveSettings(dir, {});
    expect(s).toMatchObject({ model: DEFAULT_MODEL, models: [DEFAULT_MODEL], harness: "cursor", workdir: undefined, port: DEFAULT_PORT, user: "you", checks: [] });
    expect(s.dataDir).toBe(join(dir, ".teammates"));
  });

  it("reads a working folder against the app folder, so a relative path in the file means the same on any machine", () => {
    const dir = folder({ workdir: "../code" });
    expect(resolveSettings(dir, {}).workdir).toBe(join(dir, "..", "code"));
  });

  it("lets a variable win over the file, and says which settings a variable set", () => {
    const dir = folder({ model: "openai/a", port: 5000, checks: ["pnpm test"] });
    const s = resolveSettings(dir, { TEAMMATES_MODEL: "anthropic/b", TEAMMATES_CHECKS: "pnpm lint; pnpm test", TEAMMATES_PORT: "6000" });
    expect(s.model).toBe("anthropic/b");
    expect(s.checks).toEqual(["pnpm lint", "pnpm test"]);
    expect(s.port).toBe(6000);
    expect([...s.fromEnvironment].sort()).toEqual(["checks", "model", "port"]);
  });

  it("always lists the team's own model among the models a teammate may be given, once", () => {
    const dir = folder({ model: "openai/a", models: ["openai/b", "openai/a"] });
    expect(resolveSettings(dir, {}).models).toEqual(["openai/a", "openai/b"]);
  });

  it("refuses a misspelled setting by name instead of reading it as unset", () => {
    const dir = folder({ modle: "openai/a" });
    expect(() => resolveSettings(dir, {})).toThrow(/"modle" is not a setting/);
  });

  it("turns the built-in team off as one more kit in disabledKits, and refuses the old starterTeam switch by name", () => {
    expect(resolveSettings(folder({ disabledKits: ["starter"] }), {}).disabledKits).toEqual(["starter"]);
    expect(() => resolveSettings(folder({ starterTeam: false }), {})).toThrow(/"starterTeam" is not a setting/);
  });

  it("names the variable, not the file, when a variable holds the bad value", () => {
    const dir = folder({});
    const error = (() => {
      try {
        resolveSettings(dir, { TEAMMATES_HARNESS: "vim" });
      } catch (e) {
        return e as SettingsError;
      }
    })();
    expect(error).toBeInstanceOf(SettingsError);
    expect(error!.problems.join("\n")).toMatch(/^TEAMMATES_HARNESS:/);
  });

  // A coding run starts these with no shell: a line one can't run is refused when it is read, named where it was written.
  it("refuses a setup or check that isn't one command, naming the file's key or the variable", () => {
    const problems = (dir: string, env: NodeJS.ProcessEnv) => {
      try {
        resolveSettings(dir, env);
      } catch (e) {
        return (e as SettingsError).problems.join("\n");
      }
      return "";
    };
    // Each entry in the file is one command: a ";" in it is refused, not split into two.
    expect(problems(folder({ checks: ["pnpm test", "pnpm lint; pnpm build"] }), {})).toMatch(/^"checks\.1": .*shell operator/);
    expect(problems(folder({ setup: "pnpm install && pnpm build" }), {})).toMatch(/^"setup": .*shell operator/);
    expect(problems(folder({}), { TEAMMATES_SETUP: "pnpm install | tee log" })).toMatch(/^TEAMMATES_SETUP: .*shell operator/);
    expect(problems(folder({}), { TEAMMATES_CHECKS: "pnpm test; pnpm lint > out" })).toMatch(/^TEAMMATES_CHECKS: .*shell operator/);
  });

  it("refuses a file that isn't JSON, saying so", () => {
    const dir = folder();
    writeFileSync(join(dir, "teammates.json"), "{ model: ");
    expect(() => resolveSettings(dir, {})).toThrow(/it is not JSON/);
  });

  it("writes only valid settings, and what it writes reads back", async () => {
    const dir = folder();
    await writeSettings(dir, { model: "openai/x", checks: ["pnpm test"] });
    expect(resolveSettings(dir, {}).model).toBe("openai/x");
    await expect(writeSettings(dir, { port: 0 })).rejects.toThrow(SettingsError);
    expect(JSON.parse(readFileSync(join(dir, "teammates.json"), "utf8"))).toEqual({ model: "openai/x", checks: ["pnpm test"] });
  });
});
