/**
 * `createAppCli`: an app's `init [folder] [--trust]`, `start [folder]` and
 * `doctor [folder]`. `init` is trust's one confirmation; `start` opens a folder
 * (the one named, else this one when it holds `.flow-state/settings.json`, else
 * the app's default) and serves the app's `start` hook through the one host;
 * `doctor` only reads. Settings are the kit's `config`, so it takes no others.
 */
import { existsSync, mkdirSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { parseArgs, type ParseArgsOptionsConfig } from "node:util";
import type { z } from "zod";
import type { FlowState } from "../server/flow-state";
import { ENV_FILE, FLOW_STATE_DIR, flowStateDataPath, oldLayoutProblem, SETTINGS_FILE } from "@flow-state-dev/core/flow-state-dir";
import { errorText } from "@flow-state-dev/core/helpers";
import { readKeys } from "../../keys";
import { SettingsError, kitSettings } from "../../settings";
import { resolveTrust, type TrustedKit } from "../../trust";
import { isKitConfirmed } from "../../where";
import { confirmTrust, terminalPrompt } from "./confirm-trust";
import { folderLine, openAppFolder, resolveFolder, type OpenedFolder, type Principals, type SettingsKit } from "./folder";
import { AppHostError } from "../server/host-error";
import { recordFailure } from "../server/last-failure";
import { runAppHost } from "../server/serve-host";

/** One coding harness's readiness, as `harnessReadiness(...).read()` (`@flow-state-dev/harness-manager`) returns it. */
export interface ReadinessReport {
  readonly label: string;
  readonly ready: boolean;
  readonly reason: string | null;
  readonly remedy: string | null;
}

/** What an app hands {@link createAppCli}. */
export interface AppCliOptions<C extends z.ZodTypeAny> {
  /** The app's name: its data folder (`.flow-state/data/<app>/`) and the command the help names. */
  readonly app: string;
  /** The kit whose `config` is the app's settings. */
  readonly kit: SettingsKit<C>;
  /**
   * Paths, relative to a folder, of the app's own layout before `.flow-state/`
   * (`teammates.json`, `.teammates/`), `/`-separated, a `*` segment matching any
   * one entry (`oldLayoutProblem`). `init`, `start` and `doctor` refuse a folder
   * holding one by name, as they refuse core's `OLD_LAYOUT`; nothing reads them.
   */
  readonly oldLayout?: readonly string[];
  /** Other kits whose settings the folder holds: `init` confirms their `trustedOnly` values too. */
  readonly kits?: readonly TrustedKit[];
  /** The port `start` listens on when `--port` names none. Default: a free one. */
  readonly defaultPort?: number;
  /**
   * The app's pages as `fsdev dev --app` names them: a package or subpath whose
   * `getAssetPath()` returns them, resolved from the app's own package. Default:
   * the package whose command this process runs.
   */
  readonly pages?: string;
  /** The folder `start` and `init` open when none is named and this one isn't an app's (D1). `~` is the home folder. */
  readonly defaultFolder: string;
  /**
   * `"single"` (default): one person's install; start-up applies the keys to
   * `process.env`. `"multi"`: a server for many; each model call resolves with
   * its own principal's keys, which are never written to `process.env`.
   */
  readonly principals?: Principals;
  /** For `doctor`: each coding harness's readiness, from `harnessReadiness`. */
  readonly readiness?: () => Promise<readonly ReadinessReport[]>;
  /**
   * Build the server for an opened folder: the app's FlowState, with
   * `createFlowState({ dataRoot: opened.dataRoot, modelResolver: opened.models(...) })`.
   * Read the launch environment from `opened.launchEnv`, never `process.env`.
   * Its kits' UI slots draw only once `opened.uiFills(kits)` has built them and
   * its `kit` and `adapter` are installed; its Settings screen reads and saves
   * through `opened.admin({ operator })`, its `flow` and `adapter` installed.
   */
  readonly start: (opened: OpenedFolder<z.output<C>>) => FlowState | Promise<FlowState>;
}

/** Where a command reads and writes: the process's, unless a test hands in its own. */
export interface AppCliIo {
  readonly cwd: string;
  write(line: string): void;
  /** Ask the operator. Absent: no terminal to ask on. */
  prompt?(question: string): Promise<string>;
}

/** An app's command line. */
export interface AppCli {
  /**
   * Run one command. Pass `process.argv` (or the arguments after the command
   * name). Resolves with the exit code; with the process's own io, also sets
   * `process.exitCode`. `start` resolves only once its server stops for good.
   */
  run(argv?: readonly string[], io?: AppCliIo): Promise<number>;
}

/** Bad arguments: exit 2. */
const EXIT_USAGE = 2;

class UsageError extends Error {}

/** An app's `init`, `start` and `doctor`. */
export function createAppCli<C extends z.ZodTypeAny>(options: AppCliOptions<C>): AppCli {
  const { app } = options;
  const principals = options.principals ?? "single";
  const kits: readonly TrustedKit[] = [options.kit, ...(options.kits ?? [])];
  const help = `${app}

Usage:
  ${app} init [folder] [--trust]     Make an app folder and trust it
  ${app} start [folder]              Open the app (--port n, --host h, --no-open, --dotenv file)
  ${app} doctor [folder]             Check what the folder needs

With no folder: this one if it has ${FLOW_STATE_DIR}/${SETTINGS_FILE}, else ${options.defaultFolder}.
`;

  // With no folder named, one still on the old layout is this one, so the command refuses it by name
  // instead of opening the default folder past it.
  const folderOf = (positionals: readonly string[], io: AppCliIo) =>
    positionals[0] === undefined && oldLayoutProblem(io.cwd, options.oldLayout) !== undefined
      ? { workingRoot: resolve(io.cwd), choice: "here" as const }
      : resolveFolder({ folder: positionals[0], cwd: io.cwd, defaultFolder: options.defaultFolder });

  async function init(argv: readonly string[], io: AppCliIo): Promise<number> {
    const { values, positionals } = args(argv, { trust: { type: "boolean" } });
    const { workingRoot } = folderOf(positionals, io);
    // Before anything is made: a folder still on the old layout isn't made an app's.
    const oldLayout = oldLayoutProblem(workingRoot, options.oldLayout);
    if (oldLayout !== undefined) throw new AppHostError(oldLayout);
    const folder = join(workingRoot, FLOW_STATE_DIR);
    mkdirSync(folder, { recursive: true });
    if (!existsSync(join(folder, SETTINGS_FILE))) writeFileSync(join(folder, SETTINGS_FILE), "{}\n");
    // ER-2: the folder's keys stay out of git.
    const ignore = join(folder, ".gitignore");
    const ignored = existsSync(ignore) ? readFileSync(ignore, "utf8") : "";
    if (!ignored.split("\n").includes(ENV_FILE)) writeFileSync(ignore, `${ignored}${ignored === "" || ignored.endsWith("\n") ? "" : "\n"}${ENV_FILE}\n`);
    io.write(`${app} folder: ${workingRoot}`);
    await confirmTrust({
      workingRoot,
      kits,
      trust: values.trust === true,
      prompt: io.prompt,
      trustCommand: `${app} init --trust ${workingRoot}`,
      write: io.write,
    });
    return 0;
  }

  async function start(argv: readonly string[], io: AppCliIo): Promise<number> {
    const { values, positionals } = args(argv, {
      port: { type: "string" },
      host: { type: "string" },
      "no-open": { type: "boolean" },
      dotenv: { type: "string", multiple: true },
    });
    const port = values.port === undefined ? (options.defaultPort ?? 0) : Number(values.port);
    if (!Number.isInteger(port) || port < 0 || port > 65535) throw new UsageError(`Invalid port: ${values.port ?? options.defaultPort}`);
    const { workingRoot, choice } = folderOf(positionals, io);
    const check = () => {
      // Before the settings file: a folder still on the old layout is refused by name, not sent to init.
      const oldLayout = oldLayoutProblem(workingRoot, options.oldLayout);
      if (oldLayout !== undefined) throw new AppHostError(oldLayout);
      if (!existsSync(join(workingRoot, FLOW_STATE_DIR, SETTINGS_FILE))) {
        throw new AppHostError(`${workingRoot} is not an ${app} folder yet. Run: ${app} init${choice === "named" ? ` ${workingRoot}` : ""}`);
      }
    };
    const pkg = ownPackage();
    const host = await runAppHost({
      host: values.host,
      port,
      cwd: pkg?.root ?? io.cwd,
      app: options.pages ?? pkg?.name,
      supervise: true,
      open: values["no-open"] !== true,
      banner: [folderLine(workingRoot, choice)],
      check,
      runtime: async () => {
        check();
        try {
          const opened = await openAppFolder({ app, kit: options.kit, workingRoot, principals, dotenv: values.dotenv ?? [], oldLayout: options.oldLayout ?? [] });
          const flowState = await options.start(opened);
          let flowNames: string[];
          try {
            flowNames = (await flowState.getRuntime()).registry.list().map((flow) => flow.id);
          } catch (error) {
            await flowState.dispose().catch(() => {});
            throw new AppHostError(`${app} failed to start: ${errorText(error)}`);
          }
          return { serveApp: flowState, flowNames, dataLine: opened.dataRoot, releaseRuntime: () => flowState.dispose() };
        } catch (error) {
          // The next start's Settings screen shows what failed, and when (the admin flow's lastFailure).
          recordFailure(flowStateDataPath(workingRoot, app), errorText(error));
          throw error;
        }
      },
    });
    return host.exited;
  }

  async function doctor(argv: readonly string[], io: AppCliIo): Promise<number> {
    const { positionals } = args(argv, {});
    const { workingRoot, choice } = folderOf(positionals, io);
    let problems = 0;
    const line = (status: "ok" | "off" | "warn" | "fail", name: string, detail: string, fix?: string) => {
      if (status === "warn" || status === "fail") problems += 1;
      io.write(`${status.padEnd(5)} ${name.padEnd(14)} ${detail}${fix === undefined ? "" : `\n      ${"".padEnd(14)} ${fix}`}`);
    };
    io.write(folderLine(workingRoot, choice));
    const oldLayout = oldLayoutProblem(workingRoot, options.oldLayout);
    if (oldLayout !== undefined) line("fail", "Old layout", oldLayout);
    if (!existsSync(join(workingRoot, FLOW_STATE_DIR, SETTINGS_FILE))) {
      line("fail", "Folder", `no ${FLOW_STATE_DIR}/${SETTINGS_FILE}`, `Run: ${app} init${choice === "named" ? ` ${workingRoot}` : ""}`);
      return 1;
    }
    const trust = await resolveTrust(workingRoot, kits);
    const changed = kits.some((kit) => !isKitConfirmed(trust, kit));
    // Untrusted is a choice, not a problem: the app runs on the user's own settings and keys.
    if (!trust.trusted) line("off", "Trust", "not trusted: its settings that run commands, and its .env, are unused", `To use them: ${app} init --trust`);
    else if (changed) line("warn", "Trust", "trusted, but values only a trusted folder may set changed since", `Confirm them: ${app} init`);
    else line("ok", "Trust", "trusted");
    const where = { workingRoot, trust, ...(principals === "multi" ? { principal: null, principals: "multi" as const } : {}) };
    try {
      await kitSettings(options.kit).read(where);
      line("ok", "Settings", `${SETTINGS_FILE} reads`);
    } catch (error) {
      if (!(error instanceof SettingsError)) throw error;
      for (const problem of error.problems) line("fail", "Settings", `${problem.file}: ${problem.message}`);
    }
    const keys = await readKeys(where);
    for (const { name, file } of keys.refused) line("warn", "Keys", `${name} in ${file} is ignored: a found env file can't set a proxy or a provider base URL`, "Set it in the shell, or remove it");
    if (keys.refused.length === 0) line("ok", "Keys", `${keys.files.length} env file${keys.files.length === 1 ? "" : "s"} read`);
    for (const harness of (await options.readiness?.()) ?? []) {
      if (harness.ready) line("ok", harness.label, "ready");
      else line("off", harness.label, `not set up: ${harness.reason ?? "unknown"}`, harness.remedy ?? undefined);
    }
    return problems === 0 ? 0 : 1;
  }

  return {
    async run(argv = process.argv, given) {
      const io = given ?? processIo();
      const [command, ...rest] = argv === process.argv ? argv.slice(2) : argv;
      let code: number;
      try {
        switch (command) {
          case undefined:
          case "help":
          case "--help":
          case "-h":
            io.write(help);
            code = 0;
            break;
          case "init":
            code = await init(rest, io);
            break;
          case "start":
            code = await start(rest, io);
            break;
          case "doctor":
            code = await doctor(rest, io);
            break;
          default:
            throw new UsageError(`Unknown command "${command}". Run: ${app} help`);
        }
      } catch (error) {
        io.write(error instanceof UsageError || error instanceof AppHostError || error instanceof SettingsError ? error.message : `Unexpected error: ${errorText(error)}`);
        code = error instanceof UsageError ? EXIT_USAGE : error instanceof AppHostError ? error.exitCode : 1;
      }
      if (given === undefined) process.exitCode = code;
      return code;
    },
  };
}

/** `parseArgs`, folder positional allowed, its refusals as usage errors. */
function args<const T extends ParseArgsOptionsConfig>(argv: readonly string[], config: T) {
  try {
    return parseArgs({ args: [...argv], options: config, allowPositionals: true, strict: true });
  } catch (error) {
    throw new UsageError(errorText(error));
  }
}

/** The process's io: a question only where both ends are a terminal. */
function processIo(): AppCliIo {
  const prompt = terminalPrompt(process.stdout);
  return {
    cwd: process.cwd(),
    write: (line) => process.stdout.write(`${line}\n`),
    ...(prompt === undefined ? {} : { prompt }),
  };
}

/**
 * The package whose command this process runs (`process.argv[1]`, followed
 * through links): its name and root. Its `getAssetPath()` names the pages
 * `start` serves, resolved as `fsdev dev --app <name>` resolves them.
 */
function ownPackage(): { name: string; root: string } | undefined {
  const entry = process.argv[1];
  if (entry === undefined) return undefined;
  let dir: string;
  try {
    dir = dirname(realpathSync(entry));
  } catch {
    return undefined;
  }
  for (; ; dir = dirname(dir)) {
    const manifest = join(dir, "package.json");
    if (existsSync(manifest)) {
      const name = (JSON.parse(readFileSync(manifest, "utf8")) as { name?: unknown }).name;
      return typeof name === "string" ? { name, root: dir } : undefined;
    }
    if (dirname(dir) === dir) return undefined;
  }
}
