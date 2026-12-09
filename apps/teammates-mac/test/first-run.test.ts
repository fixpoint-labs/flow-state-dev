/**
 * The first run writes the app folder with Teammates' own functions, so it is the folder `init` and
 * the Settings screen make: the key in `.env.local` with the model that key answers on, a working
 * folder only when it is a git checkout (a refused one writes nothing, so the form can be sent again), and
 * the coding agent picked. Doctor's checks become the second step's rows.
 */
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { agentReadiness, applySetup, chooseHarness, needsFirstRun, otherProblems, setupChoices } from "../src/first-run.ts";

const roots: string[] = [];
afterEach(() => roots.splice(0).forEach((root) => rmSync(root, { recursive: true, force: true })));
function folder() {
  const root = mkdtempSync(join(tmpdir(), "teammates-mac-"));
  roots.push(root);
  return { root, appDir: join(root, "Teammates") };
}
const settings = (appDir: string) => JSON.parse(readFileSync(join(appDir, "teammates.json"), "utf8")) as Record<string, unknown>;

describe("the first run", () => {
  it("offers the model keys a team starts on and the three coding agents", () => {
    const choices = setupChoices();
    expect(choices.keys.map((k) => k.name)).toEqual(expect.arrayContaining(["OPENAI_API_KEY", "ANTHROPIC_API_KEY", "AI_GATEWAY_API_KEY"]));
    expect(choices.keys.find((k) => k.name === "OPENAI_API_KEY")?.label).toBe("OpenAI");
    expect(choices.harnesses).toEqual([
      { id: "claude-code", label: "Claude Code" },
      { id: "codex", label: "Codex" },
      { id: "cursor", label: "Cursor" },
    ]);
  });

  it("makes the folder with the key in .env.local and the model that key answers on", async () => {
    const { appDir } = folder();
    expect(needsFirstRun(appDir)).toBe(true);
    await applySetup(appDir, { key: { name: "ANTHROPIC_API_KEY", value: " sk-ant-test " } }, {});
    expect(needsFirstRun(appDir)).toBe(false);
    expect(readFileSync(join(appDir, ".env.local"), "utf8")).toMatch(/^ANTHROPIC_API_KEY=sk-ant-test$/m);
    expect(settings(appDir)).toMatchObject({ name: "Teammates", model: expect.stringMatching(/^anthropic\//) });
  });

  it("refuses a working folder that isn't a git checkout with nothing written, and takes it on the next try", async () => {
    const { root, appDir } = folder();
    const work = join(root, "work");
    mkdirSync(work);
    await expect(applySetup(appDir, { key: { name: "OPENAI_API_KEY", value: "sk-first-try" }, workdir: work }, {})).rejects.toThrow(/not a git checkout/);
    expect(existsSync(appDir)).toBe(false);
    execFileSync("git", ["init", "-q", work]);
    await applySetup(appDir, { key: { name: "OPENAI_API_KEY", value: "sk-second-try" }, workdir: work }, {});
    expect(settings(appDir).workdir).toBe(work);
    expect(readFileSync(join(appDir, ".env.local"), "utf8")).toMatch(/^OPENAI_API_KEY=sk-second-try$/m);
  });

  // Back from the coding-agent step and sent again: the folder exists by then, and the second answers win.
  it("takes the form sent again after the folder is made", async () => {
    const { root, appDir } = folder();
    await applySetup(appDir, { key: { name: "OPENAI_API_KEY", value: "sk-first" } }, {});
    const work = join(root, "work");
    execFileSync("git", ["init", "-q", work]);
    await applySetup(appDir, { key: { name: "ANTHROPIC_API_KEY", value: "sk-ant-second" }, workdir: work }, {});
    expect(settings(appDir)).toMatchObject({ workdir: work, model: expect.stringMatching(/^anthropic\//) });
    expect(readFileSync(join(appDir, ".env.local"), "utf8")).toMatch(/^ANTHROPIC_API_KEY=sk-ant-second$/m);
    // The form holds one key: the one sent again replaces the first, which would otherwise stay
    // in the file and keep answering for a provider the person backed away from.
    expect(readFileSync(join(appDir, ".env.local"), "utf8")).not.toMatch(/^OPENAI_API_KEY=/m);
  });

  it("saves the coding agent picked, and refuses one Teammates doesn't run", async () => {
    const { appDir } = folder();
    await applySetup(appDir, {}, {});
    await chooseHarness(appDir, "codex", {});
    expect(settings(appDir).harness).toBe("codex");
    await expect(chooseHarness(appDir, "notepad", {})).rejects.toThrow(/not a coding agent/);
  });

  it("turns doctor's checks into a row per coding agent, and keeps only the other problems", () => {
    const checks = [
      { name: "Node", status: "ok" as const, detail: "24.1.0" },
      { name: "Git", status: "fail" as const, detail: "git isn't installed", fix: "xcode-select --install" },
      { name: "Coding agent Claude Code", status: "ok" as const, detail: "ready (signed in)" },
      { name: "Coding agent Codex", status: "off" as const, detail: "not set up: Not logged in.", fix: "Run codex login" },
    ];
    expect(agentReadiness(checks)).toEqual([
      { id: "claude-code", label: "Claude Code", ready: true, detail: "ready (signed in)" },
      { id: "codex", label: "Codex", ready: false, detail: "not set up: Not logged in.", fix: "Run codex login" },
      { id: "cursor", label: "Cursor", ready: false, detail: "not checked" },
    ]);
    expect(otherProblems(checks).map((c) => c.name)).toEqual(["Git"]);
  });
});
