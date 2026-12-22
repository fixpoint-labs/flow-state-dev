/**
 * An npm registry on loopback for the goal: each package folder published is served as npm packs
 * it (its files under `package/`), with a packument listing every version, each tarball's
 * integrity, its peers and its scripts. npm itself installs from it (the author's `npm install`,
 * Add's `npm ci`), and so does Add's own fetch of a plugin dependency. Every path asked for is
 * kept, in order.
 */
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { cpSync, mkdtempSync, readFileSync } from "node:fs";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";

/** One version as it was published: its tarball's bytes and their integrity. */
export interface Published {
  readonly name: string;
  readonly version: string;
  readonly tarball: Buffer;
  readonly integrity: string;
}

export interface NpmRegistry {
  /** `http://127.0.0.1:<port>`. */
  readonly url: string;
  /** Every path asked for, in order. */
  readonly asked: string[];
  /** Publish the package folder at `dir` (its `package.json` names it and its version). */
  publish(dir: string): Promise<Published>;
  /** The version published as `name@version`. */
  published(name: string, version: string): Published | undefined;
  close(): void;
}

interface Manifest {
  name: string;
  version: string;
  dependencies?: Record<string, string>;
  peerDependencies?: Record<string, string>;
  scripts?: Record<string, string>;
}

/** Serve a registry on 127.0.0.1 until `close`. */
export async function npmRegistry(): Promise<NpmRegistry> {
  const tarballs = new Map<string, Published>();
  const versions = new Map<string, Map<string, { manifest: Manifest; path: string; published: Published }>>();
  const asked: string[] = [];
  const server = createServer((request, response) => {
    const path = request.url ?? "/";
    asked.push(path);
    const tarball = tarballs.get(path);
    if (tarball !== undefined) return void response.writeHead(200, { "content-type": "application/octet-stream" }).end(tarball.tarball);
    const name = decodeURIComponent(path.slice(1));
    const listed = versions.get(name);
    if (listed === undefined) return void response.writeHead(404, { "content-type": "application/json" }).end("{}");
    const entries = [...listed.values()];
    const packument = {
      name,
      "dist-tags": { latest: entries.at(-1)!.manifest.version },
      versions: Object.fromEntries(
        entries.map(({ manifest, path: at, published }) => {
          const scripts = manifest.scripts ?? {};
          return [
            manifest.version,
            {
              ...manifest,
              ...("install" in scripts || "preinstall" in scripts || "postinstall" in scripts ? { hasInstallScript: true } : {}),
              dist: { tarball: `${registry.url}${at}`, integrity: published.integrity, shasum: createHash("sha1").update(published.tarball).digest("hex") },
            },
          ];
        }),
      ),
    };
    response.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify(packument));
  });
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  const registry: NpmRegistry = {
    url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
    asked,
    async publish(dir) {
      const manifest = JSON.parse(readFileSync(join(dir, "package.json"), "utf8")) as Manifest;
      const work = mkdtempSync(join(tmpdir(), "goal-registry-"));
      cpSync(dir, join(work, "package"), { recursive: true });
      const file = join(work, "package.tgz");
      execFileSync("tar", ["-czf", file, "-C", work, "package"]);
      const bytes = readFileSync(file);
      const published: Published = { name: manifest.name, version: manifest.version, tarball: bytes, integrity: `sha512-${createHash("sha512").update(bytes).digest("base64")}` };
      const path = `/${manifest.name}/-/${manifest.name.split("/").at(-1)}-${manifest.version}.tgz`;
      tarballs.set(path, published);
      const listed = versions.get(manifest.name) ?? new Map();
      listed.set(manifest.version, { manifest, path, published });
      versions.set(manifest.name, listed);
      return published;
    },
    published: (name, version) => versions.get(name)?.get(version)?.published,
    close: () => server.close(),
  };
  return registry;
}
