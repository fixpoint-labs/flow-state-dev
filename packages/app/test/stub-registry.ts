/**
 * A stub npm registry for plugin-dependency tests: `globalThis.fetch` answers `registry.npmjs.org`
 * from memory (a packument per package, a tarball per version) and every other host with a 404.
 * Requests still go through add's public-URL guard; only the socket is replaced. Every URL asked
 * for is kept, in order.
 */
import { createHash } from "node:crypto";
import { mkdtempSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { create } from "tar";
import { afterEach, beforeEach, vi } from "vitest";
import type { Sandbox } from "./helpers";

/** One published version: its tarball, the bytes served for it (another tarball, to break integrity), its peers. */
export interface Published {
  tarball: Buffer;
  served?: Buffer;
  peers: Record<string, string>;
}

export interface StubRegistry {
  /** Each package's versions. */
  readonly packages: Map<string, Map<string, Published>>;
  /** Every URL fetched since the test began. */
  asked: string[];
  /** Publish the plugin folder at `dir`, as npm packs it: under `package/`. */
  publish(dir: string): Promise<void>;
}

/** A stub registry, emptied before each test and unstubbed after it. */
export function useStubRegistry(box: Sandbox): StubRegistry {
  const registry: StubRegistry = {
    packages: new Map(),
    asked: [],
    async publish(dir) {
      const manifest = JSON.parse(readFileSync(join(dir, "package.json"), "utf8")) as { name: string; version: string; peerDependencies?: Record<string, string> };
      const file = join(mkdtempSync(join(box.root, "tgz-")), "package.tgz");
      await create({ gzip: true, file, cwd: dir, prefix: "package/", portable: true }, ["."]);
      const versions = registry.packages.get(manifest.name) ?? new Map<string, Published>();
      versions.set(manifest.version, { tarball: readFileSync(file), peers: manifest.peerDependencies ?? {} });
      registry.packages.set(manifest.name, versions);
    },
  };
  const packument = (name: string) => ({
    name,
    versions: Object.fromEntries(
      [...registry.packages.get(name)!].map(([version, { tarball, peers }]) => [
        version,
        { name, version, peerDependencies: peers, dist: { tarball: `https://registry.npmjs.org/${name}/-/${name}-${version}.tgz`, integrity: `sha512-${createHash("sha512").update(tarball).digest("base64")}` } },
      ]),
    ),
  });
  beforeEach(() => {
    registry.packages.clear();
    registry.asked = [];
    vi.stubGlobal("fetch", async (url: string) => {
      registry.asked.push(url);
      const at = new URL(url);
      if (at.hostname !== "registry.npmjs.org") return new Response("not found", { status: 404 });
      const tarball = /^\/([^/]+)\/-\/\1-(.+)\.tgz$/.exec(at.pathname);
      if (tarball !== null) {
        const found = registry.packages.get(tarball[1]!)?.get(tarball[2]!);
        return found === undefined ? new Response("not found", { status: 404 }) : new Response(new Uint8Array(found.served ?? found.tarball));
      }
      const name = decodeURIComponent(at.pathname.slice(1));
      return registry.packages.has(name) ? Response.json(packument(name)) : new Response("not found", { status: 404 });
    });
  });
  afterEach(() => vi.unstubAllGlobals());
  return registry;
}
