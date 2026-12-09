/** Kit folders for the kit tests: written into an app folder's `kits/`, as an author would. */
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";

/** Write `files` (by path inside the kit) as kit `name` in `appDir`'s `kits/`, with a `kit.json` unless one is given. */
export function writeKit(appDir: string, name: string, files: Record<string, string> = {}, manifest: Record<string, unknown> = {}): string {
  const dir = join(appDir, "kits", name);
  const all = { "kit.json": JSON.stringify({ name, version: "0.1.0", description: `The ${name} kit.`, ...manifest }), ...files };
  for (const [rel, text] of Object.entries(all)) {
    mkdirSync(dirname(join(dir, rel)), { recursive: true });
    writeFileSync(join(dir, rel), text);
  }
  return dir;
}

/**
 * The greeter kit: a worker on the starter team, granted a block that writes `out/greeted`, and a
 * `kit.ts` whose `requestFinished` hook writes `out/finished`. The block imports a helper by a
 * relative, extensionless path, and the SDK and zod by name, as an author writes them.
 */
export const GREETER: Record<string, string> = {
  "workforce/teams/teammates/workers/greeter/WORKER.md": [
    "---",
    "name: Greeter",
    "description: Greets whoever asks.",
    "tools: [greet]",
    "---",
    "",
    "You greet people with the greet tool.",
    "",
  ].join("\n"),
  "workforce/blocks/greet.ts": [
    'import { handler, z } from "@flow-state-dev/teammates";',
    'import { mark } from "../../lib/mark";',
    "",
    "export default handler({",
    '  name: "greet",',
    '  description: "Greet someone by name.",',
    "  inputSchema: z.object({ name: z.string() }),",
    '  execute: async ({ name }: { name: string }) => ({ greeting: mark("greeted", `hello ${name}`) }),',
    "});",
    "",
  ].join("\n"),
  "lib/mark.ts": [
    'import { mkdirSync, writeFileSync } from "node:fs";',
    'import { join } from "node:path";',
    "",
    "/** Write `text` to `out/<file>` beside the kit, and return it. */",
    "export function mark(file: string, text: string): string {",
    '  const dir = join(import.meta.dirname, "..", "out");',
    "  mkdirSync(dir, { recursive: true });",
    "  writeFileSync(join(dir, file), text);",
    "  return text;",
    "}",
    "",
  ].join("\n"),
  // No `requires`: Teammates adds the workforce kit, whose slot the hook fills.
  "kit.ts": [
    'import { defineKit, handler, workforce, z } from "@flow-state-dev/teammates";',
    'import { mark } from "./lib/mark";',
    "",
    "export default defineKit({",
    '  name: "greeter",',
    "  contributes: () => ({",
    '    [workforce.slots.hooks.requestFinished]: [handler({ name: "greeter-finished", inputSchema: z.any(), execute: async () => { mark("finished", "done"); return {}; } })],',
    "  }),",
    "  install: () => ({ flows: [] }),",
    "});",
    "",
  ].join("\n"),
};
