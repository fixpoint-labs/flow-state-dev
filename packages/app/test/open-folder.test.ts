/**
 * Opening an app folder for `start`: which keys reach the shared process
 * environment depends on how many principals the host serves, and the old
 * `.fsdev/` layout is refused by name.
 */
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { z } from "zod";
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
  it("single: sets the user's key in process.env, once", async () => {
    box.plant(box.home, { ".flow-state/.env": `${NAME}=from-user\n` });
    const opened = await openAppFolder({ app: "note-app", kit, workingRoot: box.root, principals: "single", write: () => {} });
    expect(process.env[NAME]).toBe("from-user");
    expect(opened.settings).toEqual({ title: "Notes" });
    expect(opened.dataRoot).toBe(join(box.root, ".flow-state", "data", "note-app"));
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

  it("multi: leaves every user file's key out of process.env, the shared one", async () => {
    box.plant(box.home, { ".flow-state/.env": `${NAME}=from-user\n` });
    const opened = await openAppFolder({ app: "note-app", kit, workingRoot: box.root, principals: "multi", write: () => {} });
    expect(process.env[NAME]).toBeUndefined();
    expect(() => opened.models()("openai/gpt-6-luna")).toThrow(/principal/);
  });

  it("refuses a folder holding the old .fsdev/ layout, by name", async () => {
    box.plant(box.root, { ".fsdev/data/x": "" });
    await expect(openAppFolder({ app: "note-app", kit, workingRoot: box.root, principals: "single", write: () => {} })).rejects.toThrow(/\.fsdev/);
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
