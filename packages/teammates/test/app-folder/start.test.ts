/**
 * `teammates start`, as a person runs it: the command supervises the server, which reads
 * `.env.local` itself, so a key from the file is the file's (the Settings screen can change it)
 * and not one the environment set. Restart from the page starts the server again; a restart that
 * fails after a change is undone once (the new kit turned off), and the server comes back with the
 * failure kept for the Settings screen.
 */
import { spawn, type ChildProcess } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { createClient } from "@flow-state-dev/client";
import { afterEach, describe, expect, it } from "vitest";
import { adminSettingsView, ADMIN_FLOW } from "../../src/lib/admin-ref.ts";
import { initAppFolder } from "../../server/init.ts";
import { createKit } from "../../server/kits/share.ts";
import { readSettings } from "../../server/settings.ts";

const BIN = fileURLToPath(new URL("../../cli/bin.ts", import.meta.url));
const cleanups: Array<() => Promise<void> | void> = [];
afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
});

/** `teammates start` on `appDir`, and its output so far. */
function start(appDir: string): { child: ChildProcess; output: () => string; until: (pattern: RegExp, count?: number) => Promise<RegExpMatchArray> } {
  let log = "";
  const env: NodeJS.ProcessEnv = { PATH: process.env.PATH, HOME: process.env.HOME, NO_COLOR: "1" };
  const child = spawn(process.execPath, ["--import", "tsx", BIN, "start", appDir, "--port", "0", "--no-open"], { env, stdio: ["ignore", "pipe", "pipe"] });
  child.stdout!.on("data", (chunk: Buffer) => (log += chunk.toString()));
  child.stderr!.on("data", (chunk: Buffer) => (log += chunk.toString()));
  cleanups.push(
    () =>
      new Promise<void>((resolve) => {
        if (child.exitCode !== null) return resolve();
        child.once("exit", () => resolve());
        child.kill("SIGTERM");
      }),
  );
  const until = async (pattern: RegExp, count = 1) => {
    const deadline = Date.now() + 90_000;
    for (;;) {
      const all = [...log.matchAll(new RegExp(pattern.source, `${pattern.flags.replace("g", "")}g`))];
      if (all.length >= count) return all[count - 1]!;
      if (child.exitCode !== null) throw new Error(`teammates start exited ${child.exitCode} before ${pattern}:\n${log}`);
      if (Date.now() > deadline) throw new Error(`no ${pattern} in:\n${log}`);
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
  };
  return { child, output: () => log, until };
}

describe("teammates start", () => {
  it("takes keys from .env.local as the file's, and undoes a restart that fails after a change", async () => {
    const root = mkdtempSync(join(tmpdir(), "teammates-start-"));
    cleanups.push(() => rmSync(root, { recursive: true, force: true }));
    const appDir = join(root, "app");
    initAppFolder(appDir);
    writeFileSync(join(appDir, ".env.local"), "OPENAI_API_KEY=sk-from-file\n");
    const run = start(appDir);
    const url = (await run.until(/running at (http:\S+)/))[1]!;

    const client = createClient({ userId: readSettings(appDir).user ?? "you", baseUrl: url.replace(/\/$/, "") });
    const settings = (await client.view(adminSettingsView)).value!;
    expect(settings.keys.find((k) => k.name === "OPENAI_API_KEY")?.from).toBe("file");
    expect(settings.canRestart).toBe(true);

    // A kit whose code throws, then Restart, as the Settings screen asks for it.
    createKit(appDir, "broken");
    writeFileSync(join(appDir, "kits", "broken", "kit.ts"), 'throw new Error("broken on purpose");\n');
    const flow = client.flow(ADMIN_FLOW);
    const { id: sessionId } = await flow.createSession();
    await (await flow.send("restart" as never, {} as never, { sessionId })).result();

    await run.until(/The change stopped Teammates from starting/);
    const again = (await run.until(/Restarted at (http:\S+)/))[1]!;
    expect(run.output()).toContain("broken on purpose");
    expect(readSettings(appDir).disabledKits).toEqual(["broken"]);

    const back = createClient({ userId: readSettings(appDir).user ?? "you", baseUrl: again.replace(/\/$/, "") });
    const after = (await back.view(adminSettingsView)).value!;
    expect(after.lastFailure).toMatchObject({ disabledKits: ["broken"], message: expect.stringContaining("broken on purpose") });
  }, 180_000);
});
