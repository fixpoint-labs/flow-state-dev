// FIX-3337: the test-only loopback opt-in a goal check runs its own registry and Git server under. A plugin
// dependency is fetched only from a public host; the process that runs the host may name one loopback
// registry and one loopback Git host for its own servers, and nothing else reaches loopback.
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { addPlugin, packPlugin, readEnables } from "../src/host/index";
import { useSandbox } from "./helpers";
import { useLibraryRegistry } from "./library-registry";

const box = useSandbox();
const registry = useLibraryRegistry();
const HOST_RANGE = { "@flow-state-dev/core": ">=0.7.0 <0.8.0" };
const user = () => join(box.home, ".flow-state");

/** A plugin folder `name` needing `peers`, under the working root's `src/`. */
function source(name: string, version: string, peers: Record<string, string> = {}): string {
  const dir = join(box.root, "src", `${name}-${version}`);
  box.plant(dir, { "package.json": JSON.stringify({ name, version, peerDependencies: { ...HOST_RANGE, ...peers }, flowState: {} }), [`notes/${name}.md`]: `${name} ${version}\n` });
  return dir;
}

/** Add notes-extra, needing tally ^2.1.0 (and `peers`), to the user scope, with `registry` as add's option when given. */
async function addNotesExtra(options: { registry?: string; peers?: Record<string, string> } = {}): Promise<unknown> {
  await registry.publishPlugin(source("tally", "2.1.3"));
  const { file } = await packPlugin(source("notes-extra", "1.0.0", { tally: "^2.1.0", ...options.peers }), join(box.root, "out"));
  return addPlugin(file, { workingRoot: box.root, principals: "single", scope: "user", allow: () => true, ...(options.registry === undefined ? {} : { registry: options.registry }) });
}

describe("a plugin dependency on loopback", () => {
  it("is refused by default, even from a registry add's caller names: nothing is installed", async () => {
    await expect(addNotesExtra({ registry: registry.url })).rejects.toThrow(/could not fetch plugin dependency "tally" from http:\/\/127\.0\.0\.1:\d+: .*public/);
    expect(existsSync(join(user(), "plugins"))).toBe(false);
  });

  it("comes from the loopback registry the host process names for a test, with no registry option", async () => {
    vi.stubEnv("FSD_TEST_ONLY_LOOPBACK_PLUGIN_REGISTRY", registry.url);
    expect(await addNotesExtra()).toMatchObject({ added: true, name: "notes-extra" });
    expect(readFileSync(join(user(), "plugins/tally/notes/tally.md"), "utf8")).toBe("tally 2.1.3\n");
    expect((await readEnables(user())).tally).toMatchObject({ source: "npm:tally@2.1.3", pulledInBy: ["notes-extra"] });
  });

  it("refuses a test registry that isn't on loopback, naming the variable: it is never a way to pick another public registry", async () => {
    vi.stubEnv("FSD_TEST_ONLY_LOOPBACK_PLUGIN_REGISTRY", "https://registry.example.com");
    await expect(addNotesExtra()).rejects.toThrow(/FSD_TEST_ONLY_LOOPBACK_PLUGIN_REGISTRY is "https:\/\/registry\.example\.com", not an http address on 127\.0\.0\.1/);
    expect(existsSync(join(user(), "plugins"))).toBe(false);
  });

  it("refuses a Git dependency on a loopback host other than the one the host process names", async () => {
    vi.stubEnv("FSD_TEST_ONLY_LOOPBACK_PLUGIN_REGISTRY", registry.url);
    vi.stubEnv("FSD_TEST_ONLY_LOOPBACK_PLUGIN_GIT", "127.0.0.1:9");
    await expect(addNotesExtra({ peers: { board: "git+https://127.0.0.1:8443/acme/board.git#v1" } })).rejects.toThrow(/Git host "127\.0\.0\.1" is not a public host/);
    expect(existsSync(join(user(), "plugins"))).toBe(false);
  });
});
