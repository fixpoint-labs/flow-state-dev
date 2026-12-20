/**
 * How `add` reaches the world for a plugin's dependencies: the fetchers
 * `resolveDependencies` is handed. The registry at the address `add`'s caller
 * gives (its metadata, then a tarball on its own host whose integrity matches,
 * both through the public-URL guard on every hop, no npm config or credential
 * read or sent), and Git (a public host only, cloned at the ref with none of the
 * host's credentials). Each tree they fetch is inspected as `add` inspects the
 * plugin added.
 */
import { createHash } from "node:crypto";
import { mkdir, readdir, rename, rm, writeFile } from "node:fs/promises";
import { isIP } from "node:net";
import { join } from "node:path";
import { PLUGIN_MAX_BYTES } from "@flow-state-dev/core/flow-state-dir";
import { errorText } from "@flow-state-dev/core/helpers";
import { fetchValidated, isPublicIp, normalizeHostname, resolvePublicAddresses, withoutCredential } from "@flow-state-dev/workspace/internal";
import { admittedRemote, clone, extractArchive, folderBytes, inspectPluginTree } from "./fetch-tree";
import type { DependencyFetchers, PluginDependency } from "./dependencies";
import { NOT_PACKED } from "./pack";

/** The most bytes a registry's metadata for one package may be. */
const MAX_PACKUMENT_BYTES = 16 * 1024 * 1024;

/** The fetchers dependency resolution reaches the registry at `registry` and Git through, writing each tree under `work`. */
export function createDependencyFetchers(work: string, registry: string): DependencyFetchers {
  const dists = new Map<string, { tarball: string; integrity?: string }>();
  const registryHost = new URL(registry).host;
  let count = 0;
  const fresh = async (name: string) => {
    const dir = join(work, `${count++}-${name}`);
    await mkdir(dir, { recursive: true });
    return dir;
  };
  return {
    async versions(name) {
      const url = `${registry.replace(/\/+$/, "")}/${encodeURIComponent(name)}`;
      let body: string;
      try {
        const fetched = await fetchValidated(url, { accept: "application/json", maxBytes: MAX_PACKUMENT_BYTES });
        if (fetched.response.status === 404) {
          await fetched.response.body?.cancel();
          throw new Error(`the registry has no package "${name}"`);
        }
        if (!fetched.response.ok) {
          await fetched.response.body?.cancel();
          throw new Error(`the registry answered ${fetched.response.status}`);
        }
        body = await fetched.readBody();
      } catch (error) {
        throw new Error(`could not fetch plugin dependency "${name}" from ${registry}: ${errorText(error)}`, { cause: error });
      }
      const packument = JSON.parse(body) as { versions?: Record<string, { peerDependencies?: Record<string, string>; dist?: { tarball?: string; integrity?: string } }> };
      return Object.entries(packument.versions ?? {}).flatMap(([version, meta]) => {
        if (typeof meta.dist?.tarball !== "string") return [];
        dists.set(`${name}@${version}`, { tarball: meta.dist.tarball, ...(meta.dist.integrity === undefined ? {} : { integrity: meta.dist.integrity }) });
        return [{ version, peers: meta.peerDependencies ?? {} }];
      });
    },
    async npm(name, version) {
      const dist = dists.get(`${name}@${version}`);
      const label = `plugin dependency ${name}@${version}`;
      if (dist === undefined) throw new Error(`${label}: its registry metadata wasn't read first, so its tarball's address and integrity aren't known.`);
      if (new URL(dist.tarball).host !== registryHost) throw new Error(`${label}: its tarball is on ${new URL(dist.tarball).host}, not the registry's host ${registryHost}, so it isn't fetched.`);
      const [algorithm, digest] = (dist.integrity ?? "").split("-", 2);
      if (algorithm !== "sha512" || digest === undefined) throw new Error(`${label}: the registry names no sha512 integrity for its tarball, so it isn't fetched.`);
      let bytes: Uint8Array;
      try {
        const fetched = await fetchValidated(dist.tarball, { accept: "application/octet-stream", maxBytes: PLUGIN_MAX_BYTES });
        if (!fetched.response.ok) {
          await fetched.response.body?.cancel();
          throw new Error(`the registry answered ${fetched.response.status}`);
        }
        bytes = await fetched.readBytes();
      } catch (error) {
        throw new Error(`could not fetch ${label} from ${registry}: ${errorText(error)}`, { cause: error });
      }
      if (createHash("sha512").update(bytes).digest("base64") !== digest) throw new Error(`${label}: its tarball doesn't match the registry's integrity, so it isn't installed.`);
      const dir = await fresh(name);
      const file = join(dir, "package.tgz");
      await writeFile(file, bytes);
      const raw = join(dir, "raw");
      await extractArchive(file, raw);
      // An npm tarball holds its package under `package/`: unwrapped before it is inspected.
      const entries = await readdir(raw);
      if (entries.length !== 1 || entries[0] !== "package") throw new Error(`${label}: its tarball holds ${entries.map((entry) => `"${entry}"`).join(", ")}, not one package/ folder.`);
      const tree = join(dir, "tree");
      await rename(join(raw, "package"), tree);
      for (const entry of NOT_PACKED) await rm(join(tree, entry), { recursive: true, force: true });
      return { ...(await inspectPluginTree(tree, label)), tree, source: `npm:${name}@${version}`, bytes: bytes.byteLength };
    },
    async git(dependency) {
      const { url, scheme, addresses } = await admittedDependencyRemote(dependency);
      const dir = await fresh(dependency.name);
      const tree = join(dir, "tree");
      await clone(url, scheme, dir, tree, PLUGIN_MAX_BYTES, { ...(dependency.ref === undefined ? {} : { ref: dependency.ref }), hostCredentials: false, pinned: addresses });
      for (const entry of NOT_PACKED) await rm(join(tree, entry), { recursive: true, force: true });
      const inspected = await inspectPluginTree(tree, `plugin dependency "${dependency.name}" (${dependency.from})`);
      return { ...inspected, tree, source: `${withoutCredential(url)}${dependency.ref === undefined ? "" : `#${dependency.ref}`}`, bytes: await folderBytes(tree) };
    },
    inspect: (installed) => inspectPluginTree(installed.path, `"${installed.name}"`),
  };
}

/**
 * A Git dependency's remote, once `add` would admit it and its host is public: its address was
 * written by its dependent's author, not typed by the person adding, so a loopback, private or
 * link-local host is refused, on the literal and on every address the name resolves to. With the
 * addresses it passed at (the literal, or every address the name resolved to), for the clone to
 * dial and no other.
 *
 * @throws Error naming the dependency and why its remote is refused.
 */
async function admittedDependencyRemote(dependency: Extract<PluginDependency, { via: "git" }>): Promise<{ url: string; scheme: "https" | "ssh"; addresses: readonly string[] }> {
  const admitted = admittedRemote(dependency.url);
  if ("refused" in admitted) throw new Error(`plugin dependency "${dependency.name}": ${admitted.refused}`);
  const host = normalizeHostname(new URL(admitted.url).hostname);
  const refused = () => new Error(`plugin dependency "${dependency.name}" (${dependency.from}): its Git host "${host}" is not a public host, so it isn't cloned. A dependency's address is written by its plugin's author: only a public host is reached for it.`);
  if (host === "" || host === "localhost" || host.endsWith(".localhost")) throw refused();
  if (isIP(host) !== 0) {
    if (!isPublicIp(host)) throw refused();
    return { ...admitted, addresses: [host] };
  }
  try {
    return { ...admitted, addresses: (await resolvePublicAddresses(host)).map(({ address }) => address) };
  } catch (error) {
    if ((error as Error).name === "BlockedUrlError") throw refused();
    throw new Error(`plugin dependency "${dependency.name}": its Git host "${host}" doesn't resolve: ${errorText(error)}`, { cause: error });
  }
}
