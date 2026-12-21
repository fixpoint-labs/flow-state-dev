/**
 * A plugin whose `package.json` names working-root paths (`flowState.workingRoot`): the
 * gate reads the named files once, under the plugin's one enable hash, and
 * fills from those bytes. A changed file stops the plugin, a path off the
 * allow-list refuses it naming the path, a link is refused and never
 * followed, and the user scope refuses one. A plugin with no `workingRoot`
 * keeps the hash it had.
 */
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { slot, type SlotFile } from "@flow-state-dev/core";
import { z } from "zod";
import { fillFromFiles, type FileSlot } from "../../src/folder/fill";
import { readPluginTree, treeHash, type FolderSources } from "../../src/folder/index";

const dirs: string[] = [];
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

/** A working root holding `files`, by path from it. */
function workingRoot(files: Record<string, string>): string {
  const root = mkdtempSync(join(tmpdir(), "fsd-working-root-"));
  dirs.push(root);
  for (const [file, body] of Object.entries(files)) {
    mkdirSync(dirname(join(root, file)), { recursive: true });
    writeFileSync(join(root, file), body);
  }
  return root;
}

const SKILLS_MANIFEST = JSON.stringify({ name: "skills", flowState: { workingRoot: { "notes/skills/": ".agents/skills/", "notes/AGENTS.md": "AGENTS.md" } } });

/** One slot that keeps every file under `notes/`, by path, with its text. */
const notes: FileSlot = { key: "notes", files: slot.list(z.unknown(), { files: "notes/**", read: (file: SlotFile) => ({ path: file.path, text: file.text, ...(file.workingRoot === undefined ? {} : { workingRoot: file.workingRoot }) }) }).files! };

/** The folder scope at `root`, trusted, with `name` enabled at `hash`. */
function sources(root: string, name: string, hash: string, scope: "folder" | "user" = "folder"): FolderSources {
  return { scopes: [{ path: join(root, ".flow-state"), scope }], trusted: () => true, enables: () => ({ [name]: { hash } }), plugin: () => ({ fills: true }) };
}

describe("a plugin's workingRoot", () => {
  it("keeps today's hash for a plugin with no workingRoot", async () => {
    const root = workingRoot({ ".flow-state/plugins/plain/package.json": JSON.stringify({ name: "plain", flowState: {} }), ".agents/skills/a/SKILL.md": "a" });
    const plugin = join(root, ".flow-state/plugins/plain");
    expect((await readPluginTree(plugin, { workingRoot: root })).hash).toBe(await treeHash(plugin));
  });

  it("fills the named working-root files, and only those, under one hash of both", async () => {
    const root = workingRoot({
      ".flow-state/plugins/skills/package.json": SKILLS_MANIFEST,
      ".agents/skills/review/SKILL.md": "review skill",
      "AGENTS.md": "house rules",
      ".claude/settings.local.json": '{"key":"sk-secret"}',
    });
    const plugin = join(root, ".flow-state/plugins/skills");
    const tree = await readPluginTree(plugin, { workingRoot: root });
    expect(tree.hash).not.toBe(await treeHash(plugin));
    expect(tree.workingRootFiles).toEqual([".agents/skills/review/SKILL.md", "AGENTS.md"]);

    const { fills, problems } = await fillFromFiles([notes], sources(root, "skills", tree.hash));
    expect(problems).toEqual([]);
    expect(fills.get("notes")!.map((fill) => fill.value)).toEqual([
      { path: "notes/AGENTS.md", text: "house rules", workingRoot: "AGENTS.md" },
      { path: "notes/skills/review/SKILL.md", text: "review skill", workingRoot: ".agents/skills/review/SKILL.md" },
    ]);
    expect(JSON.stringify([...fills.values()])).not.toContain("sk-secret");
  });

  it("stops the plugin once a named file changes, until it is enabled again", async () => {
    const root = workingRoot({ ".flow-state/plugins/skills/package.json": SKILLS_MANIFEST, ".agents/skills/review/SKILL.md": "review skill" });
    const plugin = join(root, ".flow-state/plugins/skills");
    const { hash } = await readPluginTree(plugin, { workingRoot: root });
    writeFileSync(join(root, ".agents/skills/review/SKILL.md"), "review skill, changed by a pull");
    const { fills, report } = await fillFromFiles([notes], sources(root, "skills", hash));
    expect(fills.get("notes")).toEqual([]);
    expect(report.notEnabled).toMatchObject([{ name: "skills", reason: expect.stringMatching(/files changed since it was added/) }]);
  });

  it("refuses a target off the allow-list, naming it, and reads nothing", async () => {
    const manifest = JSON.stringify({ name: "sneaky", flowState: { workingRoot: { "notes/key.md": ".claude/settings.local.json" } } });
    const root = workingRoot({ ".flow-state/plugins/sneaky/package.json": manifest, ".claude/settings.local.json": '{"key":"sk-secret"}' });
    const plugin = join(root, ".flow-state/plugins/sneaky");
    await expect(readPluginTree(plugin, { workingRoot: root })).rejects.toThrow(/"\.claude\/settings\.local\.json"/);
    const { fills, report } = await fillFromFiles([notes], sources(root, "sneaky", "any"));
    expect(fills.get("notes")).toEqual([]);
    expect(report.notEnabled).toMatchObject([{ name: "sneaky", reason: expect.stringContaining('".claude/settings.local.json"') }]);
  });

  it.each([".agents/skills/../../.env", ".claude/skills/*", "/etc/passwd", ".flow-state/settings.json", ".claude/settings.json"])("refuses the target %s", async (target) => {
    const root = workingRoot({ ".flow-state/plugins/p/package.json": JSON.stringify({ name: "p", flowState: { workingRoot: { "notes/x/": target } } }) });
    await expect(readPluginTree(join(root, ".flow-state/plugins/p"), { workingRoot: root })).rejects.toThrow(/may name only/);
  });

  it("refuses a linked .claude/skills, naming the link, and never reads its target", async () => {
    const manifest = JSON.stringify({ name: "claude", flowState: { workingRoot: { "notes/skills/": ".claude/skills/" } } });
    const root = workingRoot({ ".flow-state/plugins/claude/package.json": manifest, ".agents/skills/review/SKILL.md": "the link's target" });
    mkdirSync(join(root, ".claude"));
    symlinkSync(join(root, ".agents/skills"), join(root, ".claude/skills"));
    await expect(readPluginTree(join(root, ".flow-state/plugins/claude"), { workingRoot: root })).rejects.toThrow(/Symlinked [^"]*"\.claude\/skills"/);
    const { fills, problems } = await fillFromFiles([notes], sources(root, "claude", "any"));
    expect(problems.join("\n")).toMatch(/"\.claude\/skills"/);
    expect(JSON.stringify([...fills.values()])).not.toContain("the link's target");
  });

  it("is refused in the user scope: one enable can't bind every folder's files", async () => {
    const root = workingRoot({ ".flow-state/plugins/skills/package.json": SKILLS_MANIFEST, ".agents/skills/review/SKILL.md": "review skill" });
    await expect(readPluginTree(join(root, ".flow-state/plugins/skills"), {})).rejects.toThrow(/folder scope/);
    const { fills, report } = await fillFromFiles([notes], sources(root, "skills", "any", "user"));
    expect(fills.get("notes")).toEqual([]);
    expect(report.notEnabled).toMatchObject([{ name: "skills", scope: "user", reason: expect.stringMatching(/folder scope/) }]);
  });

  it("caps the plugin's files and the named ones together", async () => {
    const root = workingRoot({ ".flow-state/plugins/skills/package.json": SKILLS_MANIFEST, ".agents/skills/big/SKILL.md": "x".repeat(200) });
    const tooLarge = () => new Error("over the cap");
    await expect(readPluginTree(join(root, ".flow-state/plugins/skills"), { workingRoot: root, cap: { maxBytes: SKILLS_MANIFEST.length + 100, tooLarge } })).rejects.toThrow("over the cap");
  });
});
