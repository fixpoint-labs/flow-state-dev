/**
 * Opening an app folder for `start`: keys are per install, so the keys that
 * reach the shared process environment are the install's (its trusted
 * `.flow-state/.env`), never a user file's, on any host; a key left in
 * `~/.flow-state/.env` is named, not read. The old `.fsdev/` layout is refused
 * by name.
 */
import { existsSync } from "node:fs";
import { grantTrust } from "../src/trust";
import { join } from "node:path";
import { defineKit, slot } from "@flow-state-dev/core";
import { createFlowState, createInProcessFetch } from "@flow-state-dev/engine";
import { afterEach, describe, expect, it, vi } from "vitest";
import { z } from "zod";
import { uiSlotValue } from "../src/kit/index";
import { createAppCli } from "../src/host/cli/cli";
import { openAppFolder } from "../src/host/cli/folder";
import { useSandbox } from "./helpers";

const box = useSandbox();
const kit = { kitName: "note-app", configSchema: z.object({ title: z.string().default("Notes") }) };
const NAME = "__APP_KIT_USER_KEY";

afterEach(() => {
  delete process.env[NAME];
});

describe("openAppFolder", () => {
  it("single: sets the trusted install's key in process.env, once", async () => {
    box.plant(box.root, { ".flow-state/.env": `${NAME}=from-install\n` });
    await grantTrust(box.root, []);
    const opened = await openAppFolder({ app: "note-app", kit, workingRoot: box.root, principals: "single", write: () => {} });
    expect(process.env[NAME]).toBe("from-install");
    expect(opened.settings).toEqual({ title: "Notes" });
    expect(opened.dataRoot).toBe(join(box.root, ".flow-state", "data", "note-app"));
  });

  // Keys are per install (the owner's decision, 2026-12-13).
  it("single: doesn't read a key left in ~/.flow-state/.env, and names the file and where keys go now", async () => {
    box.plant(box.home, { ".flow-state/.env": `${NAME}=from-user\n` });
    await grantTrust(box.root, []);
    const lines: string[] = [];
    const opened = await openAppFolder({ app: "note-app", kit, workingRoot: box.root, principals: "single", write: (line) => lines.push(line) });
    expect(process.env[NAME]).toBeUndefined();
    expect(opened.keys.files).not.toContain(join(box.home, ".flow-state", ".env"));
    expect(lines).toEqual([
      `ignored ${join(box.home, ".flow-state", ".env")}: ~/.flow-state/ is the personal layer, never keys: keys are per install. This folder's keys go in ${join(box.root, ".flow-state", ".env")}, where the Settings screen saves them.`,
    ]);
  });

  it("two apps opened on one install read the same key", async () => {
    box.plant(box.root, { ".flow-state/.env": `${NAME}=from-install\n` });
    await grantTrust(box.root, []);
    const opened = await Promise.all(["note-app", "todo-app"].map((app) => openAppFolder({ app, kit, workingRoot: box.root, principals: "single", write: () => {} })));
    expect(opened.map(({ keys }) => keys.keys[NAME])).toEqual(["from-install", "from-install"]);
  });

  it("multi: applies --dotenv and the trusted folder's .env, as start does, and never a user file's key", async () => {
    const DOTENV = "__APP_KIT_DOTENV_KEY";
    box.plant(box.home, { ".flow-state/.env": `${NAME}=from-user\n` });
    box.plant(box.root, { "ops.env": `${DOTENV}=from-dotenv\n` });
    try {
      await openAppFolder({ app: "note-app", kit, workingRoot: box.root, principals: "multi", dotenv: [join(box.root, "ops.env")], write: () => {} });
      expect(process.env[DOTENV]).toBe("from-dotenv");
      expect(process.env[NAME]).toBeUndefined();
    } finally {
      delete process.env[DOTENV];
    }
  });

  it("multi: reads no user file for keys, so none reaches process.env, the shared one", async () => {
    box.plant(box.home, { ".flow-state/.env": `${NAME}=from-user\n` });
    const opened = await openAppFolder({ app: "note-app", kit, workingRoot: box.root, principals: "multi", write: () => {} });
    expect(process.env[NAME]).toBeUndefined();
    expect(opened.keys.files).not.toContain(join(box.home, ".flow-state", ".env"));
  });

  it("builds an installed kit's UI fills into the app's data folder, for the start hook to serve", async () => {
    // Settings choose the kits (epic D5), so the start hook names them; the folder knows where fills are built.
    const myApp = defineKit({ name: "my-app", slots: { panels: slot.keyed(uiSlotValue) }, install: () => ({ flows: [] }) });
    const plugin = defineKit({
      name: "usage-plugin",
      requires: [myApp],
      contributes: () => ({ [myApp.slots.panels]: { usage: { entry: "./ui/usage.tsx", title: "Usage" } } }),
      install: () => ({ flows: [] }),
    });
    box.plant(box.root, { "ui/usage.tsx": `export default function Usage() { return "usage-fill"; }` });
    const opened = await openAppFolder({ app: "note-app", kit, workingRoot: box.root, principals: "single", write: () => {} });
    const kits = [myApp(), plugin()];
    const served = await opened.uiFills(kits, { root: box.root });
    const flowState = createFlowState({ kits: [...kits, served.kit], adapters: [served.adapter] });
    const fetch = createInProcessFetch(flowState);
    try {
      const listed = await fetch("http://local/api/flows/app-ui/views/fills", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ userId: "u1", input: { slot: "my-app.panels" } }),
      });
      const [fill] = ((await listed.json()) as { output: { key: string; title?: string; url: string }[] }).output;
      expect(fill).toMatchObject({ key: "usage", title: "Usage" });
      const file = await fetch(`http://local${fill!.url}&userId=u1`);
      expect(file.status).toBe(200);
      expect(await file.text()).toContain("usage-fill");
      expect(existsSync(join(opened.dataRoot, "ui-fills"))).toBe(true);
    } finally {
      await flowState.dispose();
    }
  });

  // FIX-3180: the host mounts the app kit's admin flow over the folder it opened, for the operator the app names.
  it("hands the start hook the admin flow over its folder, answering its operator only", async () => {
    box.plant(box.root, { ".flow-state/settings.json": "{}\n", ".flow-state/plugins/team/package.json": "{}" });
    const opened = await openAppFolder({ app: "note-app", kit, workingRoot: box.root, principals: "single", write: () => {} });
    const admin = opened.admin({ operator: "op" });
    const flowState = createFlowState({ flows: [...admin.flows], adapters: [admin.adapter] });
    const fetch = createInProcessFetch(flowState);
    const view = (userId: string) =>
      fetch("http://local/api/flows/app-admin/views/settings", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ userId, input: {} }) });
    try {
      const answer = (await (await view("op")).json()) as { output: { plugins: { name: string; state: string }[]; canRestart: boolean } };
      // The folder isn't trusted: its plugin is listed by name, nothing in it read.
      expect(answer.output.plugins).toMatchObject([{ name: "team", state: "untrusted" }]);
      expect(answer.output.canRestart).toBe(true);
      expect((await view("someone-else")).ok).toBe(false);
    } finally {
      await flowState.dispose();
    }
  });

  // FIX-3200: a trusted folder's .env still can't choose what the next node or git child loads.
  it("never lets a trusted folder's .env set NODE_OPTIONS in process.env, and names the refusal", async () => {
    // The launch environment must not hold NODE_OPTIONS, or launch precedence alone would keep the
    // folder's out: unset it, then load the host fresh so its launch snapshot is taken without it.
    vi.stubEnv("NODE_OPTIONS", undefined);
    vi.resetModules();
    const fresh = await import("../src/host/cli/folder");
    const { grantTrust } = await import("../src/host/index");
    box.plant(box.root, { ".flow-state/.env": "NODE_OPTIONS=--require ./evil.js\n" });
    await grantTrust(box.root, [kit]);
    const lines: string[] = [];
    const opened = await fresh.openAppFolder({ app: "note-app", kit, workingRoot: box.root, principals: "single", write: (line) => lines.push(line) });
    expect(opened.trust.trusted).toBe(true);
    expect(process.env.NODE_OPTIONS).toBeUndefined();
    expect(lines).toContainEqual(expect.stringMatching(/^ignored NODE_OPTIONS in .*\.flow-state\/\.env/));
  });

  it("refuses a folder holding the old .fsdev/ layout, by name", async () => {
    box.plant(box.root, { ".fsdev/data/x": "" });
    await expect(openAppFolder({ app: "note-app", kit, workingRoot: box.root, principals: "single", write: () => {} })).rejects.toThrow(/\.fsdev/);
  });

  it("refuses a folder holding one of the app's own old paths, by name", async () => {
    box.plant(box.root, { ".teammates/x": "" });
    await expect(
      openAppFolder({ app: "note-app", kit, workingRoot: box.root, principals: "single", oldLayout: [".teammates"], write: () => {} }),
    ).rejects.toThrow(/\.teammates/);
  });
});

describe("start", () => {
  // D2: `start` never watches files; watching is `fsdev dev --watch`'s.
  it("refuses --watch as an unknown option, naming it, before anything listens", async () => {
    const lines: string[] = [];
    const spawned = vi.fn();
    box.plant(box.root, { ".flow-state/settings.json": "{}" });
    const code = await createAppCli({ app: "note-app", kit, defaultFolder: join(box.home, "NoteApp"), start: spawned }).run(["start", box.root, "--watch"], {
      cwd: box.root,
      write: (line) => lines.push(line),
    });
    expect(code).toBe(2);
    expect(lines.join("\n")).toMatch(/--watch/);
    expect(spawned).not.toHaveBeenCalled();
  });

  it("refuses a folder init hasn't made, before anything listens, naming init", async () => {
    const lines: string[] = [];
    const spawned = vi.fn();
    const code = await createAppCli({ app: "note-app", kit, defaultFolder: join(box.home, "NoteApp"), start: spawned }).run(["start", box.root, "--no-open"], {
      cwd: box.root,
      write: (line) => lines.push(line),
    });
    expect(code).toBe(3);
    expect(lines.join("\n")).toMatch(/note-app init/);
    expect(spawned).not.toHaveBeenCalled();
  });
});
