/** `teammates doctor` reads the app folder the way `teammates start` runs it. */
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { checkAppFolder } from "../../server/doctor.ts";
import { initAppFolder } from "../../server/init.ts";
import { writeKit } from "../kits/fixture.ts";

const dirs: string[] = [];
const saved = { ...process.env };
afterEach(() => {
  dirs.splice(0).forEach((d) => rmSync(d, { recursive: true, force: true }));
  for (const key of Object.keys(process.env)) if (!(key in saved)) delete process.env[key];
  Object.assign(process.env, saved);
});

describe("teammates doctor", () => {
  // A key kept in the folder's `.env.local` is what `start` gives the coding agents, so doctor must
  // not call an agent with that key unready: the person would go and sign in for nothing.
  it("finds a coding agent's key in the folder's .env.local, as start does", async () => {
    const dir = join(mkdtempSync(join(tmpdir(), "teammates-doctor-")), "app");
    dirs.push(dir);
    delete process.env.CODEX_API_KEY;
    await initAppFolder(dir, {});
    writeFileSync(join(dir, ".env.local"), "CODEX_API_KEY=key-from-the-folder\n", { flag: "a" });

    const checks = await checkAppFolder(dir);

    expect(checks.find((c) => c.name === "Coding agent Codex")).toMatchObject({ status: "ok", detail: expect.stringMatching(/^ready \(API key\)/) });
  }, 60_000);

  it("keeps a variable already set over the folder's value", async () => {
    const dir = join(mkdtempSync(join(tmpdir(), "teammates-doctor-")), "app");
    dirs.push(dir);
    await initAppFolder(dir, {});
    writeFileSync(join(dir, ".env.local"), "GITHUB_TOKEN=from-the-folder\n", { flag: "a" });
    const env: NodeJS.ProcessEnv = { GITHUB_TOKEN: "from-the-environment" };

    await checkAppFolder(dir, env);

    expect(env.GITHUB_TOKEN).toBe("from-the-environment");
  }, 60_000);

  // `start` refuses an app whose kits bring no team, so doctor saying "ok" there sends the person to
  // a start that fails. A tools-only kit is a kit, but not a team.
  it("fails Kits when the starter team is off and no kit brings a team, as start refuses it", async () => {
    const dir = join(mkdtempSync(join(tmpdir(), "teammates-doctor-")), "app");
    dirs.push(dir);
    await initAppFolder(dir, {});
    writeFileSync(join(dir, "teammates.json"), JSON.stringify({ disabledKits: ["starter"] }));
    writeKit(dir, "tools-only", { "kit.ts": "export default {};\n" });

    const checks = await checkAppFolder(dir, {});

    expect(checks.find((c) => c.name === "Kits")).toMatchObject({ status: "fail", detail: expect.stringMatching(/no kit in kits\/ has a workforce\/ folder/) });
  }, 60_000);
});
