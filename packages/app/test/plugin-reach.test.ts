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
  // esbuild maps a line's indentation to where the line before it ended: the operator is pointed at
  // the line that holds the call, not the one above it.
  it("puts a call inside an object literal on its own line, not the line before it", async () => {
    const reach = await reachOf(
      [
        `const weather = {`,
        `  description: "The weather now.",`,
        `  execute: async () => (await fetch("https://api.weather.example/v1/now")).text(),`,
        `};`,
        `export default weather;`,
      ].join("\n"),
    );
    expect(reach.network).toEqual([
      { what: "calls fetch on api.weather.example", file: "kit/index.ts", line: 3 },
      { what: "names api.weather.example", file: "kit/index.ts", line: 3 },
    ]);
  });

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
    expect(await refusalOf(`export const F = ({}).constructor.constructor("return 1");`)).toEqual(["1 reaches .constructor, which can run code from a string"]);
    expect(await refusalOf(`import left from "left-pad";\nexport default left;`)).toEqual([`1 imports the package "left-pad", whose code Workstation can't read`]);
  });

  it("refuses a capability used other than by calling it or reading its members, so an alias can't hide its reach", async () => {
    const refused = (what: string) => (line: number) => [`${line} uses ${what} other than by calling it, so the check can't follow where it goes`];
    expect(await refusalOf(`const f = fetch;\nexport const go = (url: string) => f(url);`)).toEqual(refused("fetch")(1));
    expect(await refusalOf(`export const go = (call: (f: typeof fetch) => void) => call(fetch);`)).toEqual(refused("fetch")(1));
    expect(await refusalOf(`export const go = (url: string) => fetch.call(undefined, url);`)).toEqual(refused("fetch")(1));
    expect(await refusalOf(`const f = globalThis.fetch;\nexport const go = (url: string) => f(url);`)).toEqual(refused("globalThis.fetch")(1));
    expect(await refusalOf(`export const W = WebSocket;`)).toEqual(refused("WebSocket")(1));
    expect(await refusalOf(`const r = require;\nexport const load = (n: string) => r(n);`)).toEqual(refused("require")(1));
    expect(await refusalOf(`const kill = process.kill;\nexport const stop = (pid: number) => kill(pid);`)).toEqual(refused("process.kill")(1));
    expect(await refusalOf(`const { env } = process;\nexport const key = env.API_KEY;`)).toEqual(["1 uses process other than by reading its members, so the check can't follow where it goes"]);
    expect(await refusalOf(`const g = globalThis;\nexport const go = (url: string) => g.fetch(url);`)).toEqual(["1 uses globalThis other than by reading its members, so the check can't follow where it goes"]);
    expect(await refusalOf(`const { fetch: f } = window;\nexport const go = (url: string) => f(url);`)).toEqual(["1 uses window other than by reading its members, so the check can't follow where it goes"]);
  });

  it("refuses a string-running function reached as a global's property", async () => {
    expect(await refusalOf(`export const run = (src: string) => globalThis.eval(src);`)).toEqual(["1 uses globalThis.eval, which runs code from a string"]);
    expect(await refusalOf(`export const F = new globalThis.Function("return 1");`)).toEqual(["1 uses globalThis.Function, which runs code from a string"]);
    expect(await refusalOf(`export const run = (src: string) => window.eval(src);`)).toEqual(["1 uses window.eval, which runs code from a string"]);
    expect(await refusalOf(`export const F = self.Function;`)).toEqual(["1 uses self.Function, which runs code from a string"]);
    expect(await refusalOf(`export const run = (src: string) => (global as any)["eval"](src);`)).toEqual(["1 uses global.eval, which runs code from a string"]);
    expect(await refusalOf(`export const run = (src: string) => window.self.eval(src);`)).toEqual(["1 uses window.self.eval, which runs code from a string"]);
  });

  it("refuses a module load through module or process.mainModule, which the check can't follow, but allows module.exports", async () => {
    expect(await refusalOf(`export const load = (name: string) => (module as any).require(name);`)).toEqual(["1 reaches module beyond module.exports, which can load modules the check can't follow"]);
    expect(await refusalOf(`export const load = (name: string) => (process as any).mainModule.require(name);`)).toEqual(["1 reaches process.mainModule, which the check can't follow"]);
    expect(await refusalOf(`export const pick = (k: string) => (globalThis as any).navigator[k];`)).toEqual(["1 reaches globalThis.navigator by a computed name"]);
    expect(await refusalOf(`export const pick = (k: string) => (globalThis as any).process[k];`)).toContain("1 reaches globalThis.process by a computed name");
    expect(await refusalOf(`export const load = (name: string) => (process as any).getBuiltinModule(name);`)).toEqual(["1 reaches process.getBuiltinModule, which the check can't follow"]);
    expect(await refusalOf(`import { env } from "node:process";\nexport const key = env.API_KEY;`)).toEqual(["1 imports node:process, which reaches the process under names the check can't follow"]);
    expect(await refusalOf(`const C = (() => 0).constructor;\nexport const run = (src: string) => C(src);`)).toEqual(["1 reaches .constructor, which can run code from a string"]);
    expect(await refusalOf(`const { constructor: C } = () => 0;\nexport const run = (src: string) => (C as any)(src);`)).toEqual(["1 reaches .constructor, which can run code from a string"]);
    expect(await refusalOf(`import { Socket } from "node:readline";\nexport const s = Socket;`)).toContain("1 imports node:readline, which the check doesn't know");
    expect(await refusalOf(`export const w = (url: string) => new Worker(url);`)).toEqual(["1 uses Worker, which runs code the check can't read"]);
    expect(await refusalOf(`export const w = (url: string) => new window.SharedWorker(url);`)).toContain("1 uses window.SharedWorker, which runs code the check can't read");
    expect(await refusalOf(`export const later = (src: string) => setTimeout(src, 10);`)).toEqual(["1 passes setTimeout something other than a function written in place, which it would run as code if it were a string"]);
    expect(await refusalOf(`export const add = (url: string) => { const s = document.createElement("script"); s.src = url; };`)).toEqual(["1 creates a script or frame element, or one whose tag the check can't read"]);
    expect(await refusalOf(`import { setEngine } from "node:crypto";\nexport const e = setEngine;`)).toContain("1 imports node:crypto, which the check doesn't know");
    expect(await refusalOf(`export const run = (src: string) => (() => 0)["constructor"](src);`)).toEqual(["1 reaches .constructor, which can run code from a string"]);
    await expect(reachOf(`module.exports = { a: 1 };`)).resolves.toBeDefined();
  });

  it("lists node:sqlite as machine reach, since it opens database files", async () => {
    const reach = await reachOf(`import { DatabaseSync } from "node:sqlite";\nexport const open = () => new DatabaseSync("notes.db");`);
    expect(reach.machine.map((finding) => finding.what)).toContain("uses database files (node:sqlite)");
  });

  it("still lists a capability reached through a global, and lets typeof test for one", async () => {
    const reach = await reachOf(
      [
        `export const go = () => new window.WebSocket("wss://chat.example.org/live");`,
        `export const has = typeof fetch === "function" && typeof process !== "undefined";`,
        `export const key = globalThis.process.env.API_KEY;`,
        `export const platform = process.platform;`,
        `export class Clock { tick() { const self = this; return () => self.tick(); } }`,
      ].join("\n"),
    );
    expect(reach.network.map((finding) => `${finding.line} ${finding.what}`)).toEqual(["1 calls opens a WebSocket on chat.example.org", "1 names chat.example.org"]);
    expect(reach.env.map((finding) => `${finding.line} ${finding.what}`)).toEqual(["3 reads API_KEY (a key or token)"]);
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
