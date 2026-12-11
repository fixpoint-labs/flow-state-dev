/**
 * `buildUiFills` and `serveUiFills`: the host's half of a UI slot. Every fill
 * of every slot declared `slot.keyed(uiSlotValue)` is built when the host
 * starts and listed through a view, so a plugin added later draws after a
 * restart with no page build. A fill that doesn't build is listed with its
 * error, never a host that doesn't start.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { defineKit, slot } from "@flow-state-dev/core";
import { createFlowState, createInProcessFetch } from "@flow-state-dev/engine";
import { z } from "zod";
import { describe, expect, it } from "vitest";
import { buildUiFills, serveUiFills } from "../src/host/index";
import { itemRenderers, uiSlotValue } from "../src/kit/index";
import { UI_FILLS_PATH } from "../src/ui/contract";
import { useSandbox } from "./helpers";

const box = useSandbox();

const myApp = defineKit({ name: "my-app", slots: { panels: slot.keyed(uiSlotValue), notes: slot.keyed(z.object({ entry: z.string() })) }, install: () => ({ flows: [] }) });

const pluginKit = (name: string, fills: Record<string, unknown>) =>
  defineKit({ name, requires: [myApp], contributes: () => ({ [myApp.slots.panels]: fills }), install: () => ({ flows: [] }) })();

describe("buildUiFills", () => {
  it("builds every fill of a UI slot and lists each one, its title kept", async () => {
    box.plant(box.root, {
      "ui/usage.tsx": `export default function Usage() { return <p>usage</p>; }`,
      "ui/cost.tsx": `export default function Cost() { return <p>cost</p>; }`,
    });
    const fills = await buildUiFills(
      [myApp(), pluginKit("usage-plugin", { usage: { entry: "./ui/usage.tsx", title: "Usage" } }), pluginKit("cost-plugin", { cost: { entry: join(box.root, "ui/cost.tsx") } })],
      join(box.root, "built"),
      { root: box.root },
    );
    expect(fills.listed.map((fill) => [fill.slot, fill.key, fill.title, "url" in fill])).toEqual([
      ["my-app.panels", "usage", "Usage", true],
      ["my-app.panels", "cost", undefined, true],
    ]);
    for (const fill of fills.listed) {
      if (!("url" in fill)) throw new Error(fill.error);
      expect(fill.url.startsWith(UI_FILLS_PATH)).toBe(true);
      expect(fill.url).toMatch(/\?v=[0-9a-f]+$/);
      const file = fills.file(fill.url.slice(UI_FILLS_PATH.length).replace(/\?.*$/, ""));
      expect(file).toBeDefined();
      expect(readFileSync(file!, "utf8")).toContain(fill.key);
    }
  });

  it("reads a relative entry against the app's root, given as a module URL too", async () => {
    box.plant(box.root, { "ui/usage.tsx": `export default () => null;` });
    const fills = await buildUiFills([myApp(), pluginKit("p", { usage: { entry: "./ui/usage.tsx" } })], join(box.root, "built"), {
      root: pathToFileURL(join(box.root, "server.mts")),
    });
    expect(fills.listed[0]).toMatchObject({ key: "usage", url: expect.any(String) });
  });

  it("lists a fill that doesn't build with its error, and builds the rest", async () => {
    box.plant(box.root, { "ui/good.tsx": `export default () => null;`, "ui/bad.tsx": `export default () => <p>;` });
    const fills = await buildUiFills(
      [myApp(), pluginKit("p", { good: { entry: "./ui/good.tsx" }, bad: { entry: "./ui/bad.tsx" } })],
      join(box.root, "built"),
      { root: box.root },
    );
    expect(fills.listed.find((fill) => fill.key === "good")).toMatchObject({ url: expect.any(String) });
    expect(fills.listed.find((fill) => fill.key === "bad")).toMatchObject({ error: expect.stringMatching(/bad\.tsx:1/) });
  });

  it("builds only UI slots: a keyed slot of another schema is not a screen", async () => {
    const other = defineKit({ name: "o", requires: [myApp], contributes: () => ({ [myApp.slots.notes]: { n: { entry: "./ui/n.tsx" } } }), install: () => ({ flows: [] }) });
    const fills = await buildUiFills([myApp(), other()], join(box.root, "built"), { root: box.root });
    expect(fills.listed).toEqual([]);
  });

  it("refuses two fills under one key, naming both, as the kit's merge does", async () => {
    await expect(
      buildUiFills([myApp(), pluginKit("a", { usage: { entry: "./a.tsx" } }), pluginKit("b", { usage: { entry: "./b.tsx" } })], join(box.root, "built"), { root: box.root }),
    ).rejects.toThrow(/"usage" is filled by kit "a" and by kit "b"|"usage" is filled by kit "b" and by kit "a"/);
  });

  it("takes the app's own fills, as createFlowState's `fill` does", async () => {
    box.plant(box.root, { "ui/own.tsx": `export default () => null;` });
    const fills = await buildUiFills([myApp()], join(box.root, "built"), { root: box.root, fill: { [myApp.slots.panels]: { own: { entry: "./ui/own.tsx" } } } });
    expect(fills.listed.map((fill) => fill.key)).toEqual(["own"]);
  });

  it("lists the renderers slot's fills under item-renderers.renderers", async () => {
    box.plant(box.root, { "ui/chart.tsx": `export default () => null;` });
    const charts = defineKit({ name: "charts", requires: [itemRenderers], contributes: () => ({ [itemRenderers.slots.renderers]: { "data:chart": { entry: "./ui/chart.tsx" } } }), install: () => ({ flows: [] }) });
    const fills = await buildUiFills([itemRenderers(), charts()], join(box.root, "built"), { root: box.root });
    expect(fills.listed).toEqual([expect.objectContaining({ slot: "item-renderers.renderers", key: "data:chart" })]);
  });
});

describe("serveUiFills", () => {
  it("answers a slot's fills through the view, and the built file at its address", async () => {
    box.plant(box.root, { "ui/usage.tsx": `export default function Usage() { return "usage-fill"; }` });
    const fills = await buildUiFills([myApp(), pluginKit("p", { usage: { entry: "./ui/usage.tsx" } })], join(box.root, "built"), { root: box.root });
    const served = serveUiFills(fills);
    const flowState = createFlowState({ kits: [served.kit], adapters: [served.adapter] });
    const fetch = createInProcessFetch(flowState);
    const read = async (slotKey: string) => {
      const response = await fetch("http://local/api/flows/app-ui/views/fills", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ userId: "u1", input: { slot: slotKey } }),
      });
      if (response.status !== 200) throw new Error(await response.text());
      return ((await response.json()) as { output: { key: string; url: string }[] }).output;
    };
    try {
      const listed = await read("my-app.panels");
      expect(listed.map((fill) => fill.key)).toEqual(["usage"]);
      expect(await read("my-app.notes")).toEqual([]);

      const file = await fetch(`http://local${listed[0]!.url}`);
      expect(file.status).toBe(200);
      expect(file.headers.get("content-type")).toMatch(/javascript/);
      expect(await file.text()).toContain("usage-fill");
      expect((await fetch(`http://local${UI_FILLS_PATH}9/nope.js`)).status).toBe(404);
    } finally {
      await flowState.dispose();
    }
  });
});
