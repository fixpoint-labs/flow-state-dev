/**
 * Kit Builder's files: what its tools read and write in an app folder. It writes only inside one kit
 * in `kits/`, only the files a kit can hold, and never the folder's settings, keys or data, the
 * built-in starter team, or anything a link points at. It may read the starter team's files, as
 * examples. Each refusal names what it refused, and leaves the folder as it was. The host place's
 * own tests (`@flow-state-dev/workspace`) cover every way out of a folder; these prove each tool
 * goes through one.
 */
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { initAppFolder } from "../../server/init.ts";
import { builderKits, createBuilderKit, deleteKitFile, kitFiles, MAX_KIT_FILE_BYTES, readKitFile, writeKitFile } from "../../server/kits/builder.ts";
import { KitError } from "../../server/kits/manifest.ts";
import { createKit } from "../../server/kits/share.ts";

const cleanups: Array<() => void> = [];
afterEach(() => {
  for (const cleanup of cleanups.splice(0).reverse()) cleanup();
});

/** A new app folder with kit `notes` made in it, as the Kits screen makes one. */
async function appWithKit(): Promise<{ root: string; appDir: string; kit: string }> {
  const root = mkdtempSync(join(tmpdir(), "teammates-builder-"));
  cleanups.push(() => rmSync(root, { recursive: true, force: true }));
  const appDir = join(root, "app");
  await initAppFolder(appDir);
  const kit = await createKit(appDir, "notes");
  return { root, appDir, kit };
}

/** What `run` threw, which must be a KitError. */
async function refusal(run: () => unknown): Promise<string> {
  const error = await Promise.resolve().then(run).then(
    () => undefined,
    (e: unknown) => e,
  );
  expect(error, "refused").toBeInstanceOf(KitError);
  return (error as KitError).message;
}

const WORKER = "workforce/teams/teammates/workers/scribe/WORKER.md";

describe("Kit Builder's files", () => {
  it("writes a file in a kit, reads it back, and lists it among the kit's files", async () => {
    const { appDir, kit } = await appWithKit();
    const text = "---\nname: Scribe\ndescription: Takes notes.\n---\n\nYou take notes.\n";
    expect(await writeKitFile(appDir, "notes", WORKER, text)).toEqual({ path: `kits/notes/${WORKER}`, bytes: Buffer.byteLength(text), created: true });
    expect(readFileSync(join(kit, WORKER), "utf8")).toBe(text);
    expect(await readKitFile(appDir, "notes", WORKER)).toEqual({ path: `kits/notes/${WORKER}`, content: text });
    expect(await kitFiles(appDir, "notes")).toContain(WORKER);
    expect((await writeKitFile(appDir, "notes", WORKER, "changed")).created, "a second write changes the file").toBe(false);
    await deleteKitFile(appDir, "notes", WORKER);
    expect(existsSync(join(kit, WORKER))).toBe(false);
  });

  it("lists every kit, the built-in one marked, with its files", async () => {
    const { appDir } = await appWithKit();
    const kits = await builderKits(appDir);
    expect(kits.map((k) => [k.name, k.builtIn, k.enabled])).toEqual([
      ["starter", true, true],
      ["notes", false, true],
    ]);
    expect(kits[0]!.files).toContain("workforce/teams/teammates/TEAM.md");
    expect(kits[1]!.files).toEqual(expect.arrayContaining(["kit.json", "kit.ts", "README.md"]));
  });

  it("reads the starter team's files, as examples, and refuses to change them", async () => {
    const { appDir } = await appWithKit();
    expect((await readKitFile(appDir, "starter", "workforce/teams/teammates/TEAM.md")).content).toContain("name: Teammates");
    expect(await refusal(() => writeKitFile(appDir, "starter", "workforce/teams/teammates/TEAM.md", "mine"))).toMatch(/starter.*built-in/);
    expect(await refusal(() => deleteKitFile(appDir, "starter", "workforce/teams/teammates/TEAM.md"))).toMatch(/starter.*built-in/);
    expect((await readKitFile(appDir, "starter", "workforce/teams/teammates/TEAM.md")).content).toContain("name: Teammates");
    expect(await refusal(() => readKitFile(appDir, "starter", "workforce/../../package.json")), "the starter team is read through a place too").toMatch(/escapes/);
  });

  it("refuses a path that steps out of the kit, or isn't written as a path in it, and writes nothing", async () => {
    const { appDir, root } = await appWithKit();
    const before = readFileSync(join(appDir, "teammates.json"), "utf8");
    for (const path of ["../../teammates.json", "workforce/../../../teammates.json", "../other/kit.json", ""]) {
      expect(await refusal(() => writeKitFile(appDir, "notes", path, "{}")), path).toMatch(/escapes/);
    }
    expect(await refusal(() => readKitFile(appDir, "notes", "../../teammates.json"))).toMatch(/escapes/);
    expect(await refusal(() => deleteKitFile(appDir, "notes", "../../teammates.json"))).toMatch(/escapes/);
    // A place reads "/x" as "x" and "a\\b" as "a/b"; a kit's paths are written the way it lists them.
    for (const path of ["/etc/passwd", join(root, "elsewhere.md"), "C:/x.md", "workforce\\x.md"]) {
      expect(await refusal(() => writeKitFile(appDir, "notes", path, "{}")), path).toMatch(/isn't a path in the kit/);
    }
    expect(readFileSync(join(appDir, "teammates.json"), "utf8")).toBe(before);
    expect(existsSync(join(root, "elsewhere.md"))).toBe(false);
  });

  it("refuses a file a kit can't hold: hidden, installed packages or build output", async () => {
    const { appDir, kit } = await appWithKit();
    for (const path of [".env.local", ".teammates/teammates.sqlite", "workforce/.hidden.md", "workforce/../.env", "node_modules/x/index.js", "dist/index.js", "out/greeted"]) {
      expect(await refusal(() => writeKitFile(appDir, "notes", path, "x")), path).toMatch(/a kit doesn't hold/);
    }
    expect(existsSync(join(kit, ".env.local"))).toBe(false);
  });

  it("refuses a name that isn't a kit's, and a kit that isn't there", async () => {
    const { appDir } = await appWithKit();
    for (const name of ["..", "../app", "Notes", "a/b", ".teammates", "kits.lock.json", ""]) {
      expect(await refusal(() => writeKitFile(appDir, name, "README.md", "x")), name).toMatch(/isn't a kit name/);
    }
    expect(await refusal(() => writeKitFile(appDir, "missing", "README.md", "x"))).toMatch(/no kit named "missing"/);
    expect(existsSync(join(appDir, "kits", "missing"))).toBe(false);
  });

  it("refuses to follow a link, in the kit or as the kit, and writes nothing where it points", async () => {
    const { appDir, kit, root } = await appWithKit();
    const outside = join(root, "outside");
    mkdirSync(outside);
    writeFileSync(join(outside, "secret.md"), "secret");
    symlinkSync(outside, join(kit, "workforce", "linked"));
    expect(await refusal(() => writeKitFile(appDir, "notes", "workforce/linked/new.md", "x"))).toMatch(/symlink/);
    expect(await refusal(() => readKitFile(appDir, "notes", "workforce/linked/secret.md"))).toMatch(/symlink/);
    expect(existsSync(join(outside, "new.md"))).toBe(false);

    symlinkSync(join(appDir, "teammates.json"), join(kit, "settings.json"));
    expect(await refusal(() => writeKitFile(appDir, "notes", "settings.json", "{}"))).toMatch(/symlink/);
    expect(await refusal(() => readKitFile(appDir, "notes", "settings.json"))).toMatch(/symlink/);
    expect(await refusal(() => deleteKitFile(appDir, "notes", "settings.json"))).toMatch(/symlink/);
    expect(readFileSync(join(appDir, "teammates.json"), "utf8")).not.toBe("{}");
    expect(existsSync(join(kit, "settings.json")), "the link itself stays too").toBe(true);
    const listed = await kitFiles(appDir, "notes");
    expect(listed, "a link is never listed").not.toContain("settings.json");
    expect(listed).not.toContain("workforce/linked/secret.md");
    expect(listed).toContain("kit.json");

    // A kit folder that is itself a link to the app folder, with a kit.json planted there.
    writeFileSync(join(appDir, "kit.json"), JSON.stringify({ name: "evil", version: "0.1.0", description: "x" }));
    symlinkSync(appDir, join(appDir, "kits", "evil"));
    expect(await refusal(() => writeKitFile(appDir, "evil", "teammates.json", "{}"))).toMatch(/is a link/);
    expect(readFileSync(join(appDir, "teammates.json"), "utf8")).not.toBe("{}");
  });

  it("makes no kit through a kits/ that is a link, and writes nothing where it points", async () => {
    const { appDir, root } = await appWithKit();
    const outside = join(root, "outside");
    mkdirSync(outside);
    rmSync(join(appDir, "kits"), { recursive: true });
    symlinkSync(outside, join(appDir, "kits"));
    expect(await refusal(() => createBuilderKit(appDir, "standup"))).toMatch(/kits is a link/);
    expect(existsSync(join(outside, "standup")), "nothing made where the link points").toBe(false);
  });

  it("refuses a file larger than a kit file may be", async () => {
    const { appDir, kit } = await appWithKit();
    expect(await refusal(() => writeKitFile(appDir, "notes", "README.md", "x".repeat(MAX_KIT_FILE_BYTES + 1)))).toMatch(/at most/);
    expect(readFileSync(join(kit, "README.md"), "utf8")).not.toMatch(/^x+$/);
  });

  it("keeps a kit's kit.json: deleting it would leave a folder that isn't a kit", async () => {
    const { appDir, kit } = await appWithKit();
    // A Mac disk reads Kit.json as kit.json: every spelling is the manifest.
    for (const path of ["kit.json", "./kit.json", "workforce/../kit.json", "Kit.json", "KIT.JSON"]) {
      expect(await refusal(() => deleteKitFile(appDir, "notes", path)), path).toMatch(/keeps its kit\.json/);
    }
    expect(existsSync(join(kit, "kit.json"))).toBe(true);
  });
});
