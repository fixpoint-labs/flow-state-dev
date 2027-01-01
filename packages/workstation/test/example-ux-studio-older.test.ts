/** `ux-studio`'s import of ideas that earlier versions left in run folders: taken into the brainstorm's files, and the folders left as they were. */
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, relative } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { BlockContext } from "@flow-state-dev/core/types";
import { pictureIn } from "../../../plugins/ux-studio/kit/files";
import { importOlder, tell } from "../../../plugins/ux-studio/kit/older";
import { brainstormSchema } from "../../../plugins/ux-studio/kit/schema";

const KEY = `b-30da565d4149_${"a".repeat(24)}`;
const OTHER = `b-30da565d4149_${"b".repeat(24)}`;
const PIXEL = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8/5+hHgAHggJ/PchI7wAAAABJRU5ErkJggg==", "base64");

const screen = { id: "s-1", label: "Orders", at: 1, size: "desktop" as const, width: 1440, height: 900, url: null, copied: false };
const idea = (id: string) => ({ id, screen: "s-1", title: id, why: "", changes: [], effort: "small" as const, width: 1440, height: 900, noPicture: "It couldn't be drawn." });
const round = (n: number, key: string) => ({ n, at: n, note: "", from: null, screens: ["s-1"], key, coder: null, task: null, ideas: [idea(`i${n}-1`), idea(`i${n}-2`)], failed: null, endedAt: n });
const brainstorm = (id: string, rounds: ReturnType<typeof round>[], sample = false) =>
  brainstormSchema.parse({ id, title: `Ideas ${id}`, wish: "", by: "user", at: 1, rev: 1, screens: [screen], rounds, builds: [], chosen: [], seen: 0, sample });

/** The two resources a brainstorm is kept in, in memory, as the host keeps them. */
function app(brainstorms: ReturnType<typeof brainstorm>[]) {
  const files = new Map<string, Uint8Array>();
  const held = (key: string) => ({
    path: `ux-studio-files/${key}`,
    readFile: async () => ({ bytes: files.get(key)!, mediaType: "", filename: key }),
    writeFile: async (file: { bytes: Uint8Array }) => void files.set(key, file.bytes),
  });
  const ctx = {
    user: { identity: { userId: "alice" } },
    resources: {
      uxStudio: { getOptional: async (id: string) => brainstorms.filter((one) => one.id === id).map((state) => ({ state }))[0] },
      uxStudioFiles: {
        getOptional: async (key: string) => (files.has(key) ? held(key) : undefined),
        getOrCreate: async (key: string) => held(key),
        list: async (prefix: string) => [...files.keys()].filter((key) => key.startsWith(prefix)).map(held),
        delete: async (key: string) => void files.delete(key),
      },
    },
  } as unknown as BlockContext;
  return { ctx, files };
}

let temp: string;
beforeEach(() => void (temp = mkdtempSync(join(tmpdir(), "ux-studio-older-"))));
afterEach(() => rmSync(temp, { recursive: true, force: true }));
// A machine with Chrome would photograph the pages; this one is told there is none, so what is checked is the same everywhere.
beforeEach(() => void (process.env.UX_STUDIO_BROWSER = join(tmpdir(), "no-such-browser")));
afterEach(() => void delete process.env.UX_STUDIO_BROWSER);

/** A run folder as an earlier UX Studio left it, with a set named `key` of two ideas, and `more` beside them. */
function run(name: string, key: string, more: Record<string, string | Buffer> = {}) {
  const set = join(temp, name, ".flow-state/data/harness-manager/ux-studio", key);
  mkdirSync(set, { recursive: true });
  const told = [
    { file: "idea-1.html", screen: "s-1", title: "Search on top", why: "It is what people come for.", changes: ["A search field"], effort: "small" },
    { file: "idea-2.html", screen: "s-1", title: "Two columns", why: "", changes: [], effort: "large" },
  ];
  const files = { "idea-1.html": "<h1>Search</h1>", "idea-2.html": "<h1>Columns</h1>", "ideas.json": JSON.stringify(told), ...more };
  for (const [file, body] of Object.entries(files)) writeFileSync(join(set, file), body);
  return join(temp, name);
}
/** Every file under `folder` with what is in it. */
const snapshot = (folder: string) => Object.fromEntries(readdirSync(folder, { recursive: true, withFileTypes: true }).filter((one) => one.isFile()).map((one) => [relative(folder, join(one.parentPath, one.name)), readFileSync(join(one.parentPath, one.name)).toString("base64")]));
const text = (bytes: Uint8Array | undefined) => Buffer.from(bytes ?? []).toString();

describe("importing ideas from earlier run folders", () => {
  it("keeps a set's pages, and a picture it came with, where the brainstorm's files are, and changes nothing where it read them", async () => {
    const from = run("ui-ideas-a", KEY, { "i1-1.png": PIXEL });
    const before = snapshot(from);
    const { ctx, files } = app([brainstorm("b-30da565d4149", [round(1, KEY)])]);

    const done = await importOlder(ctx, from);

    expect(done.skipped).toEqual([]);
    expect(done.imported).toMatchObject([{ brainstorm: "b-30da565d4149", set: KEY, ideas: 2 }]);
    const kept = (name: string) => files.get(`b-30da565d4149/${KEY}/${name}`);
    expect(text(kept("idea-1.html"))).toBe("<h1>Search</h1>");
    // Under the idea's own name too, for a later set that goes on from it.
    expect(text(kept("i1-1.html"))).toBe("<h1>Search</h1>");
    expect(text(kept("i1-2.html"))).toBe("<h1>Columns</h1>");
    // It is what the page shows for the idea.
    expect(await pictureIn(ctx, `b-30da565d4149/${KEY}`, "i1-1")).toMatch(/^data:image\/png;base64,/);
    // One that came with no picture, and can't be photographed here, has none to show.
    expect(await pictureIn(ctx, `b-30da565d4149/${KEY}`, "i1-2")).toBeNull();
    expect(done.imported[0]!.withoutPicture).toBe(1);
    expect(snapshot(from)).toEqual(before);
  });

  it("leaves alone a set that no brainstorm of the user's lists, the sample's, and one its brainstorm has no such set of, and says why", async () => {
    const from = run("ui-ideas-b", KEY);
    run("ui-ideas-b", OTHER);
    run("ui-ideas-b", `b-ffffffffffff_${"c".repeat(24)}`);
    // Not a set's name at all.
    mkdirSync(join(from, ".flow-state/data/harness-manager/ux-studio/notes"), { recursive: true });
    const sample = `b-5a3f0000aaaa_${"d".repeat(24)}`;
    run("ui-ideas-b", sample);
    const { ctx, files } = app([brainstorm("b-30da565d4149", [round(1, KEY)]), brainstorm("b-5a3f0000aaaa", [round(1, sample)], true)]);

    const done = await importOlder(ctx, from);

    expect(done.imported.map((one) => one.set)).toEqual([KEY]);
    expect(done.skipped.map((one) => [one.folder.slice(-24), one.why])).toEqual([
      ["b".repeat(24), '"Ideas b-30da565d4149" has no such set.'],
      ["d".repeat(24), "That brainstorm is the sample."],
      ["c".repeat(24), "There is no brainstorm of this id here."],
    ]);
    expect([...files.keys()].every((key) => key.startsWith(`b-30da565d4149/${KEY}/`))).toBe(true);
    expect(tell(done)).toMatch(/Took in 2 ideas from 1 sets\..*\nLeft 3 alone:/s);
  });

  it("finds runs in folders of folders, keeps the first copy of a set found twice, and looks in no dependencies", async () => {
    const backup = join(temp, "backup");
    const copy = (name: string, key: string, html: string) => run(`backup/${name}`, key, { "idea-1.html": html });
    copy("a-first", KEY, "<h1>First</h1>");
    copy("b-second", KEY, "<h1>Second</h1>");
    copy("node_modules/pkg", KEY, "<h1>Dependency</h1>");
    copy(".temp/deep/er", OTHER, "<h1>Deeper</h1>");
    const { ctx, files } = app([brainstorm("b-30da565d4149", [round(1, KEY), round(2, OTHER)])]);

    const done = await importOlder(ctx, backup);

    expect(done.imported.map((one) => one.set).sort()).toEqual([KEY, OTHER]);
    expect(text(files.get(`b-30da565d4149/${KEY}/idea-1.html`))).toBe("<h1>First</h1>");
    expect(text(files.get(`b-30da565d4149/${OTHER}/idea-1.html`))).toBe("<h1>Deeper</h1>");
  });

  it("finds runs kept under a folder that holds sets itself, as a project's own does", async () => {
    const project = run("project", KEY);
    run("project/.flow-state/data/workstation/runs/one", OTHER);
    const { ctx } = app([brainstorm("b-30da565d4149", [round(1, KEY), round(2, OTHER)])]);

    expect((await importOlder(ctx, project)).imported.map((one) => one.set)).toEqual([KEY, OTHER]);
  });

  it("goes on to the other sets when one can't be taken in, and says which", async () => {
    const from = run("ui-ideas-d", KEY);
    run("ui-ideas-d", OTHER);
    const { ctx, files } = app([brainstorm("b-30da565d4149", [round(1, KEY), round(2, OTHER)])]);
    const held = (ctx.resources as unknown as { uxStudioFiles: { getOrCreate: (key: string) => Promise<unknown> } }).uxStudioFiles;
    const create = held.getOrCreate;
    held.getOrCreate = async (key) => {
      if (key.includes(KEY)) throw new Error("The disk is full.");
      return create(key);
    };

    const done = await importOlder(ctx, from);

    expect(done.imported.map((one) => one.set)).toEqual([OTHER]);
    expect(done.skipped).toMatchObject([{ why: "It couldn't be taken in: The disk is full." }]);
    expect(text(files.get(`b-30da565d4149/${OTHER}/idea-1.html`))).toBe("<h1>Search</h1>");
  });

  it("is the same when it is run again", async () => {
    const from = run("ui-ideas-c", KEY, { "i1-1.png": PIXEL });
    const { ctx, files } = app([brainstorm("b-30da565d4149", [round(1, KEY)])]);
    await importOlder(ctx, from);
    const once = new Map(files);
    await importOlder(ctx, from);
    expect(files).toEqual(once);
  });

  it("says when there is nothing in a folder", async () => {
    const { ctx, files } = app([]);
    mkdirSync(join(temp, "empty"));
    expect(tell(await importOlder(ctx, join(temp, "empty")))).toBe("No run folders with UX Studio sets were found there.");
    expect(tell(await importOlder(ctx, join(temp, "missing")))).toBe("No run folders with UX Studio sets were found there.");
    expect(files.size).toBe(0);
  });
});
