// FIX-3176 D1: trust binds a folder's real path, is granted only by its one
// writer, and shares one atomically written file with plugin enables.
import { cpSync, mkdirSync, readFileSync, renameSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { dataDir, enablePlugin, grantTrust, readEnables, resolveTrust } from "../src/host/index";
import { useSandbox } from "./helpers";

const box = useSandbox();
const trustFile = () => join(box.home, ".flow-state/trust.json");

describe("folder trust", () => {
  it("is false until granted, and true for that folder after", async () => {
    expect(await resolveTrust(box.root, [])).toMatchObject({ trusted: false });
    await grantTrust(box.root, []);
    expect(await resolveTrust(box.root, [])).toMatchObject({ trusted: true });
  });

  it("does not follow a copy, a move, or a .flow-state linked to a trusted one", async () => {
    mkdirSync(join(box.root, ".flow-state"), { recursive: true });
    await grantTrust(box.root, []);
    const copy = join(box.root, "..", "clone");
    cpSync(box.root, copy, { recursive: true });
    const linked = join(box.root, "..", "linked");
    mkdirSync(linked);
    symlinkSync(join(box.root, ".flow-state"), join(linked, ".flow-state"));
    expect(await resolveTrust(copy, [])).toMatchObject({ trusted: false });
    expect(await resolveTrust(linked, [])).toMatchObject({ trusted: false });
    const moved = join(box.root, "..", "moved");
    renameSync(box.root, moved);
    expect(await resolveTrust(moved, [])).toMatchObject({ trusted: false });
  });

  it("follows a link to the working root itself: the path is the real one", async () => {
    await grantTrust(box.root, []);
    const alias = join(box.root, "..", "alias");
    symlinkSync(box.root, alias);
    expect(await resolveTrust(alias, [])).toMatchObject({ trusted: true });
  });

  it("needs a grant for the home folder as a working root, like any other folder", async () => {
    expect(await resolveTrust(box.home, [])).toMatchObject({ trusted: false });
    await grantTrust(box.home, []);
    expect(await resolveTrust(box.home, [])).toMatchObject({ trusted: true });
  });

  it("refuses an allow file it can't read, rather than trust nothing silently", async () => {
    mkdirSync(join(box.home, ".flow-state"), { recursive: true });
    writeFileSync(trustFile(), "{not json");
    await expect(resolveTrust(box.root, [])).rejects.toThrow(/trust\.json is not JSON/);
  });

  it("is written 0600, keyed by real path, and a later grant keeps the folder's enables", async () => {
    await grantTrust(box.root, []);
    await enablePlugin({ workingRoot: box.root, trust: { trusted: true } }, "folder", "lint", "h1");
    await grantTrust(box.root, []);
    const record = JSON.parse(readFileSync(trustFile(), "utf8"));
    expect(record[join(box.root, ".flow-state")]).toMatchObject({ trusted: true, plugins: { lint: { hash: "h1" } } });
    expect(statSync(trustFile()).mode & 0o777).toBe(0o600);
  });
});

describe("plugin enables", () => {
  const untrusted = () => ({ workingRoot: box.root, trust: { trusted: false } });

  it("in the user scope need no trust, never record it, and concurrent writes all land", async () => {
    const user = join(box.home, ".flow-state");
    await Promise.all([enablePlugin(untrusted(), "user", "a", "ha"), enablePlugin(untrusted(), "user", "b", "hb"), grantTrust(join(box.root, "..", "other"), [])]);
    expect(Object.keys(await readEnables(user)).sort()).toEqual(["a", "b"]);
    expect(await resolveTrust(box.root, [])).toMatchObject({ trusted: false });
    expect(await resolveTrust(join(box.root, "..", "other"), [])).toMatchObject({ trusted: true });
  });

  // FIX-3176 D:89: a repo's own commit can never enable its plugin; only a trusted folder takes an enable.
  it("refuse a folder that isn't trusted, naming it and init, and record nothing", async () => {
    await expect(enablePlugin(untrusted(), "folder", "a", "ha")).rejects.toThrow(
      `${join(box.root, ".flow-state")} is not a trusted folder, so its plugins can't be enabled. Trust it with \`init\` first.`,
    );
    expect(await readEnables(join(box.root, ".flow-state"))).toEqual({});
  });

  it("refuses a name that isn't a segment", async () => {
    await expect(enablePlugin(untrusted(), "user", "../x", "h")).rejects.toThrow(/can't name a plugin/);
  });
});

describe("dataDir", () => {
  it("creates the app's data root with a data/.gitignore of everything", () => {
    const path = dataDir(box.root, "my-app");
    expect(path).toBe(join(box.root, ".flow-state/data/my-app"));
    expect(readFileSync(join(box.root, ".flow-state/data/.gitignore"), "utf8")).toBe("*\n");
  });

  it("refuses an app name that could point outside data/", () => {
    expect(() => dataDir(box.root, "../escape")).toThrow(/can't name an app's data folder/);
  });
});
