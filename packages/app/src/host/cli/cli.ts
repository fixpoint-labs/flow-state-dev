/**
 * `createAppCli`: an app's `init [folder] [--trust]`, `start [folder]`,
 * `doctor [folder]` and `hash-password`. `init` is trust's one confirmation;
 * `start` opens a folder (the one named, else this one when it holds
 * `.flow-state/settings.json`, else the app's default) and serves the app's
 * `start` hook through the one host, behind the host's sign-in when
 * `<APP>_PASSWORD_HASH` is in the launch environment, and only on loopback
 * without it (`sign-in.ts`); `doctor` only reads. Settings are the kit's
 * `config`, so it takes no others.
 * Every app also has the plugin commands `add`, `pack` and `share`, mounted as
 * `AppCommand`s (`plugin-commands.ts`). An app adds its own commands through
 * `commands`, parsed and listed in the help as the built-ins are. With
 * `gitRepository`, `init` also makes a folder it trusts a git repository, when
 * none holds it and git is installed, and commits its settings.
 */
import { existsSync, lstatSync, mkdirSync, readFileSync, realpathSync, rmSync, statSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { dirname, isAbsolute, join, relative, resolve } from "node:path";
import { parseArgs, type ParseArgsOptionsConfig } from "node:util";
import type { z } from "zod";
import type { FlowState } from "../server/flow-state";
import { ENV_FILE, FLOW_STATE_DIR, flowStateDataPath, oldLayoutProblem, SETTINGS_FILE } from "@flow-state-dev/core/flow-state-dir";
import { errorText } from "@flow-state-dev/core/helpers";
import { repositoryIdentity } from "@flow-state-dev/workspace";
import { hostAuthorEnv, hostGit } from "@flow-state-dev/workspace/internal";
import { holdsFormerName, renameFormerFolder, type FormerName } from "../../former-name";
import { launchEnv, readKeys, renameLaunchVariables } from "../../keys";
import { SettingsError, kitSettings } from "../../settings";
import { resolveTrust, type TrustedKit } from "../../trust";
import { isKitConfirmed } from "../../where";
import { confirmTrust, terminalPrompt } from "./confirm-trust";
import { applyKeys, folderLine, IGNORED_HOME_KEYS, keysGoIn, openAppFolder, resolveFolder, type OpenedFolder, type Principals, type SettingsKit } from "./folder";
import { pluginCommands } from "./plugin-commands";
import { pluginsToConfirm } from "../plugins/trusted";
import { hashPasswordCommand, hostSignIn, signInVariables } from "./sign-in";
import { signInMeta } from "../../sign-in-meta";
import { AppHostError } from "../server/host-error";
import { recordFailure, recordRetryFailure } from "../server/last-failure";
import { restartPutBack } from "../server/put-back";
import { launcherPrompt, reportStartFailed, signInFromParent } from "../server/restart-parent";
import { DEFAULT_HOST, runAppHost, type AppHostSignIn } from "../server/serve-host";
import { START_SECRET_FILE } from "../../admin/start-secret";
import { dataDir, startWhere } from "../../scopes";
import { isLoopbackHost } from "@flow-state-dev/node/sign-in";

/** The banner line of a `start` behind the sign-in. A restart keeps sessions: the restart parent holds the cookie key. */
const SIGNED_IN_BANNER = "Sign-in: on. Sessions end when this command stops.";

/** One coding harness's readiness, as `harnessReadiness(...).read()` (`@flow-state-dev/harness-manager`) returns it. */
export interface ReadinessReport {
  readonly label: string;
  readonly ready: boolean;
  readonly reason: string | null;
  readonly remedy: string | null;
}

/** What an app hands {@link createAppCli}. */
export interface AppCliOptions<C extends z.ZodTypeAny> {
  /** The app's name: its data folder (`.flow-state/data/<app>/`) and the prefix of its variables. */
  readonly app: string;
  /** The command a person types, which the help and every message name. Default: `app`. */
  readonly command?: string;
  /**
   * The name the app had before. Its launch variables (`<FORMER>_*`) are read as the new name's, and
   * `init` and `start` rename its settings section and data folder in the folder they open, and in the
   * user's own, before anything is read (`renameFormerFolder`).
   */
  readonly former?: FormerName;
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
   * `process.env`. `"multi"`: a server for many; user-scope settings are each
   * principal's own. Model keys are per install on either (no user `.env` is
   * read for them), and every principal's calls use them.
   */
  readonly principals?: Principals;
  /**
   * What the app says about a folder beyond its settings, such as a part of it that is off and why,
   * one line each: `init` prints them once it is done, and `start` adds them to its banner. Read for
   * the folder the command opened, before `start` serves it. Default: none.
   */
  readonly notices?: (workingRoot: string) => Promise<readonly string[]>;
  /**
   * For `doctor`: each coding harness's readiness, from `harnessReadiness`, for the folder `doctor`
   * opened, asked with that folder's keys in `process.env` as `start` sets them.
   */
  readonly readiness?: (workingRoot: string) => Promise<readonly ReadinessReport[]>;
  /**
   * Build the server for an opened folder: the app's FlowState, with
   * `createFlowState({ dataRoot: opened.dataRoot, modelResolver: opened.models(...) })`.
   * Read the launch environment from `opened.launchEnv`, never `process.env`.
   * Its kits' UI slots draw only once `opened.uiFills(kits)` has built them and
   * its `kit` and `adapter` are installed; its Settings screen reads and saves
   * through `opened.admin({ operator })`, its `flow` and `adapter` installed.
   */
  readonly start: (opened: OpenedFolder<z.output<C>>) => FlowState | Promise<FlowState>;
  /**
   * The app's own commands, by the name typed after the app's. Each is parsed
   * and listed in the help as `init`, `start` and `doctor` are. A name that is
   * a built-in's (`init`, `start`, `doctor`, `hash-password`, `add`, `pack`, `share`, `help`)
   * throws when the CLI is made.
   */
  readonly commands?: Readonly<Record<string, AppCommand>>;
  /**
   * `true`: when no git repository holds the folder (`git rev-parse
   * --show-toplevel` fails there) and nothing is at its `.git` (a folder, a
   * file or a link, dangling or not), `init` runs `git init` in it once
   * `.flow-state/` is written and the folder is trusted, whether this run
   * granted trust (a first grant, or changed values re-confirmed) or the folder
   * was trusted already. When `init` asks, it says first that it makes one;
   * either way it prints `Created a git repository in <folder>.`. It then
   * commits `.flow-state/settings.json` and `.flow-state/.gitignore`, and
   * nothing else, as `<app> init: folder settings`, so the repository has a
   * HEAD a coding run can branch from, and prints `Committed the folder's
   * settings.`. The commit is the operator's when their git names both
   * `user.name` and `user.email`, else the host author turn commits use
   * (`fsdev host <host@fsdev.invalid>`), set in that command's env alone. Like
   * every host git call it runs no hooks; the operator's signing config
   * applies. A failed commit exits 1 naming it, and the repository and the
   * trust stay. With the option or without, a `.flow-state/` there that isn't
   * a real folder, or a settings file or `.gitignore` there that isn't a real
   * file (a link), fails `init` (exit 1), naming it, before anything is
   * written or asked. A repository
   * that holds the folder, a parent's included, is left alone: nothing is
   * committed into it. A `.git` that
   * is there but is no repository fails `init` (exit 1), naming it, and is left
   * untouched: before trust is asked, or after, with the trust kept, when it
   * appears while trust is being asked. A confirmation declined, or an `init`
   * refused, makes none. A failed `git init` exits 1 with git's message, and
   * the folder's trust stays. Without git (`folderRepository`), `init` makes
   * no repository and `start` goes on, unless a `.git` is at or above the
   * folder: then both refuse, writing nothing. Default `false`.
   */
  readonly gitRepository?: boolean;
  /**
   * Extra `<meta name content>` on every page `start` serves (`runAppHost`'s
   * `pageMeta`), read in the process that serves, so a value can come from its
   * launch environment. Never a secret: every page carries it.
   */
  readonly pageMeta?: () => Readonly<Record<string, string>>;
  /**
   * The name the sign-in page shows, for the folder `start` serves (a team's own
   * name, say), read in the process that serves. Default: the app's name.
   */
  readonly signInName?: (workingRoot: string) => string | Promise<string>;
}

/**
 * A command an app mounts on {@link createAppCli} through `commands`. Its
 * arguments are parsed with `parseArgs` as the built-ins' are: positionals
 * allowed, an option it doesn't declare refused as a usage error (exit 2).
 */
export interface AppCommand {
  /** One line for the help, beside the command's name. */
  readonly summary: string;
  /** The options it takes, as `parseArgs` reads them. Absent: none, positionals only. */
  readonly options?: ParseArgsOptionsConfig;
  /**
   * Run it with the parsed arguments, writing through `io` (the process's, or
   * the one a test hands to `run`). Resolves with the exit code. A throw exits
   * 1 with its message, as a built-in's does.
   */
  run(args: AppCommandArgs, io: AppCliIo): Promise<number>;
}

/** What {@link AppCommand.run} is handed: `parseArgs`'s `values` and `positionals`. */
export interface AppCommandArgs {
  readonly values: { readonly [option: string]: string | boolean | (string | boolean)[] | undefined };
  readonly positionals: readonly string[];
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

/** The most a local `git rev-parse` or `git init` may take. */
const LOCAL_GIT_TIMEOUT_MS = 30_000;

/** The commands every app has; an app's own may not take these names. */
const BUILT_IN_COMMANDS = ["init", "start", "doctor", "hash-password", "add", "pack", "share", "link", "help"] as const;

/**
 * An app's `init`, `start`, `doctor`, `hash-password`, `add`, `pack` and `share`, and its own `commands`.
 *
 * @throws Error when one of `commands` takes a built-in command's name, or for `loopbackOnly`, which is gone.
 */
export function createAppCli<C extends z.ZodTypeAny>(options: AppCliOptions<C>): AppCli {
  const { app, command = app, former } = options;
  // Gone with no alias: off loopback `start` signs callers in, or refuses.
  if (Object.hasOwn(options, "loopbackOnly")) {
    throw new Error(`${app}: createAppCli's loopbackOnly is gone. Off loopback, start needs ${signInVariables(app).hash} and signs callers in; without it, start binds loopback only.`);
  }
  if (former !== undefined) renameLaunchVariables(app, former.name);
  const own = options.commands ?? {};
  for (const name of BUILT_IN_COMMANDS) {
    if (Object.hasOwn(own, name)) throw new Error(`${app}: the command "${name}" is a built-in one; give the app's own another name`);
  }
  // The plugin commands are mounted as an app's own are: one dispatch, one help list.
  const principals = options.principals ?? "single";
  const commands: Readonly<Record<string, AppCommand>> = { ...pluginCommands({ command, defaultFolder: options.defaultFolder, formerDefaultFolder: former?.defaultFolder, principals }), ...own };
  const appKits: readonly TrustedKit[] = [options.kit, ...(options.kits ?? [])];
  /** The app's kits, and each plugin's with `trustedOnly` settings in the folder. One that doesn't load can't be asked about, so its settings stay unconfirmed. */
  const kitsOf = async (workingRoot: string, io: AppCliIo): Promise<readonly TrustedKit[]> => {
    try {
      return [...appKits, ...(await pluginsToConfirm(workingRoot, principals))];
    } catch (error) {
      io.write(`The plugins' own settings can't be confirmed now: ${errorText(error)}`);
      return appKits;
    }
  };
  const help = `${command}

Usage:
  ${command} init [folder] [--trust]     Make an app folder and trust it
  ${command} start [folder]              Open the app (--port n, --host h, --no-open, --dotenv file)
  ${command} doctor [folder]             Check what the folder needs
  ${command} hash-password < password    Print the hash ${signInVariables(app).hash} takes
${Object.entries(commands)
  .map(([name, { summary }]) => `  ${command} ${name.padEnd(27)} ${summary}\n`)
  .join("")}
With no folder: this one if it has ${FLOW_STATE_DIR}/${SETTINGS_FILE}, else ${options.defaultFolder}.
`;

  const folderOf = (positionals: readonly string[], io: AppCliIo) =>
    resolveFolder({ folder: positionals[0], cwd: io.cwd, defaultFolder: options.defaultFolder, formerDefaultFolder: former?.defaultFolder, oldLayout: options.oldLayout });

  const renameFormer = async (workingRoot: string, io: AppCliIo) => {
    if (former !== undefined) await renameFormerFolder({ workingRoot, app, former: former.name, configSchema: options.kit.configSchema, write: io.write });
  };

  async function init(argv: readonly string[], io: AppCliIo): Promise<number> {
    const { values, positionals } = args(argv, { trust: { type: "boolean" } });
    const { workingRoot } = folderOf(positionals, io);
    // Before anything is made: a folder still on the old layout isn't made an app's.
    const oldLayout = oldLayoutProblem(workingRoot, options.oldLayout);
    if (oldLayout !== undefined) throw new AppHostError(oldLayout);
    // Before anything is made: a repository at or above `$HOME` (dotfiles) gets no app folder, and
    // with no git, neither does a folder a `.git` is at or above.
    const repository = options.gitRepository === true ? await folderRepository(workingRoot) : undefined;
    const folder = join(workingRoot, FLOW_STATE_DIR);
    // Nothing is written through a link (`mkdirSync` and `writeFileSync` follow one), nor committed as one.
    refuseUnreal(folder, "directory");
    refuseUnreal(join(folder, SETTINGS_FILE), "file");
    refuseUnreal(join(folder, ".gitignore"), "file");
    mkdirSync(folder, { recursive: true });
    if (!existsSync(join(folder, SETTINGS_FILE))) writeFileSync(join(folder, SETTINGS_FILE), "{}\n");
    await renameFormer(workingRoot, io);
    // ER-2: the folder's keys stay out of git.
    const ignore = join(folder, ".gitignore");
    const ignored = existsSync(ignore) ? readFileSync(ignore, "utf8") : "";
    if (!ignored.split("\n").includes(ENV_FILE)) writeFileSync(ignore, `${ignored}${ignored === "" || ignored.endsWith("\n") ? "" : "\n"}${ENV_FILE}\n`);
    io.write(`${app} folder: ${workingRoot}`);
    let makeRepository = false;
    // With no git, no repository is made: the app goes on without one (FIX-3258 D1).
    if (repository?.gitRuns === true && repository.top === undefined) {
      // `git init` would adopt a `.git` git doesn't read as a repository (no HEAD, a link
      // elsewhere), keeping a planted config or hooks, or writing through the link.
      if (pathTaken(dotGitOf(workingRoot))) throw notRepository(workingRoot);
      makeRepository = true;
    }
    const outcome = await confirmTrust({
      workingRoot,
      kits: await kitsOf(workingRoot, io),
      trust: values.trust === true,
      prompt: io.prompt,
      trustCommand: `${command} init --trust ${workingRoot}`,
      write: io.write,
      ...(makeRepository ? { grantNote: `No git repository holds ${workingRoot}: init makes one there (git init) if you confirm.` } : {}),
    });
    if (makeRepository && (outcome === "granted" || outcome === "already")) {
      // The check above ran before the prompt, so a `.git` could appear since. Reserve the path:
      // `mkdir` without `recursive` fails on anything there, a link included, and follows none.
      // `git init` then fills this empty folder, the operator's own at 0700, so another user
      // can't plant into it. A process running as the operator is outside this guard: it can
      // already do anything the operator can.
      const dotGit = dotGitOf(workingRoot);
      try {
        mkdirSync(dotGit, { mode: 0o700 });
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code === "EEXIST") throw notRepository(workingRoot);
        throw error;
      }
      try {
        await hostGit(["init", "--quiet"], { cwd: workingRoot, timeoutMs: LOCAL_GIT_TIMEOUT_MS });
      } catch (error) {
        // Remove only the folder made above, and only while it is still a folder, never a link.
        if (lstatSync(dotGit, { throwIfNoEntry: false })?.isDirectory() === true) rmSync(dotGit, { recursive: true, force: true });
        // Trust stays: it was confirmed, and the repository is a separate step.
        throw new AppHostError(`git init in ${workingRoot} failed: ${errorText(error)}`, 1);
      }
      io.write(`Created a git repository in ${workingRoot}.`);
      try {
        await commitSettings(workingRoot, command);
      } catch (error) {
        // The repository stays: it was made in a folder the operator trusted.
        throw new AppHostError(`Committing the folder's settings in ${workingRoot} failed: ${errorText(error)}`, 1);
      }
      io.write("Committed the folder's settings.");
    }
    for (const line of (await options.notices?.(workingRoot)) ?? []) io.write(line);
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
    const host = values.host ?? DEFAULT_HOST;
    // A restart child has no hash in its environment: its parent hands it over IPC, with the cookie key.
    const handed = await signInFromParent();
    const launched = handed === undefined ? launchEnv() : { ...launchEnv(), [signInVariables(app).hash]: handed.hash };
    // The settings the sign-in's name and the notices read are under the new name by then. A folder on the old layout is refused below, untouched.
    if (oldLayoutProblem(workingRoot, options.oldLayout) === undefined) await renameFormer(workingRoot, io);
    // D1, D2: before anything listens. Off loopback, no hash, no start, whatever the app's resolver.
    const checked = hostSignIn({ app, command, host, workingRoot, launched });
    const signIn = checked === undefined || options.signInName === undefined ? checked : { ...checked, name: await options.signInName(workingRoot) };
    // Read: from here the restart parent holds the hash, so no child, and nothing a child starts (a
    // coding run included), inherits it. This process's own launch record still holds it (FIX-3151 D8).
    delete process.env[signInVariables(app).hash];
    // Before the host runs or anything is written, as in `init`: the home repository gets no app data.
    if (options.gitRepository === true) await folderRepository(workingRoot);
    const check = () => {
      // Before the settings file: a folder still on the old layout is refused by name, not sent to init.
      const oldLayout = oldLayoutProblem(workingRoot, options.oldLayout);
      if (oldLayout !== undefined) throw new AppHostError(oldLayout);
      if (!existsSync(join(workingRoot, FLOW_STATE_DIR, SETTINGS_FILE))) {
        throw new AppHostError(`${workingRoot} is not an app folder yet. Run: ${command} init${choice === "named" ? ` ${workingRoot}` : ""}`);
      }
    };
    const notices = (await options.notices?.(workingRoot)) ?? [];
    const pkg = ownPackage();
    const served = await runAppHost({
      host,
      port,
      ...(signIn === undefined ? {} : { signIn }),
      cwd: pkg?.root ?? io.cwd,
      app: options.pages ?? pkg?.name,
      supervise: true,
      open: values["no-open"] !== true,
      banner: [folderLine(workingRoot, choice), ...notices, ...(signIn === undefined ? [] : [SIGNED_IN_BANNER]), ...proxyNotice(app, host, signIn)],
      // Every page says whether it sits behind the sign-in, so it can offer Sign out (`POST /sign-out`).
      pageMeta: { ...options.pageMeta?.(), ...(signIn === undefined ? {} : { [signInMeta(app)]: "1" }) },
      check,
      // The restart parent's put-back of a restart that fails : its own copies, never a file the child writes.
      restarts: restartPutBack({ app, workingRoot, principals, dataRoot: flowStateDataPath(workingRoot, app) }),
      // FIX-3227: a secret made once per start, in the app's data root: the admin flow's guarded changes need it.
      startSecret: { file: () => join(dataDir(workingRoot, app), START_SECRET_FILE) },
      runtime: async ({ afterRestart, recovering, startSecret }) => {
        check();
        const dataRoot = flowStateDataPath(workingRoot, app);
        try {
          // A git address is staged only where the server is this machine's own (open 1, decided): from
          // the host's own bind, principals and proxy setting, never a request (BP-031).
          const ownMachine = isLoopbackHost(host) && principals === "single" && launched[signInVariables(app).trustProxy] !== "1";
          const opened = await openAppFolder({
            app,
            kit: options.kit,
            workingRoot,
            principals,
            dotenv: values.dotenv ?? [],
            oldLayout: options.oldLayout ?? [],
            ...(former === undefined ? {} : { former }),
            ...(startSecret === undefined ? {} : { startSecret }),
            signsIn: signIn !== undefined,
            gitSources: ownMachine,
            // With a sign-in, a loopback bind may still sit behind a proxy others reach.
            local: ownMachine && signIn === undefined,
            recovering,
          });
          const flowState = await options.start(opened);
          let flowNames: string[];
          try {
            flowNames = (await flowState.getRuntime()).registry.list().map((flow) => flow.id);
          } catch (error) {
            await flowState.dispose().catch(() => {});
            throw new AppHostError(`${app} failed to start: ${errorText(error)}`);
          }
          // The user the app declares for its pages (`createFlowState({ devtool })`): without it a page
          // names the DevTool's default user, and every per-user route refuses it as someone else's.
          const devtoolConfig = flowState.meta.devtool;
          return { serveApp: flowState, flowNames, dataLine: opened.dataRoot, ...(devtoolConfig === undefined ? {} : { devtoolConfig }), releaseRuntime: () => flowState.dispose() };
        } catch (error) {
          // The next start's Settings screen shows what failed, and when (the admin flow's lastFailure).
          const message = errorText(error);
          // The start after a failed restart was put back failed too: recorded beside the first, and the command ends (D2).
          if (recovering) recordRetryFailure(dataRoot, message);
          // A restart the app asked for is undone by the restart parent, which records it: this child writes nothing.
          else if (afterRestart) await reportStartFailed(message);
          // A cold start follows the person's own edit: recorded, never undone (D1).
          else recordFailure(dataRoot, message);
          throw error;
        }
      },
    }).catch((error: unknown) => {
      // serve()'s guard, which runs behind the sign-in too: a flow on the default resolver would
      // take a caller-named user. Refused as bad input, as a host with no hash is.
      if (error instanceof AppHostError && error.message.startsWith(`Refusing to bind ${host}:`)) throw new AppHostError(error.message, EXIT_USAGE);
      throw error;
    });
    return served.exited;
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
      line("fail", "Folder", `no ${FLOW_STATE_DIR}/${SETTINGS_FILE}`, `Run: ${command} init${choice === "named" ? ` ${workingRoot}` : ""}`);
      return 1;
    }
    if (former !== undefined && holdsFormerName(workingRoot, app, former.name)) {
      line("warn", "Old name", `settings or data are still under "${former.name}", unread until renamed`, `Rename them: ${command} start`);
    }
    const kits = await kitsOf(workingRoot, io);
    const trust = await resolveTrust(workingRoot, kits);
    const changed = kits.some((kit) => !isKitConfirmed(trust, kit));
    // Untrusted is a choice, not a problem: the app runs on the user's own settings and keys.
    if (!trust.trusted) line("off", "Trust", "not trusted: its settings that run commands, and its .env, are unused", `To use them: ${command} init --trust`);
    else if (changed) line("warn", "Trust", "trusted, but values only a trusted folder may set changed since", `Confirm them: ${command} init`);
    else line("ok", "Trust", "trusted");
    const where = { ...startWhere(workingRoot, principals), trust };
    try {
      await kitSettings(options.kit).read(where);
      line("ok", "Settings", `${SETTINGS_FILE} reads`);
    } catch (error) {
      if (!(error instanceof SettingsError)) throw error;
      for (const problem of error.problems) line("fail", "Settings", `${problem.file}: ${problem.message}`);
    }
    const keys = await readKeys(where);
    for (const { name, file } of keys.refused) line("warn", "Keys", `${name} in ${file} is ignored: a found env file can't set a proxy, a provider base URL, or what a child process loads or runs`, "Set it in the shell, or remove it");
    if (keys.refused.length === 0) line("ok", "Keys", `${keys.files.length} env file${keys.files.length === 1 ? "" : "s"} read`);
    for (const file of keys.ignored) line("off", "Keys", `${file} is not read: ${IGNORED_HOME_KEYS}`, keysGoIn(workingRoot));
    // `start` runs the app on these keys, so the app is asked what is ready with them.
    applyKeys(keys);
    for (const harness of (await options.readiness?.(workingRoot)) ?? []) {
      if (harness.ready) line("ok", harness.label, "ready");
      else line("off", harness.label, `not set up: ${harness.reason ?? "unknown"}`, harness.remedy ?? undefined);
    }
    return problems === 0 ? 0 : 1;
  }

  return {
    async run(argv = process.argv, given) {
      const io = given ?? processIo();
      const [asked, ...rest] = argv === process.argv ? argv.slice(2) : argv;
      let code: number;
      try {
        switch (asked) {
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
          case "hash-password":
            args(rest, {});
            code = await hashPasswordCommand({ input: process.stdin, write: io.write, error: (text) => process.stderr.write(text) });
            break;
          default:
            if (asked !== undefined && Object.hasOwn(commands, asked)) {
              const mounted = commands[asked]!;
              code = await mounted.run(args(rest, mounted.options ?? {}), io);
              break;
            }
            throw new UsageError(`Unknown command "${asked}". Run: ${command} help`);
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

/**
 * The start-up line for a sign-in on loopback with no `<APP>_TRUST_PROXY`: a proxy in front that
 * keeps the public Host gets 403 then (the loopback Host check), and the 403 itself says nothing.
 */
function proxyNotice(app: string, host: string, signIn: AppHostSignIn | undefined): string[] {
  if (signIn === undefined || signIn.trustProxy === true || !isLoopbackHost(host)) return [];
  return [`Sign-in: behind a proxy that keeps the public Host header? Set ${signInVariables(app).trustProxy}=1, or its requests get 403.`];
}

/** `parseArgs`, folder positional allowed, its refusals as usage errors. */
function args<const T extends ParseArgsOptionsConfig>(argv: readonly string[], config: T) {
  try {
    return parseArgs({ args: [...argv], options: config, allowPositionals: true, strict: true });
  } catch (error) {
    throw new UsageError(errorText(error));
  }
}

/**
 * The top of the git repository that holds `folder`, its own or a parent's;
 * `undefined` when none does. Only git's own answer, exit 128 with "not a git
 * repository", means none.
 *
 * @throws AppHostError (exit 1) when git can't answer (a timeout, a `.git` it
 *   can't read), with git's own message; when git isn't installed, saying how
 *   to install it; for a repository another
 *   user owns, which git refuses, naming the repository top git names, its owner, and how to run as them or
 *   take the folder over.
 */
export async function repositoryTop(folder: string): Promise<string | undefined> {
  try {
    // The match below is on git's English message: `LC_ALL=C` overrides the host's `LANG`/`LC_*`
    // that `hostGit` passes, and under C gettext ignores `LANGUAGE` (which isn't passed anyway).
    const { stdout } = await hostGit(["rev-parse", "--show-toplevel"], { cwd: folder, timeoutMs: LOCAL_GIT_TIMEOUT_MS, env: { LC_ALL: "C" } });
    return resolve(stdout.trim());
  } catch (error) {
    const { code, stderr } = error as { code?: unknown; stderr?: unknown };
    if (code === "ENOENT") throw new AppHostError("git is not installed, and an app's folder lives in a git repository. Install git (on a Mac: xcode-select --install; on Linux: your package manager's git) and run this again.", 1);
    if (code === 128 && typeof stderr === "string" && /not a git repository/i.test(stderr)) return undefined;
    // Git refuses a repository another user owns (a host bind mount, say); nothing here turns that check off.
    if (typeof stderr === "string" && /dubious ownership/i.test(stderr)) {
      // Git refuses over who owns the repository's top, which it names; `folder` may be below it.
      // The quotes end the line: git doesn't escape an apostrophe inside the path.
      const owned = /dubious ownership in repository at '(.*)'\s*$/m.exec(stderr)?.[1] ?? folder;
      const { uid, gid } = statSync(owned);
      throw new AppHostError(
        `${owned} belongs to uid ${uid}, and git refuses a repository another user owns. ` +
          `Run as that user (in Docker: docker run --user ${uid}:${gid} …), or take the folder over: chown -R $(id -u):$(id -g) ${owned}`,
        1,
      );
    }
    throw new AppHostError(`git can't tell whether a repository holds ${folder}: ${errorText(error)}`, 1);
  }
}

/**
 * `repositoryTop` for a folder an app works in, refusing the repository that holds `$HOME`. A home
 * directory under git (dotfiles) holds every folder below it, and the app would otherwise write and
 * commit into it. Refused when the repository's top is `$HOME` or above it, or when it is the home
 * repository by identity (the same common git dir, `repositoryIdentity`): a `.git` file pointing at
 * it, or a linked worktree of it, has a top of its own but commits into the home repository. A
 * separate repository below `$HOME`, a submodule's included (its git dir is its own), is allowed.
 * Paths are compared real, so a symlinked home (macOS `/var` → `/private/var`) is still seen.
 * `init` and `start` (with `gitRepository`) run it before writing anything, on a folder that may not
 * exist yet; an app's `start` hook may run it again when it opens its working repository.
 *
 * @throws AppHostError (exit 1) naming the repository and `git init <folder>`, when it is the
 *   home repository; what `repositoryTop` throws.
 */
export async function workingRepositoryTop(folder: string): Promise<string | undefined> {
  // Ask from the folder's nearest existing ancestor, since git can't run in a folder that isn't there.
  let existing = folder;
  while (!existsSync(existing) && dirname(existing) !== existing) existing = dirname(existing);
  const top = await repositoryTop(existing);
  if (top === undefined) return undefined;
  const home = realpathSync(homedir());
  const toHome = relative(realpathSync(top), home);
  const holdsHome = !toHome.startsWith("..") && !isAbsolute(toHome);
  const identity = repositoryIdentity(existing);
  if (holdsHome || (identity !== undefined && identity === repositoryIdentity(home))) {
    const where = holdsHome ? `inside the git repository at ${top}, which holds your home directory` : `in the git repository your home directory is in (${identity})`;
    throw new AppHostError(`${folder} is ${where}, so nothing is written there. Give the folder its own repository: git init ${folder}`, 1);
  }
  return top;
}

/**
 * What a folder an app works in has: whether git runs on this machine, and when it does, the
 * repository that holds the folder (`workingRepositoryTop`; `undefined` when none does).
 */
export type FolderRepository = { readonly gitRuns: false } | { readonly gitRuns: true; readonly top: string | undefined };

/**
 * `gitRepository`'s check of a folder an app works in, before anything is written there. The folder
 * and its parents are walked for a `.git` first ({@link dotGitHolder}), before git is asked anything,
 * along the path as named and along its real path, so a link into a repository is no way around it;
 * then whether git runs at all is asked on its own (`git --version`), so a `git` that only opens an
 * installer (exits non-zero) reads as none. With no git, a folder no `.git` is at or above answers
 * `{ gitRuns: false }`: the app goes on without a repository. With git, the repository that holds it,
 * as `workingRepositoryTop` answers.
 *
 * @throws AppHostError (exit 1) when git doesn't run and a `.git` is at or above the folder, naming
 *   it, installing git and removing it: nothing tells what that `.git` protects without git. When
 *   `git --version` doesn't end in time. What `workingRepositoryTop` throws.
 */
export async function folderRepository(folder: string): Promise<FolderRepository> {
  const holder = dotGitHolder(folder) ?? dotGitHolder(realFolder(folder));
  if (!(await gitRuns())) {
    if (holder !== undefined) {
      throw new AppHostError(
        `git isn't installed, or doesn't run, and ${join(holder, ".git")} is at or above ${folder}, so nothing is written there. ` +
          `Install git (on a Mac: xcode-select --install; on Linux: your package manager's git), or remove that .git, and run this again.`,
        1,
      );
    }
    return { gitRuns: false };
  }
  return { gitRuns: true, top: await workingRepositoryTop(folder) };
}

/**
 * Whether git runs here: `git --version`, asked on its own. Not found, or a non-zero exit (the
 * macOS installer stub), is no.
 *
 * @throws AppHostError (exit 1) when it doesn't end in time: that is git failing, not git missing.
 */
async function gitRuns(): Promise<boolean> {
  try {
    await hostGit(["--version"], { cwd: tmpdir(), timeoutMs: LOCAL_GIT_TIMEOUT_MS });
    return true;
  } catch (error) {
    const { code, killed } = error as { code?: unknown; killed?: unknown };
    if (code === "ENOENT" || (typeof code === "number" && killed !== true)) return false;
    throw new AppHostError(`git didn't answer git --version: ${errorText(error)}`, 1);
  }
}

/**
 * The folder that holds a `.git` (a folder or a file), `folder` itself or its nearest parent;
 * `undefined` when none does. Read from the disk alone, git is asked nothing, so a refusal resting on
 * it holds where git doesn't run. `folder` need not exist yet.
 */
export function dotGitHolder(folder: string): string | undefined {
  for (let dir = folder; ; dir = dirname(dir)) {
    if (existsSync(join(dir, ".git"))) return dir;
    if (dirname(dir) === dir) return undefined;
  }
}

/** `folder`'s real path: its nearest existing parent's (or its own), links resolved, with the part not made yet kept. */
function realFolder(folder: string): string {
  let existing = resolve(folder);
  while (!existsSync(existing) && dirname(existing) !== existing) existing = dirname(existing);
  return join(realpathSync(existing), relative(existing, resolve(folder)));
}

/** `gitRepository`'s first commit in `workingRoot`, quiet, under {@link hostAuthorEnv}. */
async function commitSettings(workingRoot: string, command: string): Promise<void> {
  const git = (args: string[], env?: Record<string, string>) => hostGit(args, { cwd: workingRoot, timeoutMs: LOCAL_GIT_TIMEOUT_MS, ...(env ? { env } : {}) });
  await git(["add", "--", `${FLOW_STATE_DIR}/${SETTINGS_FILE}`, `${FLOW_STATE_DIR}/.gitignore`]);
  await git(["commit", "--quiet", "-m", `${command} init: folder settings`], await hostAuthorEnv(workingRoot));
}

/**
 * `init`'s refusal, before it writes anything, of a settings path that is
 * there but isn't a real `kind` (a link, say): `init` would write through it,
 * and git would commit it as a link.
 *
 * @throws AppHostError (exit 1) naming `path`.
 */
function refuseUnreal(path: string, kind: "directory" | "file"): void {
  const stat = lstatSync(path, { throwIfNoEntry: false });
  if (stat !== undefined && !(kind === "directory" ? stat.isDirectory() : stat.isFile())) {
    throw new AppHostError(`${path} isn't a real ${kind}; replace it with one, then run init again`, 1);
  }
}

/** The folder's `.git` path. */
function dotGitOf(workingRoot: string): string {
  return join(workingRoot, ".git");
}

/** `init`'s refusal of a `.git` git doesn't read as a repository: exit 1, naming it. */
function notRepository(workingRoot: string): AppHostError {
  return new AppHostError(`${dotGitOf(workingRoot)} exists but isn't a repository; remove or fix it, then run init again`, 1);
}

/** Whether anything is at `path`, a link included, dangling or not: `lstat`, never following it. */
function pathTaken(path: string): boolean {
  try {
    lstatSync(path);
    return true;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return false;
    throw error;
  }
}

/** The process's io: a question in the launcher's window when one started it, else only where both ends are a terminal. */
function processIo(): AppCliIo {
  const launcher = launcherPrompt();
  if (launcher !== undefined) return { cwd: process.cwd(), ...launcher };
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
