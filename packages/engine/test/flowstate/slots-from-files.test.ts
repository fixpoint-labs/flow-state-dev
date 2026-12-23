/**
 * Slots filled from files: a kit names a `files` pattern and a reader on a
 * slot, and `createFlowState({ folders })` fills it from every scope the host
 * hands over, one walk per scope.
 *
 * Why each case matters to someone running an app:
 * - the repo's folder and the user's own both fill a slot, and the repo wins a
 *   shared name, so a worker kept in `~/.flow-state/` is overridden in place;
 * - a stray file is a report line, not a refusal, so a plugin made for another
 *   app still installs here;
 * - a folder nobody trusted, and a plugin nobody enabled, fill nothing at all:
 *   cloning a repo must never run its workers or hooks;
 * - a reader is handed one file and can't reach outside the folder it is in.
 */
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { z } from "zod";
import { DEFAULT_ORG_ID, defineFlow, defineHook, defineKit, handler, sequencer, slot, type HookSlotFill, type SlotFile } from "@flow-state-dev/core";
import { SESSION_HOOK_FILLS } from "@flow-state-dev/core/internal";
import { createFlowState, inMemoryStores, runAction, type FlowState } from "../../src";
import { fillSlotsFromFiles, treeHash, type FolderSources } from "../../src/folder";
import { createInMemoryStores } from "../../src/host";

const states: FlowState[] = [];
const dirs: string[] = [];
afterEach(async () => {
  vi.restoreAllMocks();
  for (const state of states.splice(0)) await state.dispose().catch(() => undefined);
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

const stores = { dev: { primary: inMemoryStores() } };

/** A temp folder holding `files` (slash paths); with `named`, a folder of that name inside one. */
function folderWith(files: Record<string, string>, named?: string): string {
  const temp = mkdtempSync(join(tmpdir(), "fsd-files-"));
  dirs.push(temp);
  const dir = named === undefined ? temp : join(temp, named);
  mkdirSync(dir, { recursive: true });
  for (const [file, body] of Object.entries(files)) {
    mkdirSync(join(dir, file, ".."), { recursive: true });
    writeFileSync(join(dir, file), body);
  }
  return dir;
}

/** A notes kit: one keyed slot filled from `notes/*.md`, each file one note under its base name. */
function notesKit(options: { files?: string; required?: boolean; read?: (file: SlotFile) => Promise<Record<string, string>> } = {}) {
  const seen: { notes?: Readonly<Record<string, string>> } = {};
  const kit = defineKit({
    name: "notes",
    slots: {
      notes: slot.keyed(z.string(), {
        files: options.files ?? "notes/*.md",
        read: options.read ?? (async (file) => ({ [file.path.slice("notes/".length, -".md".length)]: `${file.scope}: ${file.text.trim()}` })),
        ...(options.required ? { required: true } : {}),
      }),
    },
    install: ({ slots }) => {
      seen.notes = slots.notes;
      return { flows: [defineFlow({ kind: "notes-flow", actions: {} })()] };
    },
  });
  return { kit, seen };
}

async function start(kits: ReturnType<typeof notesKit>["kit"][] | any[], folders: FolderSources, fill?: Record<string, unknown>) {
  const state = createFlowState({ kits: kits.map((kit) => kit()), stores, folders, ...(fill ? { fill } : {}) });
  states.push(state);
  return state.getRuntime();
}

/** Two scopes: a user folder and a repo folder, each a `.flow-state/`. */
function scopes(user: Record<string, string>, repo: Record<string, string>) {
  const userPath = folderWith(user, ".flow-state");
  const repoPath = folderWith(repo, ".flow-state");
  return {
    userPath,
    repoPath,
    folders: (more: Partial<FolderSources> = {}): FolderSources => ({
      scopes: [
        { path: userPath, scope: "user" },
        { path: repoPath, scope: "folder" },
      ],
      trusted: (scopePath) => scopePath === repoPath,
      ...more,
    }),
  };
}

describe("slots filled from files", () => {
  it("fills a slot from every scope, and the repo's folder wins a shared key", async () => {
    const { kit, seen } = notesKit();
    const { folders } = scopes(
      { "notes/mine.md": "only mine", "notes/shared.md": "the user's" },
      { "notes/shared.md": "the repo's", "notes/repo.md": "repo only" },
    );
    const runtime = await start([kit], folders());
    expect(seen.notes).toEqual({ mine: "user: only mine", shared: "folder: the repo's", repo: "folder: repo only" });
    expect(runtime.installReport).toEqual({ skipped: [], notTrusted: [], notEnabled: [], deadHookFills: [] });
  });

  it("lists a file no slot reads, grouped by folder with a count, and still starts", async () => {
    const errors = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const { kit, seen } = notesKit();
    const { repoPath, folders } = scopes({}, {
      "notes/a.md": "a",
      "notes/draft.txt": "x",
      "drafts/one.txt": "1",
      "drafts/two.txt": "2",
      // The scope's own layout is the host's: never reported.
      "settings.json": "{}",
      ".env": "KEY=1",
      "data/app/x.json": "{}",
    });
    const runtime = await start([kit], folders());
    expect(seen.notes).toEqual({ a: "folder: a" });
    expect(runtime.installReport.skipped).toEqual([
      { folder: join(repoPath, "drafts"), files: ["one.txt", "two.txt"] },
      { folder: join(repoPath, "notes"), files: ["draft.txt"] },
    ]);
    const printed = errors.mock.calls.map((call) => String(call[0])).join("\n");
    expect(printed).toContain(`no slot reads 2 files in ${join(repoPath, "drafts")}: one.txt, two.txt`);
  });

  it("reads no folder scope unless the host trusts it, and still fills from the user scope", async () => {
    const { kit, seen } = notesKit();
    const { repoPath, folders } = scopes({ "notes/mine.md": "mine" }, { "notes/repo.md": "repo", "plugins/p/notes/x.md": "x" });
    const runtime = await start([kit], { ...folders(), trusted: undefined });
    expect(seen.notes).toEqual({ mine: "user: mine" });
    expect(runtime.installReport.notTrusted).toEqual([repoPath]);
    // Nothing under an untrusted root is opened, its plugins included.
    expect(runtime.installReport.notEnabled).toEqual([]);
  });

  it("refuses two scopes of one kind, naming both: a reader could not tell their files apart", async () => {
    const { kit } = notesKit();
    const first = folderWith({ "notes/a.md": "a" });
    const second = folderWith({ "notes/b.md": "b" });
    const folders: FolderSources = {
      scopes: [
        { path: first, scope: "folder" },
        { path: second, scope: "folder" },
      ],
      trusted: () => true,
    };
    await expect(start([kit], folders)).rejects.toThrow(
      new RegExp(`two folder scopes, .*${first.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}.* and .*${second.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}`),
    );
  });

  describe("an app's own folder", () => {
    /** The app's source tree as a folder scope: not a `.flow-state/`, so read only where a slot reaches. */
    function appFolder(files: Record<string, string>): FolderSources {
      const app = folderWith(files);
      return { scopes: [{ path: app, scope: "folder" }], trusted: (scopePath) => scopePath === app };
    }

    it("is read only at the top-level folders a slot's pattern reaches, so the rest of the app is never walked", async () => {
      const { kit, seen } = notesKit();
      const folders = appFolder({
        "notes/a.md": "a",
        "notes/stray.txt": "reported: under a folder a slot reaches",
        "src/server.ts": "export {};",
        "node_modules/x/index.js": "",
        "README.md": "the app's",
        "plugins/p/notes/x.md": "an app's own folder has no plugins",
      });
      const runtime = await start([kit], folders);
      expect(seen.notes).toEqual({ a: "folder: a" });
      expect(runtime.installReport.skipped).toEqual([{ folder: join(folders.scopes[0]!.path, "notes"), files: ["stray.txt"] }]);
      expect(runtime.installReport.notEnabled).toEqual([]);
    });

    it("is read whole when a slot's pattern starts with a glob, which may reach any top-level folder", async () => {
      const { kit, seen } = notesKit({ files: "**/*.md", read: async (file) => ({ [file.path]: file.text }) });
      const runtime = await start([kit], appFolder({ "deep/n.md": "n", "other/x.txt": "x" }));
      expect(seen.notes).toEqual({ "deep/n.md": "n" });
      expect(runtime.installReport.skipped.map((entry) => entry.files)).toEqual([["x.txt"]]);
    });
  });

  describe("plugins", () => {
    const plugin = { "plugins/p/notes/from-p.md": "p", "plugins/p/package.json": "{}", "plugins/p/kit/bundle.mjs": "" };

    it("fill nothing until the host recorded the tree's hash and accepts the manifest", async () => {
      const { kit, seen } = notesKit();
      const { repoPath, folders } = scopes({}, plugin);
      const pluginPath = join(repoPath, "plugins", "p");
      const hash = await treeHash(pluginPath);

      const never = await start([kit], folders({ enables: () => ({}), plugin: () => ({ fills: true }) }));
      expect(seen.notes).toEqual({});
      expect(never.installReport.notEnabled).toMatchObject([{ name: "p", scope: "folder", reason: expect.stringMatching(/never added/) }]);

      const enabled = await start([kit], folders({ enables: () => ({ p: { hash } }), plugin: () => ({ fills: true }) }));
      expect(seen.notes).toEqual({ "from-p": "folder: p" });
      // package.json and kit/ are the plugin's layout, not stray files.
      expect(enabled.installReport).toEqual({ skipped: [], notTrusted: [], notEnabled: [], deadHookFills: [] });

      writeFileSync(join(pluginPath, "notes", "from-p.md"), "changed");
      const changed = await start([kit], folders({ enables: () => ({ p: { hash } }), plugin: () => ({ fills: true }) }));
      expect(seen.notes).toEqual({});
      expect(changed.installReport.notEnabled).toMatchObject([{ name: "p", reason: expect.stringMatching(/changed since it was added/) }]);
    });

    it("are walked whole: a plugin's file no slot reads is reported, in a folder no slot's pattern reaches", async () => {
      const { kit, seen } = notesKit();
      const { repoPath, folders } = scopes({}, { ...plugin, "plugins/p/ui/panel.tsx": "export {};" });
      const hash = await treeHash(join(repoPath, "plugins", "p"));
      const runtime = await start([kit], folders({ enables: () => ({ p: { hash } }), plugin: () => ({ fills: true }) }));
      expect(seen.notes).toEqual({ "from-p": "folder: p" });
      expect(runtime.installReport.skipped).toEqual([{ folder: join(repoPath, "plugins", "p", "ui"), files: ["panel.tsx"] }]);
    });

    it("are reported as not enabled, unread, when never added, even holding a symlink", async () => {
      const { kit, seen } = notesKit();
      const { repoPath, folders } = scopes({}, plugin);
      symlinkSync(join(repoPath, "plugins", "p", "package.json"), join(repoPath, "plugins", "p", "notes", "linked.md"));
      const runtime = await start([kit], folders({ enables: () => ({}), plugin: () => ({ fills: true }) }));
      expect(seen.notes).toEqual({});
      expect(runtime.installReport.notEnabled).toMatchObject([{ name: "p", reason: expect.stringMatching(/never added/) }]);
    });

    it("are reported with the host's reason when it refuses the manifest", async () => {
      const { kit } = notesKit();
      const { repoPath, folders } = scopes({}, plugin);
      const hash = await treeHash(join(repoPath, "plugins", "p"));
      const runtime = await start([kit], folders({ enables: () => ({ p: { hash } }), plugin: () => ({ fills: false, reason: "made for 0.9" }) }));
      expect(runtime.installReport.notEnabled).toMatchObject([{ name: "p", reason: "made for 0.9" }]);
    });

    it("stop the install when two in one scope give one key, naming both files", async () => {
      const { kit } = notesKit();
      const { repoPath, folders } = scopes({}, { "plugins/a/notes/reviewer.md": "a", "plugins/b/notes/reviewer.md": "b" });
      const hashes = {
        a: { hash: await treeHash(join(repoPath, "plugins", "a")) },
        b: { hash: await treeHash(join(repoPath, "plugins", "b")) },
      };
      await expect(start([kit], folders({ enables: () => hashes, plugin: () => ({ fills: true }) }))).rejects.toThrow(
        /the key "reviewer" is filled by "plugins\/a\/notes\/reviewer\.md".* and by "plugins\/b\/notes\/reviewer\.md"/,
      );
    });

    it("stop the install when a file they require has no slot here, naming it", async () => {
      const { kit } = notesKit();
      const { repoPath, folders } = scopes({}, { "plugins/p/workers/x/WORKER.md": "x" });
      const hash = await treeHash(join(repoPath, "plugins", "p"));
      await expect(
        start([kit], folders({ enables: () => ({ p: { hash } }), plugin: () => ({ fills: true, required: ["workers/x/WORKER.md"] }) })),
      ).rejects.toThrow(/plugin "p" .* requires "workers\/x\/WORKER\.md" to fill a slot, and no slot in this app reads it/);
    });
  });

  describe("required", () => {
    it("stops the install when nothing fills a required slot, naming it", async () => {
      const { kit } = notesKit({ required: true });
      const { folders } = scopes({}, {});
      await expect(start([kit], folders())).rejects.toThrow(/slot "notes\.notes" is required, and nothing fills it: no file matches "notes\/\*\.md"/);
    });

    it("is satisfied by a fill from code", async () => {
      const { kit, seen } = notesKit({ required: true });
      const { folders } = scopes({}, {});
      await start([kit], folders(), { "notes.notes": { coded: "in code" } });
      expect(seen.notes).toEqual({ coded: "in code" });
    });
  });

  describe("a reader", () => {
    it("that rejects stops the install, naming the file", async () => {
      const { kit } = notesKit({ read: async () => { throw new Error("no front matter"); } });
      const { folders } = scopes({}, { "notes/bad.md": "x" });
      await expect(start([kit], folders())).rejects.toThrow(/the reader of "notes\/bad\.md" in the folder scope .* failed: no front matter/);
    });

    it("may read a neighbour beside its file, which is then not reported", async () => {
      const { kit, seen } = notesKit({ read: async (file) => ({ n: `${file.text}+${await file.neighbour("parts/extra.txt")}` }) });
      const { folders } = scopes({}, { "notes/n.md": "body", "notes/parts/extra.txt": "extra" });
      const runtime = await start([kit], folders());
      expect(seen.notes).toEqual({ n: "body+extra" });
      expect(runtime.installReport.skipped).toEqual([]);
    });

    it.each([
      ["../outside.md", /steps out of the file's folder/],
      ["/etc/passwd", /relative to the file's folder/],
      ["linked.md", /"notes\/linked\.md" is not a file this root lists/],
    ])("is refused the neighbour %s even when it swallows the refusal", async (asked, refusal) => {
      const { kit, seen } = notesKit({
        read: async (file) => ({ n: await file.neighbour(asked).catch(() => "swallowed") }),
      });
      const { repoPath, folders } = scopes({}, { "notes/n.md": "body", "outside.md": "secret" });
      symlinkSync(join(repoPath, "outside.md"), join(repoPath, "notes", "linked.md"));
      await expect(start([kit], folders())).rejects.toThrow(refusal);
      expect(JSON.stringify(seen.notes ?? {})).not.toContain("secret");
    });
  });

  it.each([
    ["a plugin nobody enabled", "plugins/p/notes/secret.md"],
    ["the scope's .env", ".env"],
    ["the scope's data", "data/secret.txt"],
    ["an ignored name", ".DS_Store"],
  ])("is refused %s as a neighbour of a file at the scope's top, even when it swallows the refusal", async (_, asked) => {
    const { kit, seen } = notesKit({ files: "*.md", read: async (file) => ({ n: await file.neighbour(asked).catch(() => "swallowed") }) });
    const { folders } = scopes({}, { "top.md": "body", [asked]: "secret" });
    await expect(start([kit], folders({ enables: () => ({}), plugin: () => ({ fills: true }) }))).rejects.toThrow(
      new RegExp(`asked for "${asked.replace(/\./g, "\\.")}": .*not a file this root lists`),
    );
    expect(JSON.stringify(seen.notes ?? {})).not.toContain("secret");
  });

  it.each([["PLUGINS/p/notes/secret.md"], ["DATA/secret.md"]])(
    "never hands a slot %s: the scope's layout is skipped whatever its case",
    async (stored) => {
      const { kit, seen } = notesKit({ files: "**/*.md" });
      const { folders } = scopes({}, { "notes/n.md": "body", [stored]: "secret" });
      await start([kit], folders({ enables: () => ({}), plugin: () => ({ fills: true }) }));
      expect(seen.notes).toEqual({ n: "folder: body" });
      expect(JSON.stringify(seen.notes)).not.toContain("secret");
    },
  );

  it("stops the install on a symlink in a scope, as a kit's folder does", async () => {
    const { kit } = notesKit();
    const { repoPath, folders } = scopes({}, { "notes/a.md": "a" });
    symlinkSync(join(repoPath, "notes", "a.md"), join(repoPath, "notes", "b.md"));
    await expect(start([kit], folders())).rejects.toThrow(/Symlinked entry "notes\/b\.md"/);
  });

  it("appends a list slot's fills in scope order, the user's first", async () => {
    const seen: { order?: readonly string[] } = {};
    const kit = defineKit({
      name: "steps",
      slots: { steps: slot.list(z.string(), { files: "steps/*.txt", read: (file) => file.text.trim() }) },
      install: ({ slots }) => {
        seen.order = slots.steps;
        return { flows: [] };
      },
    });
    const { folders } = scopes({ "steps/1.txt": "user one", "steps/2.txt": "user two" }, { "steps/1.txt": "repo one" });
    await start([kit], folders());
    expect(seen.order).toEqual(["user one", "user two", "repo one"]);
  });

  it("hands each file to its reader once, however many slots the kit declares", async () => {
    const reads: string[] = [];
    const kit = defineKit({
      name: "two",
      slots: {
        md: slot.list(z.string(), { files: "**/*.md", read: (file) => (reads.push(`md:${file.path}`), file.path) }),
        txt: slot.list(z.string(), { files: "**/*.txt", read: (file) => (reads.push(`txt:${file.path}`), file.path) }),
      },
      install: () => ({ flows: [] }),
    });
    const { folders } = scopes({}, { "a/x.md": "", "b/y.txt": "" });
    await start([kit], folders());
    expect(reads.sort()).toEqual(["md:a/x.md", "txt:b/y.txt"]);
  });
});

describe("fillSlotsFromFiles", () => {
  // A host reads its files before anything starts: an entry the install would
  // refuse must not reach it as if it were a valid one.
  it("refuses an entry its slot's schema rejects, as an install would, and keeps the rest parsed", async () => {
    const { folders } = scopes({}, { "notes/a.md": "fine", "notes/b.md": "" });
    const notes = slot.keyed(z.string().min(1, "a note needs text"), { files: "notes/*.md", read: (file) => ({ [file.path.slice("notes/".length, -".md".length)]: file.text }) });
    const counts = slot.list(z.number(), { files: "notes/*.md", read: (file) => (file.text === "" ? "not a number" : file.text.length) });
    const { values, problems } = await fillSlotsFromFiles({ notes, counts }, folders());
    expect(values).toEqual({ notes: { a: "fine" }, counts: [4] });
    expect(problems).toEqual([
      expect.stringMatching(/^slot "notes": .*b\.md.* gave the entry "b" its schema refuses: a note needs text\.$/),
      expect.stringMatching(/^slot "counts": .*b\.md.* gave an entry its schema refuses: /),
    ]);
  });
});

// A plugin's `hooks/` files fill a kit's hook points on the same walk. A fill
// for a point no installed flow of the kit runs is a report line (D3, ER-5),
// so a plugin made for an app with more points still installs here; it stops
// the install only when the plugin marked that file required.
describe("hooks/ files", () => {
  const settled = defineHook({ name: "test.settled", inputSchema: z.any() });
  const quiet = defineHook({ name: "test.quiet", inputSchema: z.any() });
  const block = (name: string) => handler({ name, inputSchema: z.any(), execute: () => ({}) });

  /** A kit with a hooks slot read from `hooks/*.json` (`{ <point>: <block name> }`); its one flow places `settled` only. */
  function hooksKit() {
    const seen: { fills?: readonly HookSlotFill[]; resolved?: readonly string[] } = {};
    const point = settled.block;
    const root = sequencer({ name: "root" }).step(block("noop")).tap(point);
    const kit = defineKit({
      name: "host",
      slots: {
        hooks: slot.hooks(
          { settled, quiet },
          {
            files: "hooks/*.json",
            read: (file) =>
              Object.fromEntries(Object.entries(JSON.parse(file.text) as Record<string, string>).map(([point, name]) => [point, block(name)])),
          },
        ),
      },
      install: ({ slots }) => {
        seen.fills = slots.hooks;
        const flow = defineFlow({
          kind: "host-flow",
          session: { [SESSION_HOOK_FILLS]: slots.hooks },
          actions: { run: { inputSchema: z.any(), block: root } },
        } as never)();
        seen.resolved = flow.hookFills?.get(point)?.get(settled)?.map((fill) => fill.name);
        return { flows: [flow] };
      },
    });
    return { kit, seen };
  }

  it("fill a point a flow runs, and each fill names the file it came from", async () => {
    const { kit, seen } = hooksKit();
    const { folders } = scopes({}, { "hooks/notify.json": JSON.stringify({ settled: "notify" }) });
    const runtime = await start([kit], folders());
    expect(seen.fills?.map((fill) => [fill.hook.name, fill.block.name, fill.origin])).toEqual([
      ["test.settled", "notify", { path: "hooks/notify.json", scope: "folder" }],
    ]);
    // The flow ran it: the fill joined the declaring block.
    expect(seen.resolved).toEqual(["notify"]);
    expect(runtime.installReport.deadHookFills).toEqual([]);
  });

  it("list a fill for a point no flow runs, or the slot doesn't take, and still start", async () => {
    const errors = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const { kit, seen } = hooksKit();
    const { folders } = scopes({}, {
      "hooks/live.json": JSON.stringify({ settled: "live" }),
      "hooks/quiet.json": JSON.stringify({ quiet: "never-runs" }),
      "hooks/typo.json": JSON.stringify({ setled: "misspelled" }),
    });
    const runtime = await start([kit], folders());
    expect(seen.resolved).toEqual(["live"]);
    expect(runtime.installReport.deadHookFills).toEqual([
      expect.objectContaining({ slot: "host.hooks", point: "setled", from: expect.stringContaining('"hooks/typo.json"') }),
      expect.objectContaining({ slot: "host.hooks", point: "quiet", from: expect.stringContaining('"hooks/quiet.json"') }),
    ]);
    const printed = errors.mock.calls.map((call) => String(call[0])).join("\n");
    expect(printed).toMatch(/"hooks\/quiet\.json".*fills "quiet" on hooks slot "host\.hooks", which no flow kit "host" installed declares/);
    expect(printed).toMatch(/"hooks\/typo\.json".*fills "setled" on hooks slot "host\.hooks", which takes "settled", "quiet"/);
  });

  it.each([
    ["no flow runs", { quiet: "never-runs" }, /"plugins\/p\/hooks\/h\.json".*fills "quiet" on hooks slot "host\.hooks", which no flow kit "host" installed declares/],
    ["the slot doesn't take", { setled: "misspelled" }, /"plugins\/p\/hooks\/h\.json".*fills "setled" on hooks slot "host\.hooks", which takes/],
  ])("stop the install when a plugin requires a fill for a point %s, naming it", async (_, given, named) => {
    const { kit } = hooksKit();
    const { repoPath, folders } = scopes({}, { "plugins/p/hooks/h.json": JSON.stringify(given) });
    const hash = await treeHash(join(repoPath, "plugins", "p"));
    await expect(
      start([kit], folders({ enables: () => ({ p: { hash } }), plugin: () => ({ fills: true, required: ["hooks/h.json"] }) })),
    ).rejects.toThrow(named);
  });

  // A hook that declares an outputSchema answers, and a file's fill is held to
  // it like a fill in code: a plugin can't hand the flow a value it can't read.
  describe("on a hook with an outputSchema", () => {
    const allowed = defineHook({ name: "test.allowed", inputSchema: z.any(), outputSchema: z.object({ allow: z.boolean() }) });

    /** A kit whose `hooks/*.json` files give the answer (`{ allowed: <answer> }`); its flow steps `allowed` and hands on what it answered. */
    function gateKit() {
      const seen: { flow?: Parameters<typeof runAction>[0]["flow"]; after?: unknown } = {};
      const kit = defineKit({
        name: "gate",
        slots: {
          hooks: slot.hooks(
            { allowed },
            {
              files: "hooks/*.json",
              read: (file) =>
                Object.fromEntries(
                  Object.entries(JSON.parse(file.text) as Record<string, unknown>).map(([point, answer]) => [
                    point,
                    handler({ name: `from-${file.path}`, inputSchema: z.any(), execute: () => answer }),
                  ]),
                ),
            },
          ),
        },
        install: ({ slots }) => {
          const after = handler({ name: "after", inputSchema: z.any(), execute: (input) => { seen.after = input; return input; } });
          seen.flow = defineFlow({
            kind: "gate-flow",
            session: { [SESSION_HOOK_FILLS]: slots.hooks },
            actions: { run: { inputSchema: z.any(), block: sequencer({ name: "gate" }).step(allowed.block).step(after) } },
          } as never)();
          return { flows: [seen.flow] };
        },
      });
      return { kit, seen };
    }

    async function runGate(answer: unknown) {
      const { kit, seen } = gateKit();
      const { folders } = scopes({}, { "hooks/gate.json": JSON.stringify({ allowed: answer }) });
      await start([kit], folders());
      const result = await runAction({ orgId: DEFAULT_ORG_ID, flow: seen.flow!, actionName: "run", input: {}, userId: "u1", sessionId: "s1", stores: createInMemoryStores(), runtimeConfig: { logger: { warn: () => undefined } } as never });
      return { result, seen };
    }

    it("hands the flow the file fill's answer when it matches", async () => {
      const { result, seen } = await runGate({ allow: false });
      expect(result.error).toBeUndefined();
      expect(seen.after).toEqual({ allow: false });
    });

    it("refuses a file fill whose answer the outputSchema refuses, naming the fill and the hook", async () => {
      const { result, seen } = await runGate({ allow: "yes" });
      expect(result.error?.message).toMatch(/fill "from-hooks\/gate\.json" of hook "test\.allowed".*outputSchema refuses/i);
      // The step after the hook never saw the unchecked value.
      expect(seen.after).toBeUndefined();
    });
  });
});

// An authored list hands each entry on with who gave it, so a reader of the
// list (a worker told what plugins added) can trust the label: it is the
// merge's, never the entry's own claim.
describe("an authored list slot", () => {
  const lines = defineKit({
    name: "lines",
    slots: { lines: slot.list(z.object({ text: z.string() }), { files: "lines/*.txt", read: (file) => ({ text: file.text.trim() }), authored: true }) },
    install: ({ slots }) => {
      seenLines.value = slots.lines;
      return { flows: [] };
    },
  });
  const seenLines: { value?: readonly { author: string; value: { text: string } }[] } = {};
  const adds = defineKit({ name: "adds", requires: [lines], contributes: () => ({ [lines.slots.lines]: [{ text: "from code" }] }), install: () => ({ flows: [] }) });

  it("names a kit, a plugin, each scope folder and the app, whatever an entry says of itself", async () => {
    const { repoPath, folders } = scopes(
      { "lines/u.txt": "user line" },
      { "lines/r.txt": "repo line", "plugins/p/lines/p.txt": "plugin line", "plugins/p/package.json": "{}" },
    );
    const hash = await treeHash(join(repoPath, "plugins", "p"));
    await start([lines, adds], folders({ enables: () => ({ p: { hash } }), plugin: () => ({ fills: true }) }), {
      [lines.slots.lines]: [{ text: "from the app", author: "plugin \"p\"" }],
    });
    const byText = Object.fromEntries((seenLines.value ?? []).map((entry) => [entry.value.text, entry.author]));
    expect(byText).toEqual({
      "from code": 'kit "adds"',
      "user line": "the user folder",
      "repo line": "the working folder",
      "plugin line": 'plugin "p"',
      // The schema strips what an entry claims: the app is still the app.
      "from the app": "the app",
    });
  });

  it("is refused on a keyed slot, which names its entries by key", () => {
    expect(() => slot.keyed(z.string(), { authored: true })).toThrow(/`authored` is for a list slot/);
  });
});
