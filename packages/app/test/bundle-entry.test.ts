/**
 * `bundleEntry`: one fill's entry, built so the page supplies the host
 * libraries. A fill that bundled its own React would run a second copy beside
 * the page's, and its hooks would read none of the page's providers, so the
 * library list is what these tests hold.
 */
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { bundleEntry, HOST_LIBRARIES } from "../src/kit/index";
import { HOST_LIBRARIES_GLOBAL } from "../src/ui/contract";
import { useSandbox } from "./helpers";

const box = useSandbox();

let evaluations = 0;

/**
 * Evaluate a built browser module with `table` as the page's host library table, and return its exports.
 * Each evaluation is its own module: two builds with the same bytes would otherwise share one cached import.
 */
async function evaluate(file: string, table: Record<string, unknown>): Promise<Record<string, unknown>> {
  (globalThis as Record<string, unknown>)[HOST_LIBRARIES_GLOBAL] = table;
  try {
    const source = `${readFileSync(file, "utf8")}\n// evaluation ${++evaluations}`;
    return (await import(/* @vite-ignore */ `data:text/javascript;base64,${Buffer.from(source).toString("base64")}`)) as Record<string, unknown>;
  } finally {
    delete (globalThis as Record<string, unknown>)[HOST_LIBRARIES_GLOBAL];
  }
}

describe("bundleEntry", () => {
  it("lists React, React DOM, the JSX runtime, zod and every @flow-state-dev package as the host's", () => {
    expect(HOST_LIBRARIES).toEqual(expect.arrayContaining(["react", "react/jsx-runtime", "react-dom", "zod", "@flow-state-dev/*"]));
  });

  it("reads every host library off the page's table, so the fill uses the page's one React", async () => {
    box.plant(box.root, {
      "ui/usage.tsx": [
        `import { useState } from "react";`,
        `import { viewRef } from "@flow-state-dev/client";`,
        `export default function Usage() { const [n] = useState(3); return <p>{n} {viewRef("a", "b").flow}</p>; }`,
        `export const whichReact = useState;`,
      ].join("\n"),
    });
    const out = join(box.root, "out");
    const built = await bundleEntry({ entry: join(box.root, "ui/usage.tsx"), platform: "browser", outDir: out });
    if (!built.ok) throw new Error(built.error);
    const js = built.files.find((file) => file.endsWith(".js"))!;
    expect(existsSync(js)).toBe(true);
    // The page's own copies, by identity: nothing of React is in the file.
    const pageUseState = () => undefined;
    const jsx = () => null;
    const mod = await evaluate(js, {
      react: { useState: pageUseState },
      "react/jsx-runtime": { jsx, jsxs: jsx, Fragment: Symbol("f") },
      "@flow-state-dev/client": { viewRef: (flow: string) => ({ flow }) },
    });
    expect(mod.whichReact).toBe(pageUseState);
    expect(readFileSync(js, "utf8")).not.toMatch(/react\.production|__SECRET_INTERNALS|ReactCurrentDispatcher/);
  });

  // A default import reads the library's `default`, as ESM does, whether or not the fill sits in a
  // `"type": "module"` package (where esbuild's interop reads `default` as the whole module otherwise).
  for (const typeModule of [false, true]) {
    it(`keeps a default import the page's own default, and a named one the page's own${typeModule ? ", in a type: module package" : ""}`, async () => {
      box.plant(box.root, {
        ...(typeModule ? { "package.json": JSON.stringify({ type: "module" }) } : {}),
        "ui/defaults.ts": [
          `import Button, { Other } from "@flow-state-dev/ui";`,
          `import React, { useState } from "react";`,
          `import * as ReactNs from "react";`,
          `export const button = Button, other = Other, react = React, useStateRef = useState, nsUseState = ReactNs.useState;`,
        ].join("\n"),
      });
      const built = await bundleEntry({ entry: join(box.root, "ui/defaults.ts"), platform: "browser", outDir: join(box.root, "out") });
      if (!built.ok) throw new Error(built.error);
      const Button = () => null;
      const Other = () => null;
      const pageReact = await import("react");
      const mod = await evaluate(built.files.find((file) => file.endsWith(".js"))!, {
        // What a page's `import * as ui from "@flow-state-dev/ui"` hands provideHostLibraries: a namespace with a default.
        "@flow-state-dev/ui": { default: Button, Other },
        react: pageReact,
      });
      expect(mod.button).toBe(Button);
      expect(mod.other).toBe(Other);
      expect(mod.react).toBe(pageReact.default);
      expect(mod.useStateRef).toBe(pageReact.useState);
      expect(mod.nsUseState).toBe(pageReact.useState);
    });
  }

  it("bundles a package outside the host libraries into the fill", async () => {
    box.plant(box.root, {
      "node_modules/left-pad-ish/package.json": JSON.stringify({ name: "left-pad-ish", type: "module", main: "index.js" }),
      "node_modules/left-pad-ish/index.js": `export const pad = (s) => "__" + s;`,
      "ui/padded.ts": `import { pad } from "left-pad-ish"; export const shown = pad("x");`,
    });
    const built = await bundleEntry({ entry: join(box.root, "ui/padded.ts"), platform: "browser", outDir: join(box.root, "out") });
    if (!built.ok) throw new Error(built.error);
    const mod = await evaluate(built.files.find((file) => file.endsWith(".js"))!, {});
    expect(mod.shown).toBe("__x");
  });

  it("fails the import, naming the library, when the page doesn't supply one", async () => {
    box.plant(box.root, { "ui/needs-zod.ts": `import { z } from "zod"; export const s = z.string();` });
    const built = await bundleEntry({ entry: join(box.root, "ui/needs-zod.ts"), platform: "browser", outDir: join(box.root, "out") });
    if (!built.ok) throw new Error(built.error);
    await expect(evaluate(built.files.find((file) => file.endsWith(".js"))!, {})).rejects.toThrow(/zod/);
  });

  it("returns the entry's build error instead of throwing", async () => {
    box.plant(box.root, { "ui/broken.tsx": `export default function Broken() { return <p>; }` });
    const built = await bundleEntry({ entry: join(box.root, "ui/broken.tsx"), platform: "browser", outDir: join(box.root, "out") });
    expect(built.ok).toBe(false);
    if (built.ok) return;
    expect(built.error).toMatch(/broken\.tsx:1/);
    expect(built.error).not.toContain(box.root);
  });

  it("builds a browser fill with no source map: the page is served neither the fill's source nor the host's paths", async () => {
    box.plant(box.root, { "ui/plain.tsx": `export default function Plain() { return <p>plain</p>; }` });
    const built = await bundleEntry({ entry: join(box.root, "ui/plain.tsx"), platform: "browser", outDir: join(box.root, "out") });
    if (!built.ok) throw new Error(built.error);
    for (const file of built.files) {
      const text = readFileSync(file, "utf8");
      expect(text).not.toMatch(/sourceMappingURL/);
      // esbuild's per-file `// <path>` comments name where the host keeps the fill.
      expect(text).not.toMatch(/\/\/ [^\n]*plain\.tsx/);
      expect(text).toContain("plain");
    }
    expect(built.files.some((file) => file.endsWith(".map"))).toBe(false);
  });

  it("returns a missing entry as an error, naming it relative to the fill, never by where the host keeps it", async () => {
    const built = await bundleEntry({ entry: join(box.root, "ui/nope.tsx"), platform: "browser", outDir: join(box.root, "out") });
    expect(built).toMatchObject({ ok: false });
    if (built.ok) return;
    expect(built.error).toMatch(/nope\.tsx/);
    expect(built.error).not.toContain(box.root);
    expect(built.error).not.toContain(process.cwd());
  });

  it("changes the hash when the fill's code changes, so a rebuilt fill is never read from a cache", async () => {
    const entry = join(box.root, "ui/a.ts");
    box.plant(box.root, { "ui/a.ts": `export const v = 1;` });
    const first = await bundleEntry({ entry, platform: "browser", outDir: join(box.root, "out1") });
    box.plant(box.root, { "ui/a.ts": `export const v = 2;` });
    const second = await bundleEntry({ entry, platform: "browser", outDir: join(box.root, "out2") });
    if (!first.ok || !second.ok) throw new Error("build failed");
    expect(first.hash).not.toBe(second.hash);
  });

  it("leaves host libraries as plain imports for node, which resolves them itself", async () => {
    box.plant(box.root, { "server/hook.ts": `import { z } from "zod"; export const s = z.string();` });
    const built = await bundleEntry({ entry: join(box.root, "server/hook.ts"), platform: "node", outDir: join(box.root, "out") });
    if (!built.ok) throw new Error(built.error);
    const text = readFileSync(built.files.find((file) => file.endsWith(".js"))!, "utf8");
    expect(text).toMatch(/from\s*"zod"/);
    expect(text).not.toContain(HOST_LIBRARIES_GLOBAL);
    // A node bundle is shared in a plugin's tree: no map carrying its source and the author's paths.
    expect(text).not.toMatch(/sourceMappingURL/);
  });
});
