// FIX-3176 D1: trust binds a folder's real path, is granted only by its one
// writer, and shares one atomically written file with plugin enables.
import { cpSync, mkdirSync, readFileSync, renameSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { dataDir, enablePlugin, grantTrust, readEnables, resolveScopes, resolveTrust } from "../src/host/index";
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

  it("is written 0600, keyed by real path, and keeps the folder's enables", async () => {
    const scope = resolveScopes({ workingRoot: box.root })[1]!.path;
    await enablePlugin(scope, "lint", "h1");
    await grantTrust(box.root, []);
    const record = JSON.parse(readFileSync(trustFile(), "utf8"));
    expect(record[join(box.root, ".flow-state")]).toMatchObject({ trusted: true, plugins: { lint: { hash: "h1" } } });
    expect(statSync(trustFile()).mode & 0o777).toBe(0o600);
  });
});

describe("plugin enables", () => {
  it("never record trust, and concurrent writes all land", async () => {
    const scope = join(box.root, ".flow-state");
    await Promise.all([enablePlugin(scope, "a", "ha"), enablePlugin(scope, "b", "hb"), grantTrust(join(box.root, "..", "other"), [])]);
    expect(Object.keys(await readEnables(scope)).sort()).toEqual(["a", "b"]);
    expect(await resolveTrust(box.root, [])).toMatchObject({ trusted: false });
    expect(await resolveTrust(join(box.root, "..", "other"), [])).toMatchObject({ trusted: true });
  });

  it("refuses a name that isn't a segment", async () => {
    await expect(enablePlugin(join(box.root, ".flow-state"), "../x", "h")).rejects.toThrow(/can't name a plugin/);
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
