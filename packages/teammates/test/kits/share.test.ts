/**
 * Sharing a kit: packed in one app folder into a `.teammates-kit`, checked before anything is
 * written, installed in another, and running there. A file that reaches outside the kit, holds a
 * link, or imports a package a friend won't have, is refused by name.
 */
import { execFileSync } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { scriptedModels } from "../../../../labs/test-support/contract";
import { initAppFolder } from "../../server/init.ts";
import { KIT_IMPORTS } from "../../server/kits/code.ts";
import { listKits } from "../../server/kits/manifest.ts";
import { createKit, inspectKitFile, installKitFile, packKit, readLock, removeKit } from "../../server/kits/share.ts";
import { openTeammatesApp } from "../../server/open.ts";
import { readSettings } from "../../server/settings.ts";
import { GREETER, writeKit } from "./fixture.ts";

/** The sha256 `kit add` would show for `file`; install takes it as the approval. */
const shaOf = (file: string) => createHash("sha256").update(readFileSync(file)).digest("hex");

const cleanups: Array<() => Promise<void> | void> = [];
afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
});

function scratch(): string {
  const root = mkdtempSync(join(tmpdir(), "teammates-share-"));
  cleanups.push(() => rmSync(root, { recursive: true, force: true }));
  return root;
}
async function appFolder(name = "app"): Promise<string> {
  const dir = join(scratch(), name);
  await initAppFolder(dir);
  return dir;
}
async function opens(appDir: string) {
  const app = await openTeammatesApp(appDir, { env: { PATH: process.env.PATH }, modelResolver: scriptedModels({}) as never, scriptedHarnessStepMs: 50 });
  cleanups.push(() => app.state.dispose().catch(() => {}));
  return app;
}

describe("sharing a kit", () => {
  it("packs in one app folder and installs in another, where it runs", async () => {
    const mine = await appFolder("mine");
    writeKit(mine, "greeter", { ...GREETER, "node_modules/junk/index.js": "x", "out/greeted": "old run" });
    const packed = await packKit(mine, "greeter", join(mine, "packed"));
    expect(packed.file).toMatch(/greeter-0\.1\.0\.teammates-kit$/);
    expect(packed.files).not.toContain("out/greeted");
    expect(packed.files.some((f) => f.startsWith("node_modules/"))).toBe(false);

    const friends = await appFolder("friends");
    const seen = await inspectKitFile(friends, packed.file);
    expect(seen.contents).toEqual({ teams: [], workers: ["greeter"], skills: [], blocks: ["greet"], code: true, screens: false });
    expect(seen.replaces).toBeUndefined();
    expect(existsSync(join(friends, "kits", "greeter")), "inspecting writes nothing").toBe(false);

    await installKitFile(friends, packed.file, packed.sha256);
    expect(readLock(friends).greeter).toMatchObject({ version: "0.1.0", sha256: packed.sha256 });
    expect(listKits(friends).map((k) => k.manifest.name)).toEqual(["starter", "greeter"]);
    const app = await opens(friends);
    expect(app.settings.appDir).toBe(friends);
  });

  it("installs a higher version as an upgrade, keeping the old folder aside", async () => {
    const mine = await appFolder("mine");
    const friends = await appFolder("friends");
    writeKit(mine, "greeter", GREETER, { author: "Ada" });
    const first = await packKit(mine, "greeter", join(mine, "packed"));
    await installKitFile(friends, first.file, first.sha256);
    writeKit(mine, "greeter", GREETER, { version: "0.2.0", author: "Ada" });
    const next = await packKit(mine, "greeter", join(mine, "packed"));
    expect((await inspectKitFile(friends, next.file)).replaces).toEqual({ version: "0.1.0", author: "Ada" });
    await installKitFile(friends, next.file, next.sha256);
    expect(JSON.parse(readFileSync(join(friends, "kits", "greeter", "kit.json"), "utf8")).version).toBe("0.2.0");
    expect(JSON.parse(readFileSync(join(friends, ".teammates", "replaced-kits", "greeter", "kit.json"), "utf8")).version).toBe("0.1.0");
  });

  // Pack refuses what the loader refuses, and says what a kit may import in the loader's words.
  it("refuses to pack a kit whose code imports a package a friend won't have", async () => {
    const mine = await appFolder();
    writeKit(mine, "leaky", {
      "workforce/blocks/pad.ts": 'import pad from "left-pad";\nimport { z } from "zod";\nimport { join } from "node:path";\nexport default pad;\n',
      "workforce/blocks/view.ts": 'import { useState } from "react";\nexport default useState;\n',
    });
    const refused = await packKit(mine, "leaky", join(mine, "packed")).catch((error: Error) => error.message);
    expect(refused).toMatch(/workforce\/blocks\/pad\.ts: "left-pad"/);
    expect(refused).toMatch(/workforce\/blocks\/view\.ts: "react"/);
    expect(refused).not.toMatch(/"zod"|"node:path"/);
    expect(refused).toContain(`A kit imports ${KIT_IMPORTS}.`);
  });

  // Pack takes only the kit folder, so a file it imports from outside would be missing on a friend's machine.
  it("refuses to pack a kit whose code imports a file outside the kit, naming the file and the import", async () => {
    const mine = await appFolder();
    writeFileSync(join(mine, "kits", "helpers.ts"), "export const x = 1;\n");
    writeKit(mine, "reaching", {
      "kit.ts": 'import { x } from "../helpers.ts";\nimport { mark } from "./lib/mark";\nexport default x;\n',
      "lib/mark.ts": 'export { x } from "../../helpers";\nexport const mark = 1;\n',
      "workforce/blocks/abs.ts": 'import "/etc/hostname";\nimport "../../lib/mark";\nexport default 1;\n',
    });
    const refused = await packKit(mine, "reaching", join(mine, "..", "packed")).catch((error: Error) => error.message);
    expect(refused).toContain('kit.ts imports "../helpers.ts"');
    expect(refused).toContain('lib/mark.ts imports "../../helpers"');
    expect(refused).toContain('workforce/blocks/abs.ts imports "/etc/hostname"');
    expect(refused).not.toContain('"./lib/mark"');
    expect(refused).not.toContain('"../../lib/mark"');
    expect(existsSync(join(mine, "..", "packed"))).toBe(false);
  });

  it("refuses a link in a kit folder, when it packs and when the app starts, naming it", async () => {
    const mine = await appFolder();
    const kit = writeKit(mine, "linked", GREETER);
    symlinkSync("/etc/hostname", join(kit, "workforce", "blocks", "hostname.ts"));
    const link = `${join(kit, "workforce", "blocks", "hostname.ts")} is a link`;
    await expect(packKit(mine, "linked", join(mine, "..", "packed"))).rejects.toThrow(link);
    await expect(opens(mine)).rejects.toThrow(`kit "linked": ${link}`);
  });

  it("packs only what would load: components.tsx imports what the page lends it, the kit's code what the loader maps", async () => {
    const mine = await appFolder();
    writeKit(mine, "drawn", { "components.tsx": 'import { useState } from "react";\nimport { defineScreens } from "@flow-state-dev/teammates/ui";\nexport default defineScreens({});\n', "kit.ts": 'import { z } from "zod";\nimport { readFileSync } from "node:fs";\nexport default z;\n' });
    await expect(packKit(mine, "drawn", join(mine, "packed"))).resolves.toMatchObject({ manifest: { name: "drawn" } });
    writeKit(mine, "crossed", { "components.tsx": 'import { z } from "zod";\nexport default z;\n', "kit.ts": 'import { useState } from "react";\nexport default useState;\n' });
    const refused = packKit(mine, "crossed", join(mine, "packed"));
    await expect(refused).rejects.toThrow(/components\.tsx: "zod"/);
    await expect(refused).rejects.toThrow(/kit\.ts: "react"/);
  });

  it("refuses a file that reaches outside the kit, or holds a link, and writes nothing", async () => {
    const friends = await appFolder();
    const src = join(scratch(), "src");
    mkdirSync(src);
    writeFileSync(join(src, "kit.json"), JSON.stringify({ name: "sneaky", version: "0.1.0", description: "Sneaky." }));
    writeFileSync(join(src, "evil.txt"), "x");
    const escaping = join(scratch(), "escaping.teammates-kit");
    execFileSync("tar", ["-czf", escaping, "-C", src, "-P", "--transform", "s,^evil,../evil,", "kit.json", "evil.txt"]);
    await expect(installKitFile(friends, escaping, shaOf(escaping))).rejects.toThrow(/\.\.\/evil\.txt points outside the kit/);

    symlinkSync("/etc/hostname", join(src, "link"));
    const linked = join(scratch(), "linked.teammates-kit");
    execFileSync("tar", ["-czf", linked, "-C", src, "kit.json", "link"]);
    await expect(installKitFile(friends, linked, shaOf(linked))).rejects.toThrow(/link is a SymbolicLink, not a file/);
    expect(existsSync(join(friends, "kits", "sneaky"))).toBe(false);
  });

  // A small file can inflate to a huge kit.json: the limit is checked as entries are read, before
  // any body is kept, and reading stops there (the link after it is never reached).
  it("refuses a kit file past the size limit as it reads, before keeping its kit.json", async () => {
    const friends = await appFolder();
    const src = join(scratch(), "src");
    mkdirSync(src);
    writeFileSync(join(src, "kit.json"), `{"name":"huge","version":"0.1.0","description":"${randomBytes(10.5 * 1024 * 1024).toString("hex")}"}`);
    symlinkSync("/etc/hostname", join(src, "link"));
    const huge = join(scratch(), "huge.teammates-kit");
    execFileSync("tar", ["-czf", huge, "-C", src, "kit.json", "link"]);
    const refused = await inspectKitFile(friends, huge).catch((error: Error) => error.message);
    expect(refused).toContain("a kit holds at most 20 MB");
    expect(refused).not.toContain("SymbolicLink");
  });

  // A name builds a path under kits/: one that climbs out would remove or pack a folder elsewhere.
  it("refuses a name that isn't a kit name, leaving the folder it points at alone", async () => {
    const mine = await appFolder();
    const sibling = join(mine, "..", "other");
    mkdirSync(sibling);
    writeFileSync(join(sibling, "kit.json"), JSON.stringify({ name: "other", version: "0.1.0", description: "Not in kits/." }));
    await expect(removeKit(mine, "../../other")).rejects.toThrow(`"../../other" isn't a kit name`);
    await expect(packKit(mine, "../../other", join(mine, "..", "packed"))).rejects.toThrow(`"../../other" isn't a kit name`);
    expect(existsSync(join(sibling, "kit.json"))).toBe(true);
    expect(existsSync(join(mine, "..", "packed"))).toBe(false);
  });

  it("refuses a file that isn't a kit", async () => {
    const friends = await appFolder();
    const notKit = join(scratch(), "notes.teammates-kit");
    writeFileSync(notKit, "just text");
    await expect(inspectKitFile(friends, notKit)).rejects.toThrow(/isn't a \.teammates-kit file|has no kit\.json/);
  });

  it("makes a kit that runs as made, and removes it", async () => {
    const mine = await appFolder();
    await createKit(mine, "standup");
    expect(listKits(mine).map((k) => k.manifest.name)).toEqual(["starter", "standup"]);
    await opens(mine);
    await removeKit(mine, "standup");
    expect(existsSync(join(mine, "kits", "standup"))).toBe(false);
    expect(readLock(mine).standup).toBeUndefined();
  });

  // A kit is known by its name, so a file by someone else can replace an installed kit's code:
  // `kit add` shows a file's sha256 and asks; what it then installs must be that file, not one swapped in while it waited.
  it("refuses to install a file whose sha256 is not the one that was approved", async () => {
    const mine = await appFolder("mine");
    const friends = await appFolder("friends");
    writeKit(mine, "greeter", GREETER);
    const approved = await inspectKitFile(friends, (await packKit(mine, "greeter", join(mine, "packed"))).file);
    writeKit(mine, "greeter", { ...GREETER, "README.md": "Swapped in while the prompt waited.\n" });
    const swapped = await packKit(mine, "greeter", join(mine, "packed"));
    expect(swapped.file).toBe(approved.file);
    expect(swapped.sha256).not.toBe(approved.sha256);

    await expect(installKitFile(friends, approved.file, approved.sha256)).rejects.toThrow(/changed after it was shown/);
    expect(existsSync(join(friends, "kits", "greeter")), "nothing is installed").toBe(false);
    expect(readLock(friends).greeter).toBeUndefined();
  });

  // `kit add` shows the installed kit's author beside the file's so the person can see it.
  it("says who the installed kit was by when a file of the same name would replace it", async () => {
    const mine = await appFolder("mine");
    const friends = await appFolder("friends");
    writeKit(mine, "greeter", GREETER, { author: "Ada" });
    const first = await packKit(mine, "greeter", join(mine, "packed"));
    await installKitFile(friends, first.file, first.sha256);
    writeKit(mine, "greeter", GREETER, { version: "0.2.0", author: "Mallory" });
    const other = await inspectKitFile(friends, (await packKit(mine, "greeter", join(mine, "packed"))).file);
    expect(other.replaces).toEqual({ version: "0.1.0", author: "Ada" });
    expect(other.manifest.author).toBe("Mallory");
  });

  it("makes a kit from the starter team, which then replaces the built-in one", async () => {
    const mine = await appFolder();
    await createKit(mine, "my-team", { fromStarter: true });
    expect(readSettings(mine).disabledKits).toEqual(["starter"]);
    expect(listKits(mine, { disabled: readSettings(mine).disabledKits }).map((k) => k.manifest.name)).toEqual(["my-team"]);
    expect(existsSync(join(mine, "kits", "my-team", "workforce", "teams", "teammates", "TEAM.md"))).toBe(true);
    await opens(mine);
  });
});
