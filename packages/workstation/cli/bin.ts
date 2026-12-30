#!/usr/bin/env node
/**
 * `workstation` — run Workstation from the folder it works in.
 *
 *     flow-state init [folder] [--trust]
 *     flow-state start [folder] [--port n] [--host h] [--no-open] [--dotenv file]
 *     flow-state doctor [folder]
 *     flow-state serve [folder] [--port n] [--host h]
 *     flow-state hash-password < password
 *
 * Every command is the app kit's `createAppCli`: `init`, `start`, `doctor` and `hash-password` its
 * own, `serve` and `--version` mounted as Workstation's `commands`. The folder's settings are
 * `.flow-state/settings.json` → `workstation`, its data `.flow-state/data/workstation/`, and its keys
 * `.flow-state/.env`, shared by every app run from it. With no folder named: this one if it holds
 * `.flow-state/settings.json`, else `~/Workstation`. A folder on Workstation's layout from before
 * `.flow-state/` is refused by name. `init` makes a folder no repository holds one (`gitRepository`)
 * when git is installed; without git, or without a repository, coding is off and `init` and `start` say why.
 * `start` binds loopback only unless `WORKSTATION_PASSWORD_HASH` turns the kit's sign-in on; `serve`
 * is `start` with that sign-in required, on any host.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { AppHostError, createAppCli, launchEnv, signInVariables, type AppCommandArgs } from "@flow-state-dev/app/host";
import { workstationApp } from "../server/app.ts";
import { workstation } from "../kit.mts";
import { DEFAULT_PORT, folderSettings, FORMER, OLD_LAYOUT } from "../server/kit.ts";
import { packageRoot } from "../server/package-root.ts";
import { codingOffLine, codingState } from "../server/coding-state.ts";
import { workstationReadiness } from "../server/readiness.ts";

/** Bad arguments or a folder a command refuses: exit 2, before anything is written or listens. */
const refused = (message: string) => new AppHostError(message, 2);

/** The folder a command opens with none named and this one not Workstation's. */
const DEFAULT_FOLDER = "~/Workstation";

/** The variable that holds the sign-in password's hash (`WORKSTATION_PASSWORD_HASH`), read by the kit's host; `serve` requires it. */
const HASH_VARIABLE = signInVariables("workstation").hash;

const cli = createAppCli({
  app: "workstation",
  command: "flow-state",
  former: FORMER,
  kit: workstation,
  defaultFolder: DEFAULT_FOLDER,
  defaultPort: DEFAULT_PORT,
  oldLayout: OLD_LAYOUT,
  pages: "@flow-state-dev/workstation/app",
  // D1: the folder `init` makes Workstation's becomes a git repository when none holds it.
  gitRepository: true,
  // The sign-in page shows the team's own name, as the Settings screen does.
  signInName: async (workingRoot) => (await folderSettings(workingRoot, launchEnv())).name,
  readiness: (workingRoot) => workstationReadiness(workingRoot),
  // FIX-3258: coding off, and why, after init and in the start banner.
  notices: async (workingRoot) => {
    const off = codingOffLine(await codingState(workingRoot, await folderSettings(workingRoot, launchEnv())));
    return off === undefined ? [] : [off];
  },
  start: (opened) => workstationApp(opened),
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
 * `flow-state serve`: `start` with the kit's sign-in required, on any host, loopback included (a
 * loopback install behind an HTTPS proxy is still on a network). Its defaults are a server's:
 * every address, `$PORT` then 4400, no browser. The host does the rest: whether the hash reads,
 * the plain-HTTP rule, the opt-ins, the cookie, `/healthz` and the restart parent.
 */
function serve(values: AppCommandArgs["values"], positionals: readonly string[]): Promise<number> {
  const startedWith = launchEnv();
  // An empty PORT, as a host or compose file can set it, means no port was given.
  const port = (values.port as string | undefined) ?? (startedWith.PORT || undefined);
  if (port !== undefined && !/^\d+$/.test(port)) throw refused(`--port must be a number, not "${port}"`);
  // Required on any host, loopback too: a same-machine proxy is still a network.
  if (!startedWith[HASH_VARIABLE]) throw refused(`${HASH_VARIABLE} isn't set: make it with \`flow-state hash-password\` and set it where Workstation starts, never in a folder's .env.`);
  const host = (values.host as string | undefined) ?? "0.0.0.0";
  // `start` runs this process's command again for each server it starts (its restart parent), so the command becomes that `start`.
  process.argv = [process.argv[0]!, process.argv[1]!, "start", ...positionals.slice(0, 1), "--port", port ?? String(DEFAULT_PORT), "--host", host, "--no-open"];
  return cli.run(process.argv);
}

await cli.run(process.argv);
