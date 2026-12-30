/**
 * A model written `anthropic/…` runs on the person's own Anthropic key when one is set, even with both
 * gateways' keys beside it: on a gateway it spends another account's budget, and stops when that runs out.
 *
 * In a process of its own, started away from this package with no `NODE_PATH`, as `flow-state start`
 * runs: a test process reaches every package in the workspace, so it can't see one core can't find.
 */
import { execFile } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { promisify } from "node:util";
import { describe, expect, it } from "vitest";

const FIXTURE = fileURLToPath(new URL("./fixture/one-turn.ts", import.meta.url));
const TSX = pathToFileURL(createRequire(import.meta.url).resolve("tsx")).href;
const GATEWAYS = { AI_GATEWAY_API_KEY: "gateway-key", OPENROUTER_API_KEY: "openrouter-key" };

/** The model calls one turn makes with the team on `model` and `keys` set. */
async function calls(model: string, keys: Record<string, string>, settings: Record<string, unknown> = {}): Promise<string[]> {
  const root = mkdtempSync(join(tmpdir(), "workstation-direct-"));
  try {
    mkdirSync(join(root, ".flow-state"));
    writeFileSync(join(root, ".flow-state", "settings.json"), JSON.stringify({ workstation: { coding: false, model, ...settings } }));
    const env = { PATH: process.env.PATH, HOME: root, ...keys };
    const { stdout } = await promisify(execFile)(process.execPath, ["--import", TSX, FIXTURE, root], { cwd: root, env, timeout: 60_000 });
    return [...new Set(stdout.split("\n").flatMap((line) => (line.startsWith("CALL ") ? [line.slice(5)] : [])))];
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

describe("a model with its provider's own key set", () => {
  it.concurrent.each([
    ["anthropic/claude-sonnet-5-6", { ANTHROPIC_API_KEY: "key" }, "api.anthropic.com claude-sonnet-5-6"],
    // The gateways' spelling, which Anthropic answers with a 404.
    ["anthropic/claude-sonnet-5.6", { ANTHROPIC_API_KEY: "key" }, "api.anthropic.com claude-sonnet-5-6"],
    ["anthropic:claude-sonnet-5.6", { ANTHROPIC_API_KEY: "key" }, "api.anthropic.com claude-sonnet-5-6"],
    ["openai/gpt-6-luna", { OPENAI_API_KEY: "key" }, "api.openai.com gpt-6-luna"],
  ])("%s goes to the provider, not a gateway", async (model, key, call) => {
    expect(await calls(model, { ...key, ...GATEWAYS })).toEqual([call]);
  }, 90_000);

  it("asks OpenRouter before Vercel for a model with no key of its own, in its spelling", async () => {
    expect(await calls("anthropic/claude-sonnet-5.6", GATEWAYS)).toEqual(["openrouter.ai anthropic/claude-sonnet-5.6"]);
  }, 90_000);

  it("asks the next account for the same model when one is out of budget, then the backup model", async () => {
    const asked = await calls(
      "anthropic/claude-sonnet-5-6",
      { ANTHROPIC_API_KEY: "key", OPENAI_API_KEY: "key", ...GATEWAYS, SPENT_HOSTS: "api.anthropic.com,openrouter.ai,ai-gateway.vercel.sh" },
      { backupModels: ["openai/gpt-6.1-sol"] },
    );
    expect(asked).toEqual(["api.anthropic.com claude-sonnet-5-6", "openrouter.ai anthropic/claude-sonnet-5.6", "ai-gateway.vercel.sh anthropic/claude-sonnet-5.6", "api.openai.com gpt-6.1-sol"]);
  }, 90_000);
});
