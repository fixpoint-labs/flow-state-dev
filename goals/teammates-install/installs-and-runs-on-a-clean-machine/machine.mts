/**
 * Clean machines for the install goal: Docker containers that have never seen this repository. Only
 * the packed tarballs are mounted (read-only, at `/tarballs`); the person is the image's `node` user,
 * with an empty home. Every container shares the host's network, so the scripted model and the
 * goal's HTTP checks reach it on loopback.
 *
 * Behind an HTTPS proxy that re-signs TLS (`HTTPS_PROXY` set, its CA in `NODE_EXTRA_CA_CERTS`), a
 * base image is first rebuilt with that CA trusted and Debian's sources on HTTPS
 * (`fixtures/proxy-shim.Dockerfile`), and the image under test is built unchanged over it with
 * `--build-context`. That is the run's network, never the product: nothing of it is in the tarballs.
 */
import { spawn, spawnSync, type ChildProcess } from "node:child_process";
import { copyFileSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const FIXTURES = fileURLToPath(new URL("./fixtures/", import.meta.url));
/** Every container and image this run makes carries it, so teardown finds them. */
export const RUN_LABEL = `fix-3162-goal-${process.pid}`;

/** The result of one command: its exit status and everything it printed. */
export interface Ran {
  status: number | null;
  out: string;
}

/** Run `docker` with `args`. */
export function docker(args: string[], timeout = 120_000): Ran {
  const ran = spawnSync("docker", args, { encoding: "utf8", timeout, maxBuffer: 64 * 1024 * 1024 });
  return { status: ran.status, out: `${ran.stdout ?? ""}${ran.stderr ?? ""}${ran.error ? String(ran.error) : ""}` };
}

/** Whether a Docker daemon answers. */
export const dockerAnswers = () => docker(["info", "--format", "{{.ServerVersion}}"], 20_000).status === 0;

/** The proxy this run's own network goes through, and its CA, or `undefined` with none. */
export function proxy(): { url: string; ca: string } | undefined {
  const url = process.env.HTTPS_PROXY ?? process.env.https_proxy;
  const ca = process.env.NODE_EXTRA_CA_CERTS ?? process.env.SSL_CERT_FILE;
  return url && ca ? { url, ca } : undefined;
}

/** `--build-arg`s and env a build or container needs to reach the network through {@link proxy}. */
function proxyEnv(): string[] {
  const p = proxy();
  if (p === undefined) return [];
  const noProxy = process.env.NO_PROXY ?? process.env.no_proxy ?? "";
  return ["HTTPS_PROXY", p.url, "https_proxy", p.url, "NO_PROXY", noProxy, "no_proxy", noProxy].flatMap((v, i, all) => (i % 2 === 0 ? [`${v}=${all[i + 1]}`] : []));
}

/**
 * The image to use in place of `base`: `base` itself, or behind a proxy, `base` with its CA trusted.
 * Pulls and builds once per run.
 */
export function baseImage(base: string, scratch: string): string {
  if (docker(["image", "inspect", base], 20_000).status !== 0) {
    const pulled = docker(["pull", "-q", base], 600_000);
    if (pulled.status !== 0) throw new Error(`setup: docker pull ${base}: ${pulled.out.slice(-800)}`);
  }
  const p = proxy();
  if (p === undefined) return base;
  const tag = `fix-3162-shim-${base.replace(/[^a-z0-9]+/g, "-")}:${process.pid}`;
  const ctx = join(scratch, `shim-${base.replace(/[^a-z0-9]+/g, "-")}`);
  mkdirSync(ctx, { recursive: true });
  copyFileSync(join(FIXTURES, "proxy-shim.Dockerfile"), join(ctx, "Dockerfile"));
  copyFileSync(p.ca, join(ctx, "proxy-ca.crt"));
  const built = docker(["build", "-q", "--network", "host", "--label", RUN_LABEL, "--build-arg", `BASE=${base}`, ...proxyEnv().flatMap((e) => ["--build-arg", e]), "-t", tag, ctx], 900_000);
  if (built.status !== 0) throw new Error(`setup: the proxy shim over ${base}: ${built.out.slice(-1500)}`);
  return tag;
}

/**
 * Build the Dockerfile in `dir` as `tag`, unchanged; behind a proxy, each `FROM` image named in
 * `bases` comes from its shim.
 */
export function buildImage(dir: string, tag: string, bases: string[], scratch: string, dockerfile?: string): Ran {
  const contexts = proxy() === undefined ? [] : bases.flatMap((base) => ["--build-context", `${base}=docker-image://${baseImage(base, scratch)}`]);
  return docker(
    ["build", "--progress", "plain", "--network", "host", "--label", RUN_LABEL, ...proxyEnv().flatMap((e) => ["--build-arg", e]), ...contexts, ...(dockerfile ? ["-f", dockerfile] : []), "-t", tag, dir],
    1_800_000,
  );
}

/** One container: commands run in it as the person (`node`) unless `user` says otherwise. */
export class Machine {
  constructor(readonly name: string) {}

  /**
   * Start a container of `image` on the host's network, `/tarballs` mounted read-only, and `mounts`
   * (`host:container`). `args` go before the image; `command` after it.
   */
  static start(o: { image: string; tarballs: string; mounts?: string[]; args?: string[]; command?: string[] }): Machine {
    const name = `${RUN_LABEL}-${Math.random().toString(36).slice(2, 8)}`;
    const ran = docker([
      "run",
      "-d",
      "--name",
      name,
      "--label",
      RUN_LABEL,
      "--network",
      "host",
      "-v",
      `${o.tarballs}:/tarballs:ro`,
      ...(o.mounts ?? []).flatMap((m) => ["-v", m]),
      ...(o.args ?? []),
      o.image,
      ...(o.command ?? ["sleep", "infinity"]),
    ]);
    if (ran.status !== 0) throw new Error(`setup: docker run ${o.image}: ${ran.out.slice(-800)}`);
    return new Machine(name);
  }

  /** `docker exec` arguments for `script`, run by bash with a person's umask. */
  #exec(script: string, o: { user?: string; env?: Record<string, string>; cwd?: string } = {}): string[] {
    const user = o.user ?? "node";
    const home = user === "root" ? "/root" : `/home/${user}`;
    const env = { HOME: home, ...Object.fromEntries(proxyEnv().map((e) => e.split(/=(.*)/s).slice(0, 2) as [string, string])), ...o.env };
    return [
      "exec",
      "-i",
      "-u",
      user,
      "-w",
      o.cwd ?? home,
      ...Object.entries(env).flatMap(([k, v]) => ["-e", `${k}=${v}`]),
      this.name,
      "bash",
      "-c",
      `umask 022; ${script}`,
    ];
  }

  /** Run `script` to its end. */
  run(script: string, o: { user?: string; env?: Record<string, string>; cwd?: string; timeout?: number; input?: string } = {}): Ran {
    const ran = spawnSync("docker", this.#exec(script, o), { encoding: "utf8", timeout: o.timeout ?? 120_000, input: o.input, maxBuffer: 64 * 1024 * 1024 });
    return { status: ran.status, out: `${ran.stdout ?? ""}${ran.stderr ?? ""}${ran.error ? String(ran.error) : ""}` };
  }

  /** Start `script` and keep it running: its process, and what it has printed so far. */
  spawn(script: string, o: { user?: string; env?: Record<string, string>; cwd?: string } = {}): { child: ChildProcess; log: () => string; exited: () => number | null } {
    const child = spawn("docker", this.#exec(script, o), { stdio: ["ignore", "pipe", "pipe"] });
    let log = "";
    child.stdout!.on("data", (d) => (log += String(d)));
    child.stderr!.on("data", (d) => (log += String(d)));
    return { child, log: () => log, exited: () => child.exitCode };
  }

  /** Remove the container. */
  remove(): void {
    docker(["rm", "-f", this.name], 60_000);
  }
}

/** Remove every container and image this run made. */
export function removeRunArtifacts(): void {
  const containers = docker(["ps", "-aq", "--filter", `label=${RUN_LABEL}`]).out.split("\n").filter(Boolean);
  if (containers.length > 0) docker(["rm", "-f", ...containers], 120_000);
  // The image under test, the systemd machine and the proxy shims: every image built with the run's label.
  const images = docker(["images", "-q", "--filter", `label=${RUN_LABEL}`]).out.split("\n").filter(Boolean);
  if (images.length > 0) docker(["rmi", "-f", ...new Set(images)], 300_000);
}
