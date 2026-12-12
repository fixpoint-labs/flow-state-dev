/**
 * `buildUiFills` and `serveUiFills`: the host's half of a UI slot. Every fill
 * of every slot declared `slot.keyed(uiSlotValue)` is built when the host
 * starts and listed through a view, so a plugin added later draws after a
 * restart with no page build. A fill that doesn't build is listed with its
 * error, never a host that doesn't start.
 */
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { defineKit, slot } from "@flow-state-dev/core";
import { createFlowState, createInProcessFetch } from "@flow-state-dev/engine";
import { networkAuthenticationError } from "@flow-state-dev/engine/host";
import { z } from "zod";
import { describe, expect, it, vi } from "vitest";
import { buildUiFills, serveUiFills } from "../src/host/index";
import { itemRenderers, uiSlotValue, uiSlotValueWith } from "../src/kit/index";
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

  it("builds every stylesheet a fill's module graph imports into its one stylesheet, a package's included", async () => {
    box.plant(box.root, {
      "ui/many.tsx": `import "./own.css";\nimport "./part";\nimport "fancy-lib";\nexport default function Many() { return "many"; }`,
      "ui/own.css": `.own { color: rgb(1, 1, 1); }`,
      "ui/part.ts": `import "./part.css";\nexport const part = 1;`,
      "ui/part.css": `.part { color: rgb(2, 2, 2); }`,
      "node_modules/fancy-lib/package.json": JSON.stringify({ name: "fancy-lib", main: "index.js" }),
      "node_modules/fancy-lib/index.js": `import "./fancy.css";`,
      "node_modules/fancy-lib/fancy.css": `.fancy { color: rgb(3, 3, 3); }`,
    });
    const fills = await buildUiFills([myApp(), pluginKit("p", { many: { entry: "./ui/many.tsx" } })], join(box.root, "built"), { root: box.root });
    const [fill] = fills.listed;
    if (fill === undefined || !("url" in fill)) throw new Error(JSON.stringify(fill));
    // One entry and no code splitting: esbuild writes one module and one stylesheet beside it, never a sheet per import.
    const emitted = readdirSync(join(box.root, "built", "0")).sort();
    expect(emitted).toEqual(["many.css", "many.js"]);
    const sheet = readFileSync(fills.file(fill.css!.slice(UI_FILLS_PATH.length).replace(/\?.*$/, ""))!, "utf8");
    for (const rule of [".own", ".part", ".fancy"]) expect(sheet).toContain(rule);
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
    const bad = fills.listed.find((fill) => fill.key === "bad");
    expect(bad).toMatchObject({ error: expect.stringMatching(/bad\.tsx:1/) });
    // Every viewer of the slot reads this: it names the file, never where the host keeps it.
    expect(bad && "error" in bad ? bad.error : "").not.toContain(box.root);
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

  it("builds a UI slot whose value adds fields, and lists each fill with them", async () => {
    box.plant(box.root, { "ui/usage.tsx": `export default () => null;` });
    const tab = uiSlotValueWith({ title: z.string().min(1), order: z.number().optional(), opens: z.string().optional() });
    const shell = defineKit({ name: "shell", slots: { tabs: slot.keyed(tab) }, install: () => ({ flows: [] }) });
    const usage = defineKit({ name: "u", requires: [shell], contributes: () => ({ [shell.slots.tabs]: { usage: { entry: "./ui/usage.tsx", title: "Usage", order: 3, opens: "usage/spend" } } }), install: () => ({ flows: [] }) });
    const fills = await buildUiFills([shell(), usage()], join(box.root, "built"), { root: box.root });
    expect(fills.listed).toEqual([expect.objectContaining({ slot: "shell.tabs", key: "usage", title: "Usage", fields: { order: 3, opens: "usage/spend" }, url: expect.any(String) })]);
  });

  it("takes a field made by another copy of zod, as a kit in an install hands it", () => {
    // Another copy's string schema: its kind and behaviour, but not an instance of this copy's classes.
    const fromAnotherCopy = (schema: z.ZodTypeAny) => {
      const copy = Object.assign(Object.create(Object.getPrototypeOf(Object.getPrototypeOf(schema)) as object), schema) as z.ZodTypeAny;
      Object.defineProperty(copy, "_parse", { value: (schema as unknown as { _parse: (...args: unknown[]) => unknown })._parse.bind(schema) });
      return copy;
    };
    const title = fromAnotherCopy(z.string().min(1));
    const order = fromAnotherCopy(z.number().optional());
    expect(title instanceof z.ZodString).toBe(false);
    const tab = uiSlotValueWith({ title, order });
    expect(tab.parse({ entry: "./t.tsx", title: "Usage", order: 2 })).toEqual({ entry: "./t.tsx", title: "Usage", order: 2 });
    expect(tab.safeParse({ entry: "./t.tsx", title: 3 }).success).toBe(false);
    expect(() => uiSlotValueWith({ extra: fromAnotherCopy(z.object({ a: z.string() })) as never })).toThrow(/extra/);
  });

  it("builds a UI slot whose value schema another copy of the app kit made, as a plugin's kit in an install does", async () => {
    box.plant(box.root, { "ui/usage.tsx": `export default () => null;` });
    // Another copy's uiSlotValue: an equal schema, not this module's object, carrying the global mark.
    const theirs = z.object({ entry: z.string().min(1), title: z.string().optional() }).strict();
    Object.defineProperty(theirs, Symbol.for("@flow-state-dev/app:ui-slot-value"), { value: true });
    const shell = defineKit({ name: "shell", slots: { panels: slot.keyed(theirs) }, install: () => ({ flows: [] }) });
    const usage = defineKit({ name: "u", requires: [shell], contributes: () => ({ [shell.slots.panels]: { usage: { entry: "./ui/usage.tsx" } } }), install: () => ({ flows: [] }) });
    const fills = await buildUiFills([shell(), usage()], join(box.root, "built"), { root: box.root });
    expect(fills.listed).toEqual([expect.objectContaining({ slot: "shell.panels", key: "usage", url: expect.any(String) })]);
  });

  it("refuses a value field that isn't a string, number or boolean: the view lists fields as they are", () => {
    // @ts-expect-error -- an object field can't ride on the listing.
    expect(() => uiSlotValueWith({ extra: z.object({ a: z.string() }) })).toThrow(/extra/);
    expect(() => uiSlotValueWith({ entry: z.number() })).toThrow(/entry/);
  });

  it("lists the renderers slot's fills under item-renderers.renderers", async () => {
    box.plant(box.root, { "ui/chart.tsx": `export default () => null;` });
    const charts = defineKit({ name: "charts", requires: [itemRenderers], contributes: () => ({ [itemRenderers.slots.renderers]: { "data:chart": { entry: "./ui/chart.tsx" } } }), install: () => ({ flows: [] }) });
    const fills = await buildUiFills([itemRenderers(), charts()], join(box.root, "built"), { root: box.root });
    expect(fills.listed).toEqual([expect.objectContaining({ slot: "item-renderers.renderers", key: "data:chart" })]);
  });
});

describe("serveUiFills", () => {
  const buildUsage = async () => {
    box.plant(box.root, { "ui/usage.tsx": `export default function Usage() { return "usage-fill"; }` });
    return buildUiFills([myApp(), pluginKit("p", { usage: { entry: "./ui/usage.tsx" } })], join(box.root, "built"), { root: box.root });
  };
  const listFills = async (fetch: typeof globalThis.fetch, slotKey: string, init: { userId?: string; cookie?: string } = {}) => {
    const response = await fetch("http://local/api/flows/app-ui/views/fills", {
      method: "POST",
      headers: { "content-type": "application/json", ...(init.cookie !== undefined ? { cookie: init.cookie } : {}) },
      body: JSON.stringify({ ...(init.userId !== undefined ? { userId: init.userId } : {}), input: { slot: slotKey } }),
    });
    if (response.status !== 200) throw new Error(await response.text());
    return ((await response.json()) as { output: { key: string; url: string }[] }).output;
  };

  it("answers a slot's fills through the view, and the built file at its address to the caller the view admits", async () => {
    const served = serveUiFills(await buildUsage());
    const flowState = createFlowState({ kits: [served.kit], adapters: [served.adapter] });
    const fetch = createInProcessFetch(flowState);
    try {
      const listed = await listFills(fetch, "my-app.panels", { userId: "u1" });
      expect(listed.map((fill) => fill.key)).toEqual(["usage"]);
      expect(await listFills(fetch, "my-app.notes", { userId: "u1" })).toEqual([]);

      // With no resolver configured, the caller names itself as it does to the view: the page's user rides on the address.
      const file = await fetch(`http://local${listed[0]!.url}&userId=u1`);
      expect(file.status).toBe(200);
      expect(file.headers.get("content-type")).toMatch(/javascript/);
      // Per caller: no shared cache keeps a fill one caller was allowed.
      expect(file.headers.get("cache-control")).toMatch(/^private\b/);
      const text = await file.text();
      expect(text).toContain("usage-fill");
      // The browser's bundle carries no source map and no path comment: not the fill's source, nor the host's paths.
      expect(text).not.toMatch(/sourceMappingURL/);
      expect(text).not.toMatch(/\/\/ [^\n]*usage\.tsx/);
      expect(text).not.toContain(box.root);
      expect((await fetch(`http://local${UI_FILLS_PATH}9/nope.js?userId=u1`)).status).toBe(404);
    } finally {
      await flowState.dispose();
    }
  });

  it("lists the stylesheet a fill imports beside its module, and serves it at its own address", async () => {
    box.plant(box.root, {
      "ui/styled.tsx": `import "./styled.css";\nexport default function Styled() { return "styled-fill"; }`,
      "ui/styled.css": `.styled-fill { color: rgb(1, 2, 3); }`,
      "ui/plain.tsx": `export default function Plain() { return "plain-fill"; }`,
    });
    const built = await buildUiFills([myApp(), pluginKit("p", { styled: { entry: "./ui/styled.tsx" }, plain: { entry: "./ui/plain.tsx" } })], join(box.root, "built"), { root: box.root });
    const served = serveUiFills(built);
    const flowState = createFlowState({ kits: [served.kit], adapters: [served.adapter] });
    const fetch = createInProcessFetch(flowState);
    try {
      const [styled, plain] = (await listFills(fetch, "my-app.panels", { userId: "u1" })) as { key: string; url: string; css?: string }[];
      // A fill that imports no stylesheet lists none, so the page links nothing for it.
      expect(plain).not.toHaveProperty("css");
      // The stylesheet's address carries the build's hash, as the module's does: a rebuilt fill is never read from a cache.
      expect(styled!.css).toMatch(new RegExp(`^${UI_FILLS_PATH}\\d+/[^/?]+\\.css\\?v=[0-9a-f]+$`));
      expect(styled!.css!.slice(styled!.css!.indexOf("?"))).toBe(styled!.url.slice(styled!.url.indexOf("?")));
      const sheet = await fetch(`http://local${styled!.css}&userId=u1`);
      expect(sheet.status).toBe(200);
      expect(sheet.headers.get("content-type")).toMatch(/^text\/css/);
      expect(await sheet.text()).toMatch(/\.styled-fill\s*\{\s*color:\s*rgb\(1,\s*2,\s*3\)/);
    } finally {
      await flowState.dispose();
    }
  });

  it("refuses a caller the view would refuse, with the answer an unused address gets", async () => {
    const served = serveUiFills(await buildUsage());
    const flowState = createFlowState({ kits: [served.kit], adapters: [served.adapter] });
    const fetch = createInProcessFetch(flowState);
    try {
      const [fill] = await listFills(fetch, "my-app.panels", { userId: "u1" });
      const unused = await fetch(`http://local${UI_FILLS_PATH}9/nope.js?userId=u1`);
      const anonymous = await fetch(`http://local${fill!.url}`);
      expect(anonymous.status).toBe(unused.status);
      expect(await anonymous.text()).toBe(await unused.text());
    } finally {
      await flowState.dispose();
    }
  });

  it("is never on the network with no resolver: the address's claimed user is the development resolver's, on loopback alone", async () => {
    // `serve()` runs this check before it listens on any non-loopback host (`assertNetworkBindIsAuthenticated`), and
    // the serverless adapters on every request; only an explicit `allowUnauthenticated` skips it.
    const open = createFlowState({ kits: [serveUiFills(await buildUsage()).kit] });
    const signedIn = createFlowState({ kits: [serveUiFills(await buildUsage()).kit], resolvePrincipal: () => ({ userId: "alice", orgId: "acme" }) });
    try {
      expect(await networkAuthenticationError(await open.getRouter(), "bind 0.0.0.0")).toMatch(/"app-ui"/);
      expect(await networkAuthenticationError(await signedIn.getRouter(), "bind 0.0.0.0")).toBeUndefined();
    } finally {
      await open.dispose();
      await signedIn.dispose();
    }
  });

  it("fails closed when the resolver throws: the unused address's answer, and the error on the host's log", async () => {
    const served = serveUiFills(await buildUsage());
    const error = vi.spyOn(console, "error").mockImplementation(() => undefined);
    vi.stubEnv("NODE_ENV", "production");
    const flowState = createFlowState({
      kits: [served.kit],
      adapters: [served.adapter],
      resolvePrincipal: () => {
        throw new Error("the identity provider is down");
      },
    });
    const fetch = createInProcessFetch(flowState);
    try {
      const file = await fetch(`http://local${UI_FILLS_PATH}0/usage.js`);
      expect(file.status).toBe(404);
      expect(await file.text()).toBe("No such fill.");
      expect(JSON.stringify(error.mock.calls)).toContain("the identity provider is down");
    } finally {
      vi.unstubAllEnvs();
      error.mockRestore();
      await flowState.dispose();
    }
  });

  it("never hands the address's claimed user to a resolver the host configured", async () => {
    // A configured resolver reads whatever it is given: the `?userId=` stand-in is the development resolver's alone.
    const claims: unknown[] = [];
    const served = serveUiFills(await buildUsage());
    const flowState = createFlowState({
      kits: [served.kit],
      adapters: [served.adapter],
      resolvePrincipal: ({ envelope }) => {
        const claimed = (envelope?.metadata as { body?: { userId?: string } } | undefined)?.body?.userId;
        claims.push(claimed);
        return claimed === undefined ? null : { userId: claimed, orgId: "acme" };
      },
    });
    const fetch = createInProcessFetch(flowState);
    try {
      const file = await fetch(`http://local${UI_FILLS_PATH}0/usage.js?userId=alice`);
      expect(claims.length).toBeGreaterThan(0);
      expect(claims).toEqual(claims.map(() => undefined));
      expect(file.status).toBe(404);
      expect(await file.text()).toBe("No such fill.");
    } finally {
      await flowState.dispose();
    }
  });

  describe("on a host whose resolver reads the page's cookie", () => {
    // What a same-origin `import()` presents: the page's cookie, never an Authorization header.
    const cookieResolver = ({ request }: { request?: Request }) => {
      const who = /(?:^|;\s*)who=([^;]+)/.exec(request?.headers.get("cookie") ?? "")?.[1];
      return who === undefined ? null : { userId: who, orgId: "acme" };
    };
    const pinnedHost = async (pin: { orgId: string; userId?: string }) => {
      const served = serveUiFills(await buildUsage());
      const { flows } = await served.kit.definition.install({ config: undefined, folder: undefined, slots: {} });
      const flowState = createFlowState({ adapters: [served.adapter], resolvePrincipal: cookieResolver });
      flowState.register(flows[0]!, { pin });
      return flowState;
    };

    it("serves the file to a caller inside the app-ui instance's pin, on its cookie", async () => {
      const flowState = await pinnedHost({ orgId: "acme", userId: "alice" });
      const fetch = createInProcessFetch(flowState);
      try {
        const [fill] = await listFills(fetch, "my-app.panels", { cookie: "who=alice" });
        const file = await fetch(`http://local${fill!.url}`, { headers: { cookie: "who=alice" } });
        expect(file.status).toBe(200);
        expect(await file.text()).toContain("usage-fill");
      } finally {
        await flowState.dispose();
      }
    });

    it("refuses an anonymous caller and one outside the pin with one answer, the unused address's", async () => {
      const flowState = await pinnedHost({ orgId: "acme", userId: "alice" });
      const fetch = createInProcessFetch(flowState);
      try {
        const [fill] = await listFills(fetch, "my-app.panels", { cookie: "who=alice" });
        const unused = await fetch(`http://local${UI_FILLS_PATH}9/nope.js`, { headers: { cookie: "who=alice" } });
        const unusedText = await unused.text();
        // A claimed user in the address is no credential on this host.
        for (const request of [
          fetch(`http://local${fill!.url}`),
          fetch(`http://local${fill!.url}&userId=alice`),
          fetch(`http://local${fill!.url}`, { headers: { cookie: "who=mallory" } }),
        ]) {
          const refused = await request;
          expect(refused.status).toBe(unused.status);
          expect(await refused.text()).toBe(unusedText);
        }
      } finally {
        await flowState.dispose();
      }
    });
  });
});
