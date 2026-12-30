/**
 * A stub npm registry on loopback for plugin-library tests: `npm ci` is its own process, so the
 * stub is a real HTTP server, on 127.0.0.1 inside the test only, serving each published tarball.
 * `lockfile` writes a plugin's `package-lock.json` as npm does: its libraries resolved to this
 * server with their integrity, and its peers flagged `peer` (never fetched under `--omit=peer`).
 * `publishPlugin` publishes a plugin folder with its packument, for a plugin dependency fetched
 * from this server.
 */
import { createHash } from "node:crypto";
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { create } from "tar";
import { afterAll, beforeAll } from "vitest";

/** One library a lockfile names. */
export interface LockedLibrary {
  readonly name: string;
  readonly version: string;
  readonly resolved: string;
  readonly integrity: string;
  readonly hasInstallScript: boolean;
}

export interface LibraryRegistry {
  /** The registry's URL, `http://127.0.0.1:<port>`: what `add` is given as its registry. */
  readonly url: string;
  /** Every path asked for, in order. */
  readonly asked: string[];
  /** Publish library `name` at `version` holding `files` (its package.json is written from `scripts`). */
  publish(name: string, version: string, files: Record<string, string>, scripts?: Record<string, string>): Promise<LockedLibrary>;
  /** Publish the plugin folder at `dir` as npm packs it (under `package/`), listed in its name's packument. */
  publishPlugin(dir: string): Promise<void>;
}

/** A loopback registry, started once for the file and stopped after it. */
export function useLibraryRegistry(): LibraryRegistry {
  const tarballs = new Map<string, Buffer>();
  const packuments = new Map<string, { name: string; versions: Record<string, unknown> }>();
  let server: Server;
  const registry = {
    url: "",
    asked: [] as string[],
    async publish(name: string, version: string, files: Record<string, string>, scripts?: Record<string, string>): Promise<LockedLibrary> {
      const dir = mkdtempSync(join(tmpdir(), "fsd-library-"));
      const pkg = join(dir, "package");
      mkdirSync(pkg);
      writeFileSync(join(pkg, "package.json"), JSON.stringify({ name, version, main: "index.js", ...(scripts === undefined ? {} : { scripts }) }));
      for (const [file, text] of Object.entries(files)) {
        mkdirSync(dirname(join(pkg, file)), { recursive: true });
        writeFileSync(join(pkg, file), text);
      }
      const file = join(dir, "package.tgz");
      await create({ gzip: true, file, cwd: dir, portable: true }, ["package"]);
      const bytes = readFileSync(file);
      const path = `/${name}/-/${name}-${version}.tgz`;
      tarballs.set(path, bytes);
      return { name, version, resolved: `${registry.url}${path}`, integrity: `sha512-${createHash("sha512").update(bytes).digest("base64")}`, hasInstallScript: scripts !== undefined && ("install" in scripts || "postinstall" in scripts || "preinstall" in scripts) };
    },
    async publishPlugin(dir: string): Promise<void> {
      const manifest = JSON.parse(readFileSync(join(dir, "package.json"), "utf8")) as { name: string; version: string; peerDependencies?: Record<string, string> };
      const file = join(mkdtempSync(join(tmpdir(), "fsd-plugin-tgz-")), "package.tgz");
      await create({ gzip: true, file, cwd: dir, prefix: "package/", portable: true }, ["."]);
      const bytes = readFileSync(file);
      const path = `/${manifest.name}/-/${manifest.name}-${manifest.version}.tgz`;
      tarballs.set(path, bytes);
      const packument = packuments.get(manifest.name) ?? { name: manifest.name, versions: {} };
      packument.versions[manifest.version] = {
        name: manifest.name,
        version: manifest.version,
        peerDependencies: manifest.peerDependencies ?? {},
        dist: { tarball: `${registry.url}${path}`, integrity: `sha512-${createHash("sha512").update(bytes).digest("base64")}` },
      };
      packuments.set(manifest.name, packument);
    },
  };
  beforeAll(async () => {
    server = createServer((request, response) => {
      registry.asked.push(request.url ?? "");
      const bytes = tarballs.get(request.url ?? "");
      const packument = packuments.get(decodeURIComponent((request.url ?? "").slice(1)));
      if (bytes === undefined && packument !== undefined) {
        response.setHeader("content-type", "application/json");
        response.end(JSON.stringify(packument));
        return;
      }
      if (bytes === undefined) {
        response.statusCode = 404;
        response.end("{}");
        return;
      }
      response.end(bytes);
    });
    await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
    registry.url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });
  afterAll(async () => {
    await new Promise((done) => server.close(done));
  });
  return registry;
}

/**
 * A plugin's `package-lock.json`, as npm writes it for `manifest`: each of `libraries`, and each
 * peer flagged `peer` at a registry.npmjs.org address npm never fetches under `--omit=peer`.
 */
export function lockfile(
  manifest: { name: string; version: string; dependencies?: Record<string, string>; peerDependencies?: Record<string, string> },
  libraries: readonly (LockedLibrary & { readonly dev?: boolean })[],
): string {
  const packages: Record<string, unknown> = {
    "": { name: manifest.name, version: manifest.version, ...(manifest.dependencies === undefined ? {} : { dependencies: manifest.dependencies }), ...(manifest.peerDependencies === undefined ? {} : { peerDependencies: manifest.peerDependencies }) },
  };
  for (const library of libraries) {
    packages[`node_modules/${library.name}`] = {
      version: library.version,
      resolved: library.resolved,
      integrity: library.integrity,
      ...(library.hasInstallScript ? { hasInstallScript: true } : {}),
      ...(library.dev === true ? { dev: true } : {}),
    };
  }
  for (const [name] of Object.entries(manifest.peerDependencies ?? {})) {
    packages[`node_modules/${name}`] = { version: "0.7.0", resolved: `https://registry.npmjs.org/${name}/-/${name.split("/").at(-1)}-0.7.0.tgz`, integrity: "sha512-AAAA", peer: true };
  }
  return JSON.stringify({ name: manifest.name, version: manifest.version, lockfileVersion: 3, requires: true, packages }, null, 2);
}
