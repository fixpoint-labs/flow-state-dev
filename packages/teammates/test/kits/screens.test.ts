/**
 * Kits' screens, built at start (`server/kits/screens.ts`): a kit's `components.tsx` becomes one
 * browser module that reads React and the UI SDK off the page (so it carries no copy of its own),
 * with a stylesheet of the Tailwind classes it uses, in the page's colours. A kit whose screens
 * don't build is reported by name and line, and never stops the others or the start.
 */
import * as React from "react";
import * as jsxRuntime from "react/jsx-runtime";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { afterEach, describe, expect, it } from "vitest";
import { defineScreens, type KitScreens as Screens } from "../../sdk/ui.ts";
import { KIT_RUNTIME_GLOBAL } from "../../server/kits/runtime-contract.ts";
import { kitAt } from "../../server/kits/manifest.ts";
import { buildKitScreens } from "../../server/kits/screens.ts";

const roots: string[] = [];
afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
  delete (globalThis as Record<string, unknown>)[KIT_RUNTIME_GLOBAL];
});

/** A kit folder named `name` holding `files`, read as Teammates reads it. */
function kit(root: string, name: string, files: Record<string, string>) {
  const dir = join(root, "kits", name);
  for (const [rel, text] of Object.entries({ "kit.json": JSON.stringify({ name, version: "0.1.0", description: "A kit." }), ...files })) {
    mkdirSync(join(dir, rel, ".."), { recursive: true });
    writeFileSync(join(dir, rel), text);
  }
  return kitAt(dir);
}

const SCREENS = `import { useState } from "react";
import { defineScreens, Button } from "@flow-state-dev/teammates/ui";
import { title } from "./lib/title";

function Page() {
  const [n, setN] = useState(0);
  return <div className="bg-surface p-4 text-text-2"><Button onClick={() => setN(n + 1)}>{title(n)}</Button></div>;
}

export default defineScreens({ pages: [{ id: "counter", label: "Counter", component: Page }] });
`;

describe("buildKitScreens", () => {
  it("bundles a kit's screens with its own files, reading React and the UI SDK off the page", async () => {
    const root = mkdtempSync(join(tmpdir(), "teammates-screens-"));
    roots.push(root);
    const counter = kit(root, "counter", { "components.tsx": SCREENS, "lib/title.ts": "export const title = (n: number) => `Clicked ${n} times`;" });
    const plain = kit(root, "plain", {});
    const built = await buildKitScreens([counter, plain], join(root, "out"));

    expect(Object.keys(built.urls)).toEqual(["counter"]);
    const entry = built.urls.counter!;
    if (!("url" in entry)) throw new Error(entry.error);
    expect(entry.url).toMatch(/^\/api\/flows\/teammates-kit-screens\/counter\.js\?v=[0-9a-f]{12}$/);
    const js = built.file("counter.js")!;
    expect(js.type).toMatch(/javascript/);

    // The module imports nothing: run it against the page's modules, and it is the kit's screens.
    (globalThis as Record<string, unknown>)[KIT_RUNTIME_GLOBAL] = { react: React, "react/jsx-runtime": jsxRuntime, "@flow-state-dev/teammates/ui": { defineScreens, Button: () => null } };
    const screens = ((await import(pathToFileURL(js.path).href)) as { default: Screens }).default;
    expect(screens.kind).toBe("teammates-screens");
    expect(screens.pages?.map((p) => p.id)).toEqual(["counter"]);
    // Its own file came along.
    expect((await import("node:fs")).readFileSync(js.path, "utf8")).toContain("Clicked ");
  });

  it("compiles the Tailwind classes the kit uses, in the page's colours, and no others", async () => {
    const root = mkdtempSync(join(tmpdir(), "teammates-screens-"));
    roots.push(root);
    const built = await buildKitScreens([kit(root, "counter", { "components.tsx": SCREENS, "lib/title.ts": "export const title = (n: number) => `${n}`;" })], join(root, "out"));
    const entry = built.urls.counter!;
    if (!("url" in entry) || entry.css === null) throw new Error("no stylesheet");
    expect(entry.css).toMatch(/^\/api\/flows\/teammates-kit-screens\/counter\.css\?v=/);
    const css = (await import("node:fs")).readFileSync(built.file("counter.css")!.path, "utf8");
    expect(css).toMatch(/\.bg-surface\s*\{\s*background-color: var\(--surface\)/);
    expect(css).toMatch(/\.text-text-2\s*\{/);
    expect(css).toMatch(/\.p-4\s*\{/);
    expect(css).not.toMatch(/\.p-5\s*\{/);
  });

  it("reports a kit whose screens import a package, by file and line, and builds the rest", async () => {
    const root = mkdtempSync(join(tmpdir(), "teammates-screens-"));
    roots.push(root);
    const broken = kit(root, "broken", { "components.tsx": `import { defineScreens } from "@flow-state-dev/teammates/ui";\nimport dayjs from "dayjs";\nexport default defineScreens({ pages: [{ id: "today", label: String(dayjs()), component: () => null }] });\n` });
    const outside = kit(root, "outside", { "components.tsx": `import { x } from "../../shared";\nexport default x;\n` });
    writeFileSync(join(root, "shared.ts"), "export const x = 1;");
    const fine = kit(root, "fine", { "components.tsx": SCREENS, "lib/title.ts": "export const title = (n: number) => `${n}`;" });
    const built = await buildKitScreens([broken, outside, fine], join(root, "out"));

    expect(built.urls.broken).toEqual({ error: `kits/broken/components.tsx:2: "dayjs" can't be imported by a kit's screens. They import react, react-dom, @flow-state-dev/teammates/ui and the kit's own files.` });
    expect(built.urls.outside).toEqual({ error: expect.stringContaining("outside the kit") });
    expect("url" in built.urls.fine!).toBe(true);
    expect(built.file("broken.js")).toBeUndefined();
  });
});
