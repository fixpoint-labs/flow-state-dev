// FIX-3156: trust's one question, put in a launcher's window. A desktop window starts `init` with
// the launcher channel; `init` sends the question, with the lines it said before it, and grants
// trust only on the answer it gets back. Nothing else grants trust (`confirmTrust` still does).
import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it, vi } from "vitest";
import { FLOW_STATE_DIR, SETTINGS_FILE } from "@flow-state-dev/core/flow-state-dir";
import { LAUNCHER_ENV, type LauncherEvent } from "../src/host/server/restart-parent";
import { resolveTrust } from "../src/trust";
import { useSandbox } from "./helpers";

vi.setConfig({ testTimeout: 30_000 });

const FIXTURE = fileURLToPath(new URL("./fixtures/launcher-init.mjs", import.meta.url));
const box = useSandbox();

/** Run the fixture's `init`; `answer` decides what the launcher does with each question. */
async function init(answer: (event: Extract<LauncherEvent, { event: "ask" }>) => "yes" | "no" | "close", launcher = true, closeAtOnce = false) {
  const folder = join(box.home, "Notes");
  const env: NodeJS.ProcessEnv = { ...process.env, HOME: box.home, FIXTURE_FOLDER: folder, FIXTURE_DEFAULT_FOLDER: folder };
  if (launcher) env[LAUNCHER_ENV] = "ipc";
  else delete env[LAUNCHER_ENV];
  const child = spawn(process.execPath, ["--import", "tsx", FIXTURE], { cwd: fileURLToPath(new URL("..", import.meta.url)), env, stdio: ["ignore", "pipe", "pipe", "ipc"] });
  const asked: Extract<LauncherEvent, { event: "ask" }>[] = [];
  let out = "";
  child.stdout!.on("data", (chunk) => (out += String(chunk)));
  child.stderr!.on("data", (chunk) => (out += String(chunk)));
  child.on("message", (message) => {
    const event = (message as { fsdevLauncher?: LauncherEvent }).fsdevLauncher;
    if (event?.event !== "ask") return;
    asked.push(event);
    const reply = answer(event);
    if (reply === "close") child.disconnect();
    else child.send({ fsdevLauncherAnswer: reply });
  });
  // A launcher gone before `init` asks: the channel is closed before the question exists.
  if (closeAtOnce) child.disconnect();
  const code = await new Promise<number | null>((resolve) => child.once("exit", resolve));
  return { code, asked, out, folder };
}

const trusted = async (folder: string) => (await resolveTrust(folder, [])).trusted;

describe("init under a launcher", () => {
  it("puts trust's question in the launcher, with what it said first, and grants trust on yes", async () => {
    const run = await init(() => "yes");
    expect(run.code).toBe(0);
    expect(run.asked).toHaveLength(1);
    expect(run.asked[0]!.question).toMatch(/^Trust this folder\?/);
    // The lines before the question: the folder it made, so the person knows what they trust.
    expect(run.asked[0]!.said.join("\n")).toContain(run.folder);
    expect(existsSync(join(run.folder, FLOW_STATE_DIR, SETTINGS_FILE))).toBe(true);
    expect(await trusted(run.folder)).toBe(true);
  });

  it("leaves the folder untrusted on no, and when the launcher closes the channel instead of answering", async () => {
    const no = await init(() => "no");
    expect(no.code).toBe(0);
    expect(await trusted(no.folder)).toBe(false);
    const closed = await init(() => "close");
    expect(closed.code).toBe(0);
    expect(await trusted(closed.folder)).toBe(false);
  });

  it("takes a channel already closed when it asks as no, at once, and grants nothing", async () => {
    const run = await init(() => "yes", true, true);
    expect(run.asked).toHaveLength(0);
    expect(run.code).toBe(0);
    expect(await trusted(run.folder)).toBe(false);
  });

  it("asks a trusted folder nothing", async () => {
    await init(() => "yes");
    const again = await init(() => "yes");
    expect(again.asked).toHaveLength(0);
    expect(again.code).toBe(0);
  });

  it("without the launcher variable, has nobody to ask, as with no terminal", async () => {
    const run = await init(() => "yes", false);
    expect(run.asked).toHaveLength(0);
    expect(await trusted(run.folder)).toBe(false);
    expect(run.out).toMatch(/no terminal to ask on/);
  });
});
