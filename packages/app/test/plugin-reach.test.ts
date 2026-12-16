// FIX-3161 (D4): the host reads a draft's code for what it can reach, without running it. A model
// misled by a page can describe a fetch as harmless, so the list comes from the code, with its
// file and line; code the check can't read is refused rather than listed.
import { describe, expect, it } from "vitest";
import { checkPluginReach, UnreadablePluginCode } from "../src/admin/plugin-reach";
import { useSandbox } from "./helpers";

const box = useSandbox();

/** Read one file's reach, planted as `kit/index.ts`. */
async function reachOf(code: string, file = "kit/index.ts") {
  box.plant(box.root, { [file]: code });
  return checkPluginReach(box.root, [file], undefined);
}

/** The findings that refuse one file. */
async function refusalOf(code: string): Promise<string[]> {
  try {
    await reachOf(code);
  } catch (error) {
    if (error instanceof UnreadablePluginCode) return error.findings.map((finding) => `${finding.line} ${finding.what}`);
    throw error;
  }
  return [];
}

describe("checkPluginReach", () => {
  it("lists programs, files and environment variables with the line the TypeScript source has them on", async () => {
    const reach = await reachOf(
      [
        `import { execFile } from "node:child_process";`,
        `import * as fs from "node:fs/promises";`,
        ``,
        `interface Options {`,
        `  verbose: boolean;`,
        `}`,
        ``,
        `export async function run(options: Options): Promise<void> {`,
        `  const token: string = process.env.GITHUB_TOKEN ?? "";`,
        `  const home = process.env["HOME"];`,
        `  await fs.rm("/tmp/scratch", { recursive: true });`,
        `  await fs.readFile("notes.md", "utf8");`,
        `  execFile("git", ["status"]);`,
        `  if (!options.verbose) process.exit(1);`,
        `}`,
      ].join("\n"),
    );
    expect(reach.machine).toEqual([
      { what: "starts programs (node:child_process)", file: "kit/index.ts", line: 1 },
      { what: "uses files (node:fs/promises)", file: "kit/index.ts", line: 2 },
      { what: "deletes files /tmp/scratch", file: "kit/index.ts", line: 11 },
      { what: "reads files notes.md", file: "kit/index.ts", line: 12 },
      { what: "starts a program: git (execFile)", file: "kit/index.ts", line: 13 },
      { what: "stops the process", file: "kit/index.ts", line: 14 },
    ]);
    expect(reach.env).toEqual([
      { what: "reads GITHUB_TOKEN (a key or token)", file: "kit/index.ts", line: 9 },
      { what: "reads HOME", file: "kit/index.ts", line: 10 },
    ]);
    expect(reach.network).toEqual([]);
  });

  it("lists sockets, Node's network modules and every host a string names", async () => {
    const reach = await reachOf(
      [
        `import https from "node:https";`,
        `const socket = new WebSocket("wss://chat.example.org/live");`,
        `https.get("https://status.example.com/v1");`,
        `export const docs = "see https://docs.example.net for more";`,
      ].join("\n"),
    );
    expect(reach.network.map((finding) => `${finding.line} ${finding.what}`)).toEqual([
      "1 uses node:https",
      "2 calls opens a WebSocket on chat.example.org",
      "2 names chat.example.org",
      "3 node:https.get to status.example.com",
      "3 names status.example.com",
      "4 names docs.example.net",
    ]);
  });

  it("refuses each kind of code it can't read, naming the line", async () => {
    expect(await refusalOf(`export const f = new Function("return 1");`)).toEqual(["1 uses Function, which runs code from a string"]);
    expect(await refusalOf(`const name = "child" + "_process";\nexport const cp = require(name);`)).toEqual(["2 requires a module whose name is computed"]);
    expect(await refusalOf(`const key = "fe" + "tch";\nexport const f = (globalThis as any)[key];`)).toEqual(["2 reaches globalThis by a computed name"]);
    expect(await refusalOf(`const k = "TOK" + "EN";\nexport const t = process.env[k];`)).toEqual(["2 reaches process.env by a computed name"]);
    expect(await refusalOf(`export const s = String.fromCharCode(104, 105);`)).toEqual(["1 builds a string from character codes"]);
    expect(await refusalOf(`export const blob = "${"QUJD".repeat(150)}";`)).toEqual(["1 holds a 600-character encoded string"]);
    expect(await refusalOf(`import vm from "node:vm";\nexport const run = (c: string) => vm.runInThisContext(c);`)).toEqual(["1 imports node:vm, which runs code from a string"]);
    expect(await refusalOf(`export const F = ({}).constructor.constructor("return 1");`)).toEqual(["1 calls a constructor reached through .constructor, which can run code from a string"]);
    expect(await refusalOf(`import left from "left-pad";\nexport default left;`)).toEqual([`1 imports the package "left-pad", whose code Teammates can't read`]);
  });

  it("reads nothing for code that stays inside the app, and lists the host libraries it uses", async () => {
    const reach = await reachOf(
      [
        `import { z } from "zod";`,
        `import { defineKit } from "@flow-state-dev/core";`,
        `const input = z.object({ zone: z.string().optional() });`,
        `export default defineKit({ name: "clock", install: () => ({ flows: [], now: () => new Date().toISOString(), input }) });`,
      ].join("\n"),
    );
    expect([reach.network, reach.machine, reach.env]).toEqual([[], [], []]);
    expect(reach.libraries.map((finding) => finding.what)).toEqual(["uses zod", "uses @flow-state-dev/core"]);
  });

  it("refuses a bundle whose import graph holds a module from outside the draft", async () => {
    box.plant(box.root, { "kit/index.ts": `export default 1;\n` });
    const metafile = { inputs: { "kit/index.ts": { bytes: 1, imports: [] }, "../../settings.json": { bytes: 1, imports: [] } }, outputs: {} };
    await expect(checkPluginReach(box.root, ["kit/index.ts"], metafile)).rejects.toThrow(`bundles "../../settings.json", which is outside the plugin`);
  });
});
