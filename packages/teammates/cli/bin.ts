#!/usr/bin/env node
/**
 * `teammates` — run Teammates from the folder it works in.
 *
 *     teammates init [folder] [--trust]
 *     teammates start [folder] [--port n] [--host h] [--no-open] [--dotenv file]
 *     teammates doctor [folder]
 *     teammates serve [folder] [--port n] [--host h]
 *     teammates hash-password < password
 *
 * `init`, `start` and `doctor` are the app kit's (`createAppCli`): the folder's settings are
 * `.flow-state/settings.json` → `teammates`, its data `.flow-state/data/teammates/`, and keys the
 * person's own (`~/.flow-state/.env`). With no folder named: this one if it holds
 * `.flow-state/settings.json`, else `~/Teammates`. A folder on Teammates' layout from before
 * `.flow-state/` is refused by name. `serve` puts a sign-in in front of `start` for a network.
 */
import type { AddressInfo } from "node:net";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { parseArgs, styleText, type ParseArgsOptionsConfig } from "node:util";
import { createAppCli, kitSettings, launchEnv, resolveFolder, resolveTrust } from "@flow-state-dev/app/host";
import { errorText } from "@flow-state-dev/core/helpers";
import { isLoopbackHost } from "@flow-state-dev/node";
import { plainHttpRefusal } from "@flow-state-dev/node/sign-in";
import { freePort } from "@flow-state-dev/workspace";
import { teammatesApp } from "../server/app.ts";
import { createGateway } from "../server/gateway.ts";
import { DEFAULT_PORT, OLD_LAYOUT, resolveSettings, teammatesKit } from "../server/kit.ts";
import { packageRoot } from "../server/package-root.ts";
import { teammatesReadiness } from "../server/readiness.ts";
import { HASH_VARIABLE, makePasswordHash, readPasswordHash } from "../server/sign-in.ts";

/** Bad arguments or a folder a command refuses. */
const EXIT_USAGE = 2;

class UsageError extends Error {}

const readiness = teammatesReadiness();

/** The folder a command opens with none named and this one not Teammates'. */
const DEFAULT_FOLDER = "~/Teammates";

const cli = createAppCli({
  app: "teammates",
  kit: teammatesKit,
  defaultFolder: DEFAULT_FOLDER,
  defaultPort: DEFAULT_PORT,
  oldLayout: OLD_LAYOUT,
  pages: "@flow-state-dev/teammates/app",
  readiness: () => readiness.read(),
  start: (opened) => teammatesApp(opened),
});

const MORE_HELP = `
  teammates serve [folder]           Run it as a server others reach, behind a password (its hash in ${HASH_VARIABLE})
  teammates hash-password            Read a password on stdin and print the hash serve takes
`;

/** The package's version, for `--version`. */
function version(): string {
  return (JSON.parse(readFileSync(join(packageRoot(import.meta.url), "package.json"), "utf8")) as { version: string }).version;
}

/**
 * The commands `createAppCli` doesn't have yet. FIX-3173 deletes this switch: `createAppCli({ commands })`
 * mounts `serve` and `hash-password`.
 */
async function main(argv: readonly string[]): Promise<number> {
  const [command, ...rest] = argv;
  switch (command) {
    case "serve":
      return serve(rest);
    case "hash-password":
      return hashPasswordCommand(rest);
    case "--version":
    case "-v":
      process.stdout.write(`${version()}\n`);
      return 0;
    case undefined:
    case "help":
    case "--help":
    case "-h": {
      const code = await cli.run(process.argv);
      process.stdout.write(MORE_HELP);
      return code;
    }
    case "start":
      refuseOffLoopback(rest);
      return cli.run(process.argv);
    default:
      return cli.run(process.argv);
  }
}

/**
 * `start` serves with no sign-in, so it binds loopback only: off loopback that would be every
 * machine on the network. `serve` puts the sign-in in front.
 *
 * @throws UsageError for a `--host` that isn't loopback.
 */
function refuseOffLoopback(argv: readonly string[]): void {
  const { values } = parseArgs({ args: [...argv], options: { host: { type: "string" } }, allowPositionals: true, strict: false });
  const host = values.host;
  if (typeof host === "string" && !isLoopbackHost(host)) {
    throw new UsageError(`teammates start serves with no sign-in, so it binds loopback only, not ${host}. To serve others on a network, run: teammates serve --host ${host}`);
  }
}

/** `parseArgs` with its refusals as usage errors. */
function args<const T extends ParseArgsOptionsConfig>(argv: readonly string[], options: T) {
  try {
    return parseArgs({ args: [...argv], options, allowPositionals: true, strict: true });
  } catch (error) {
    throw new UsageError(errorText(error));
  }
}

/**
 * `teammates serve`: the sign-in gateway (`gateway.ts`) on the public address, in front of `start`
 * on a loopback port. The gateway listens first, showing a page that reloads until the server is up,
 * and stays up across the server's restarts. The password's hash and how the sign-in meets the
 * network (`TEAMMATES_PASSWORD_HASH`, `TEAMMATES_SECURE_COOKIE`, `TEAMMATES_ALLOW_HTTP`,
 * `TEAMMATES_TRUST_PROXY`) are read only from the launch environment, never a key file: anything
 * that writes the folder, or a coding run, can change those.
 */
async function serve(argv: readonly string[]): Promise<number> {
  const { values, positionals } = args(argv, { port: { type: "string" }, host: { type: "string" } });
  const startedWith = launchEnv();
  // An empty PORT, as a host or compose file can set it, means no port was given.
  const port = values.port ?? (startedWith.PORT || undefined);
  if (port !== undefined && !/^\d+$/.test(port)) throw new UsageError(`--port must be a number, not "${port}"`);
  const credential = readPasswordHash(startedWith);
  if ("problem" in credential) throw new UsageError(credential.problem);
  const host = values.host ?? "0.0.0.0";
  const refusal = plainHttpRefusal(host, {
    secureCookie: startedWith.TEAMMATES_SECURE_COOKIE === "1",
    allowHttp: startedWith.TEAMMATES_ALLOW_HTTP === "1",
    names: { secureCookie: "TEAMMATES_SECURE_COOKIE", allowHttp: "TEAMMATES_ALLOW_HTTP" },
  });
  if (refusal !== undefined) throw new UsageError(refusal);
  // The server doesn't inherit the hash. This process's own /proc entry still holds it, and a
  // coding run under the same user can read it there: D8 accepts that (an offline guess at the hash).
  delete process.env[HASH_VARIABLE];
  // The folder, chosen once by `start`'s own rules: the gateway's cookie is named after it, and `start` is handed it.
  const { workingRoot } = resolveFolder({ folder: positionals[0], cwd: process.cwd(), defaultFolder: DEFAULT_FOLDER, oldLayout: OLD_LAYOUT });
  const inner = await freePort();
  // The cookie key is random per process (`createSignIn`'s default): a restart of serve ends every session.
  const gateway = createGateway({
    passwordHash: () => credential.hash,
    target: () => inner,
    appDir: workingRoot,
    name: await teamName(workingRoot, startedWith),
    secureCookie: startedWith.TEAMMATES_SECURE_COOKIE === "1",
    trustProxy: startedWith.TEAMMATES_TRUST_PROXY === "1",
  });
  const publicPort = port === undefined ? DEFAULT_PORT : Number(port);
  await new Promise<void>((resolveListen, reject) => {
    gateway.once("error", (error: NodeJS.ErrnoException) =>
      reject(error.code === "EADDRINUSE" ? new UsageError(`Port ${publicPort} is in use. Is Teammates already serving? Pick another with --port.`) : error),
    );
    gateway.listen(publicPort, host, () => resolveListen());
  });
  const shown = `http://${host === "0.0.0.0" || host === "::" ? "localhost" : host}:${(gateway.address() as AddressInfo).port}/`;
  // `start` runs this process's command again for each server it starts (its restart parent), so the
  // command becomes that `start`: on loopback, at the port the gateway passes requests to.
  process.argv = [process.argv[0]!, process.argv[1]!, "start", workingRoot, "--port", String(inner), "--host", "127.0.0.1", "--no-open"];
  let stopped = false;
  const running = cli.run(process.argv).finally(() => (stopped = true));
  // Serving is said once the server behind the gateway answers: a folder `start` refuses never gets the line.
  void (async () => {
    while (!stopped) {
      const up = await fetch(`http://127.0.0.1:${inner}/healthz`, { signal: AbortSignal.timeout(2_000) }).then((r) => r.ok, () => false);
      if (up && !stopped) {
        process.stdout.write(`\n  ${styleText("green", "✓")} Teammates is serving at ${styleText("bold", shown)}, behind a sign-in\n  Sessions end when this command restarts. Stop it with Ctrl+C.\n\n`);
        return;
      }
      await new Promise((resolveWait) => setTimeout(resolveWait, 250));
    }
  })();
  const code = await running;
  // The server has stopped: end the browsers' open streams and sockets with it.
  gateway.closeAllConnections();
  await new Promise((resolveClose) => gateway.close(resolveClose));
  return code;
}

/**
 * The team's name, as `start` resolves it for `workingRoot`: the kit's settings (the person's, then the
 * folder's), with `TEAMMATES_NAME` from the launch environment over them. Settings that don't read
 * fall back to "Teammates" here: `start` refuses them, and says why, right after.
 */
async function teamName(workingRoot: string, startedWith: Readonly<Record<string, string>>): Promise<string> {
  try {
    const settings = await kitSettings(teammatesKit).read({ workingRoot, trust: await resolveTrust(workingRoot, [teammatesKit]) });
    return resolveSettings(settings, startedWith).name;
  } catch {
    return "Teammates";
  }
}

/**
 * `teammates hash-password`: read a password on stdin (its first line) and print the hash `serve`
 * takes as TEAMMATES_PASSWORD_HASH. On stdin, not as an argument, so it stays out of shell history
 * and the process list. A password under 10 characters is refused here, the one place it is seen.
 */
async function hashPasswordCommand(argv: readonly string[]): Promise<number> {
  args(argv, {});
  if (process.stdin.isTTY) process.stderr.write("Password (at least 10 characters), then Enter: ");
  let input = "";
  for await (const chunk of process.stdin) {
    input += String(chunk);
    if (input.includes("\n")) break;
  }
  const made = makePasswordHash(input.split(/\r?\n/)[0] ?? "");
  if ("problem" in made) throw new UsageError(made.problem);
  process.stdout.write(`${made.hash}\n`);
  return 0;
}

main(process.argv.slice(2)).then(
  (code) => {
    process.exitCode = code;
  },
  (error: unknown) => {
    process.stderr.write(`${styleText("red", "Error:")} ${errorText(error)}\n`);
    process.exitCode = error instanceof UsageError ? EXIT_USAGE : 1;
  },
);
