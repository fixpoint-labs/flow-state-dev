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
 * Every command is the app kit's `createAppCli`: `init`, `start`, `doctor` and `hash-password` its
 * own, `serve` and `--version` mounted as Teammates' `commands`. The folder's settings are
 * `.flow-state/settings.json` → `teammates`, its data `.flow-state/data/teammates/`, and keys the
 * person's own (`~/.flow-state/.env`). With no folder named: this one if it holds
 * `.flow-state/settings.json`, else `~/Teammates`. A folder on Teammates' layout from before
 * `.flow-state/` is refused by name. `init` makes a folder no repository holds one (`gitRepository`).
 * `start` binds loopback only unless `TEAMMATES_PASSWORD_HASH` turns the kit's sign-in on; `serve`
 * is `start` with that sign-in required, on any host.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { AppHostError, createAppCli, launchEnv, type AppCommandArgs } from "@flow-state-dev/app/host";
import { teammatesApp } from "../server/app.ts";
import { teammates } from "../kit.mts";
import { DEFAULT_PORT, OLD_LAYOUT, teamName } from "../server/kit.ts";
import { packageRoot } from "../server/package-root.ts";
import { teammatesReadiness } from "../server/readiness.ts";

/** Bad arguments or a folder a command refuses: exit 2, before anything is written or listens. */
const refused = (message: string) => new AppHostError(message, 2);

const readiness = teammatesReadiness();

/** The folder a command opens with none named and this one not Teammates'. */
const DEFAULT_FOLDER = "~/Teammates";

/** The variable that holds the sign-in password's hash, read by the kit's host; `serve` requires it. */
const HASH_VARIABLE = "TEAMMATES_PASSWORD_HASH";

const cli = createAppCli({
  app: "teammates",
  kit: teammates,
  defaultFolder: DEFAULT_FOLDER,
  defaultPort: DEFAULT_PORT,
  oldLayout: OLD_LAYOUT,
  pages: "@flow-state-dev/teammates/app",
  // D1: the folder `init` makes Teammates' becomes a git repository when none holds it.
  gitRepository: true,
  // The sign-in page shows the team's own name, as the Settings screen does.
  signInName: (workingRoot) => teamName(workingRoot, launchEnv()),
  readiness: () => readiness.read(),
  start: (opened) => teammatesApp(opened),
  commands: {
    serve: {
      summary: `Run it as a server others reach, behind a password (its hash in ${HASH_VARIABLE})`,
      options: { port: { type: "string" }, host: { type: "string" } },
      run: ({ values, positionals }) => serve(values, positionals),
    },
    "--version": {
      summary: "Print the version",
      run: async () => {
        process.stdout.write(`${version()}\n`);
        return 0;
      },
    },
  },
});

/** The package's version, for `--version`. */
function version(): string {
  return (JSON.parse(readFileSync(join(packageRoot(import.meta.url), "package.json"), "utf8")) as { version: string }).version;
}

/**
 * `teammates serve`: `start` with the kit's sign-in required, on any host, loopback included (a
 * loopback install behind an HTTPS proxy is still on a network). Its defaults are a server's:
 * every address, `$PORT` then 4400, no browser. The host does the rest: whether the hash reads,
 * the plain-HTTP rule, the opt-ins, the cookie, `/healthz` and the restart parent.
 */
function serve(values: AppCommandArgs["values"], positionals: readonly string[]): Promise<number> {
  const startedWith = launchEnv();
  // An empty PORT, as a host or compose file can set it, means no port was given.
  const port = (values.port as string | undefined) ?? (startedWith.PORT || undefined);
  if (port !== undefined && !/^\d+$/.test(port)) throw refused(`--port must be a number, not "${port}"`);
  if (!startedWith[HASH_VARIABLE]) {
    throw refused(
      `${HASH_VARIABLE} isn't set. It's the hash of the password people sign in with. Make one with \`teammates hash-password\` and set ${HASH_VARIABLE} where Teammates is started (the service's environment file, or the container's environment); it is never read from a folder's .env.`,
    );
  }
  const host = (values.host as string | undefined) ?? "0.0.0.0";
  // `start` runs this process's command again for each server it starts (its restart parent), so the command becomes that `start`.
  process.argv = [process.argv[0]!, process.argv[1]!, "start", ...positionals.slice(0, 1), "--port", port ?? String(DEFAULT_PORT), "--host", host, "--no-open"];
  return cli.run(process.argv);
}

await cli.run(process.argv);
