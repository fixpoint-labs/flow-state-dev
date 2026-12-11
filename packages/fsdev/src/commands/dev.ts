/**
 * `fsdev dev` command — starts an HTTP dev server serving the flow API and DevTool UI.
 *
 * Loads an `fsdev.config.*` (or discovers flows from conventional directories
 * and registers them in a FlowRegistry), then hands the runtime to the app
 * kit's host, which mounts `/api/flows/*` and serves the DevTool static assets
 * (with SPA fallback) for all other requests.
 *
 * With `--app <package|dir>`, an app's built pages take the root of the port
 * instead, beside the same API, and the DevTool moves to a port of its own over
 * the same runtime. Each page the app serves carries the DevTool's address as
 * the `fsdev-devtool-url` meta. fsdev knows nothing else about the app.
 *
 * `--host` binds loopback by default. A non-loopback host runs `fsdev serve`'s
 * authentication guard, refuses a config that hands its page a bearer token, and
 * leaves the anonymous debug surface closed.
 *
 * `--watch` (loopback only) runs this command again as a child under
 * `node --watch` and restarts it on a Lab change, reloading the open pages; an
 * `--app` with a source folder is served through its own Vite.
 *
 * Serving is the app kit's one host (`runAppHost` from `@flow-state-dev/app/host`),
 * the same one an app's own CLI starts on. What is fsdev's here is the runtime:
 * an `fsdev.config.*`'s FlowState, or flows discovered over local stores.
 */
import { existsSync } from "node:fs";
import { dirname, isAbsolute, resolve } from "node:path";
import type { Command } from "commander";
import {
  createFlowApiRouter,
  createFlowRegistry,
  resolveDurabilityProvider,
  type FlowState
} from "@flow-state-dev/engine";
import { createModelResolver } from "@flow-state-dev/core";
import type { DevToolConnectionConfig, FlowApiRouter } from "@flow-state-dev/engine/host";
import { isLoopbackHost } from "@flow-state-dev/node";
import { DEFAULT_HOST, reportWatchFiles, runAppHost, type AppHostOptions, type HostRuntime } from "@flow-state-dev/app/host";
import { appDataName, openLocalStores, parseStoreFlag, STORE_FLAG_HELP, type LocalStoreKind } from "../local-store";
import { declaredDevtoolConfig } from "../devtool-config";
import { formatFailedImportSection } from "../resolve-flow";
import { locateConfig } from "../load-config";
import { resolveRuntimeSource, assertNoFlowDirWithConfig } from "../resolve-runtime";
import { forceModelResolver } from "@flow-state-dev/core/internal";
import { CliError } from "../resolve-block";
import { cliAction, collectValues } from "../cli-options";
import { EXIT_INVALID_ARGS, EXIT_DISCOVERY_ERROR, EXIT_CONFIG_ERROR } from "../exit-codes";
import { errorText } from "@flow-state-dev/core/helpers";

/** Options for {@link executeDevCommand}: the `fsdev dev` flags, plus programmatic extras. */
export interface DevCommandOptions {
  port?: string;
  flowDir?: string[];
  /** Explicit `--dotenv <path>` entries to load before the cwd `.env.local` walk-up. */
  dotenv?: string[];
  model?: string;
  open?: boolean;
  /**
   * fsdev config selection. A string is an explicit `--config <path>`; `false`
   * is `--no-config`; `true`/absent means search for `fsdev.config.*` in cwd.
   */
  config?: string | boolean;
  /** Override the working directory (defaults to process.cwd()). For tests. */
  cwd?: string;
  /**
   * `--app <package|dir>`: serve this app's built pages at the root, the DevTool beside them.
   * The path of the package's module file also names the package, wherever `cwd` is.
   */
  app?: string;
  /** `--host <host>`: the host to bind. Default `127.0.0.1`. */
  host?: string;
  /** `--allow-unauthenticated`: bind a network host even if a flow has no authentication. */
  allowUnauthenticated?: boolean;
  /**
   * `--watch`: restart when a file the config loaded changes, and reload open
   * pages; serve an app's source through Vite when it has one. Loopback only.
   * The process's own entry (`process.argv[1]`) is re-run with the same
   * arguments under `node --watch`, so a command that wraps this one restarts
   * as itself and passes the same options again.
   */
  watch?: boolean;
  /**
   * Extra `<meta name content>` tags for every HTML page served at the root of
   * the port. Programmatic only, for a command that wraps `fsdev dev`. Written
   * on any host, so never a secret.
   */
  pageMeta?: Record<string, string>;
  /**
   * `false`: serve no DevTool, and leave the debug surface and verbose tracing
   * it reads off on loopback too. Programmatic only, for a command that serves
   * a product's pages through this one and shows its users no DevTool.
   */
  devtool?: boolean;
  /** `--store`: the local store without an app config (default SQLite). */
  store?: LocalStoreKind;
}

/** The running dev server, as {@link executeDevCommand} returns it. */
export interface DevServer {
  /** Address of the pages at the root of the port (the DevTool, or the `--app` pages). */
  readonly url: string;
  /** The DevTool's address when it runs on a port of its own beside an app; else `undefined`. */
  readonly devtoolUrl: string | undefined;
  /**
   * Close the servers and dispose the runtime, without exiting the process.
   * Also removes the SIGINT/SIGTERM handlers the command installed. Idempotent.
   */
  close(): Promise<void>;
}

/** Registers the `dev` subcommand on the given commander program. */
export function registerDevCommand(program: Command): void {
  program
    .command("dev")
    .description("Start the DevTool dev server with auto-discovered flows")
    .option("-p, --port <port>", "Port to listen on", "4200")
    .option("--host <host>", "Host to bind (default: 127.0.0.1)")
    .option("--allow-unauthenticated", "Bind a network host even if a flow has no authentication configured")
    .option("--app <package|dir>", "Serve an app's built pages at the root; the DevTool moves to its own port")
    .option("--watch", "Restart when a file your config loaded changes, and reload open pages (loopback only)")
    .option("--flow-dir <path>", "Override flow discovery root (repeatable)", collectValues, undefined)
    .option("--dotenv <path>", "Load a specific .env file, e.g. an app's (repeatable, resolved from cwd)", collectValues, undefined)
    .option("--config <path>", "Path to an fsdev config file (default: fsdev.config.{ts,mts,js,mjs} in cwd)")
    .option("--no-config", "Ignore fsdev.config.* and use directory discovery")
    .option("-m, --model <model>", "Override model for generator blocks run in this process")
    .option("--no-open", "Don't open the browser automatically")
    .option("--store <kind>", STORE_FLAG_HELP)
    .action(cliAction(async (options: DevCommandOptions) => {
      await executeDevCommand(options);
    }));
}

/**
 * Core execution logic for `fsdev dev`, separated for testability. Resolves once
 * the server listens, with a handle to stop it; SIGINT/SIGTERM stop it and exit.
 *
 * With `watch`, the process supervises instead: it resolves once a child runs
 * the server under `node --watch`, and the child, which runs this same
 * function, serves. Both halves are the app kit's host.
 */
export async function executeDevCommand(options: DevCommandOptions): Promise<DevServer> {
  // A whole number in range: parseInt would bind 12 for "12abc".
  const portInput = options.port ?? "4200";
  const port = /^\d+$/.test(portInput) ? Number(portInput) : NaN;
  if (!Number.isInteger(port) || port > 65535) {
    throw new CliError(`Invalid port: ${options.port}`, EXIT_CONFIG_ERROR);
  }
  const host = options.host ?? DEFAULT_HOST;
  const cwd = options.cwd ?? process.cwd();

  return runAppHost({
    host,
    port,
    cwd,
    app: options.app,
    watch: options.watch === true,
    open: options.open,
    allowUnauthenticated: options.allowUnauthenticated,
    pageMeta: options.pageMeta,
    ...devHostOptions({ ...options, cwd, host, dataApp: appDataName(options.app) }),
  });
}

/**
 * fsdev's half of a host: the runtime `fsdev dev` serves (an `fsdev.config.*`'s
 * FlowState, or discovered flows over local stores), the DevTool beside it, the
 * parent's input checks and the folder a `--watch` child watches. Hand it to
 * `runAppHost` from `@flow-state-dev/app/host` with the address and the app; a
 * command that serves a Lab through the app kit's host does too.
 */
export function devHostOptions(
  options: Pick<DevCommandOptions, "cwd" | "config" | "flowDir" | "dotenv" | "model" | "store" | "devtool" | "host"> & {
    /** The app the local store's data folder is named for, when no config names stores. Default `"fsdev"`. */
    dataApp?: string;
  },
): Pick<AppHostOptions, "runtime" | "devtool" | "check" | "watchDir"> {
  const cwd = options.cwd ?? process.cwd();
  const host = options.host ?? DEFAULT_HOST;
  return {
    devtool: options.devtool === false ? undefined : resolveDevToolAssets,
    check: () => {
      if (typeof options.config === "string") locateConfig({ cwd, configPath: options.config });
      for (const file of options.dotenv ?? []) {
        const path = isAbsolute(file) ? file : resolve(cwd, file);
        if (!existsSync(path)) throw new CliError(`--dotenv file not found: ${path}`, EXIT_CONFIG_ERROR);
      }
    },
    watchDir: () => {
      const configPath =
        options.config === false
          ? undefined
          : locateConfig({ cwd, configPath: typeof options.config === "string" ? options.config : undefined });
      return configPath === undefined ? undefined : dirname(configPath);
    },
    runtime: () => resolveDevRuntime({ ...options, cwd }, host, isLoopbackHost(host)),
  };
}

/**
 * Load the config (or discover flows) and resolve the runtime, applying the
 * network-bind guards. Throws a CliError for bad input, as `fsdev dev` reports it.
 */
async function resolveDevRuntime(options: Pick<DevCommandOptions, "cwd" | "config" | "flowDir" | "dotenv" | "model" | "store" | "devtool"> & { dataApp?: string }, host: string, loopback: boolean): Promise<HostRuntime> {
  // 0-1. Load .env and resolve the runtime source (shared prelude). With an
  // fsdev.config.*, the dev server serves the app's own router (so the DevTool
  // observes the app's real stores/flows); otherwise it discovers flows and
  // builds a router over local SQLite stores. `fsdev dev` is local-only: before
  // the config loads, opt into the privileged debug surface and verbose tracing
  // so the DevTool's Resources panel and per-step snapshots work. The config's
  // FlowState builds its router lazily, so these must be env defaults set before
  // the config loads (createFlowApiRouter reads them when the FlowState doesn't
  // pass an explicit value) — and after env files, so a .env override still wins.
  const resolved = await resolveRuntimeSource({
    cwd: options.cwd,
    config: options.config,
    flowDir: options.flowDir,
    dotenv: options.dotenv,
    beforeConfigLoad: (envFiles) => {
      // A watch child restarts on a save to an env file it loaded.
      reportWatchFiles(envFiles);
      // Never on a network bind: the debug surface reads full server state and
      // admits Origin-less requests, which only a loopback page may make. Nor
      // with no DevTool to read it (`devtool: false`, a product's server).
      if (!loopback || options.devtool === false) {
        // Force off rather than leave unset: a .env file, the shell, or an
        // earlier loopback run in this process may have turned them on.
        process.env.FSDEV_DEBUG_ENDPOINTS = "0";
        process.env.FSDEV_DEBUG_ALLOW_ANONYMOUS_LOCAL = "0";
      } else if (options.config !== false) {
        process.env.FSDEV_DEBUG_ENDPOINTS ??= "1";
        // The DevTool's same-origin GETs carry no Origin header; the engine
        // closes the debug surface to those unless opted in. Safe here: this
        // branch runs only for a loopback bind.
        process.env.FSDEV_DEBUG_ALLOW_ANONYMOUS_LOCAL ??= "1";
        process.env.FSDEV_TRACING_LEVEL ??= "verbose";
      }
    },
  });

  let serveApp: FlowState | FlowApiRouter;
  let flowNames: string[];
  let dataLine: string;
  let closeStores: (() => void) | undefined;
  // DevTool connection config declared in the app's fsdev.config.ts (userId /
  // bearer token). Only the config path has a FlowState to read it from; the
  // discovery path serves a bare router with no such config.
  let devtoolConfig: DevToolConnectionConfig | undefined;

  let storeKind: LocalStoreKind | undefined;
  try {
    storeKind = parseStoreFlag(options.store, resolved.source === "config");
  } catch (err) {
    if (resolved.source === "config") await resolved.flowState.dispose().catch(() => {});
    throw err;
  }

  if (resolved.source === "config") {
    // --- config path: serve the app's own FlowState ---
    if (options.model !== undefined) {
      throw new CliError(
        "--model can't be combined with fsdev.config.*; the config builds the router with its own " +
          "resolver. Set the model in the config, or pass --no-config.",
        EXIT_INVALID_ARGS,
      );
    }
    assertNoFlowDirWithConfig(options.flowDir);
    // serve() resolves getRouter() (triggering store init) and disposes the
    // FlowState on close(), so the dev command owns no stores in this path.
    serveApp = resolved.flowState;
    // Resolve the runtime now so the banner lists flow KINDS (what `fsdev run`
    // takes as its argument), not the config's map keys. getRuntime is memoized,
    // so serve() reuses this resolution rather than initializing stores twice.
    let runtime;
    try {
      runtime = await resolved.flowState.getRuntime();
    } catch (err) {
      // Store init opened (or partially opened) the app's pools before it
      // rejected; dispose so connections aren't leaked until process exit.
      await resolved.flowState.dispose().catch(() => {});
      throw new CliError(
        `Failed to initialize fsdev config ${resolved.configPath}: ${errorText(err)}`,
        EXIT_CONFIG_ERROR,
      );
    }
    flowNames = runtime.registry.list().map((f) => f.id);
    dataLine = `config: ${resolved.configPath}`;
    // `meta` is a sync getter — no extra store init. Injected into the DevTool
    // page by serve() so a secured flow is debuggable without hand-editing
    // DevTool settings. Normalize an empty/blank-only `devtool` block to
    // undefined so serve() leaves the static path byte-identical to production.
    devtoolConfig = declaredDevtoolConfig(resolved.flowState);

    if (!loopback) {
      // serve() writes the devtool block into loopback pages only, so a page on
      // this host would open without the bearer the config requires.
      if ((devtoolConfig?.bearerToken?.trim().length ?? 0) > 0) {
        await resolved.flowState.dispose().catch(() => {});
        throw new CliError(
          `Refusing to bind ${host}: this config hands its page a bearer token, and that token only ever ` +
            `goes to a page on a loopback host. Bind --host 127.0.0.1.`,
          EXIT_CONFIG_ERROR,
        );
      }
    }
  } else {
    // --- discovery path: scan flows, build a router over local SQLite ---
    if (!loopback) {
      // The discovered router opens the debug surface and has no authentication
      // to check; a network bind needs a config, as `fsdev serve` does.
      throw new CliError(
        `Refusing to bind ${host}: a non-loopback host needs an fsdev config (--config), ` +
          `so its authentication can be checked.`,
        EXIT_CONFIG_ERROR,
      );
    }
    if (resolved.flows.length === 0) {
      const searched = resolved.searchedDirs.join(", ");
      throw new CliError(
        `No flows found. Searched: ${searched}\n` +
        `Place flow definitions in src/flows/ or flows/, or use --flow-dir.` +
        formatFailedImportSection(resolved.importFailures),
        EXIT_DISCOVERY_ERROR,
      );
    }

    const registry = createFlowRegistry();
    registry.registerMany(resolved.flows);

    // SQLite by default: the filesystem store's event writes don't hold real
    // load (FIX-406 6A). The file a no-config `fsdev run` writes (FIX-2063 D1).
    const local = await openLocalStores(storeKind, options.dataApp);
    const stores = local.stores;

    const modelResolver =
      options.model !== undefined
        ? forceModelResolver(createModelResolver(), options.model)
        : undefined;

    serveApp = createFlowApiRouter({
      registry,
      stores,
      // The runtime options travel as one bundle: given `runtimeConfig`, the
      // router reads none of its flat runtime options.
      runtimeConfig: {
        modelResolver,
        // The DevTool observes per-step state snapshots, so the dev server runs
        // at the most verbose tracing level (FIX-406 6H).
        tracingLevel: "verbose",
        // The data folder the local store sits in, so a block's own files sit beside it (FIX-3177 D1).
        dataRoot: local.dataRoot,
        // Durable by the one engine rule (FIX-2063 D2): on wherever the stores
        // persist, so a stop is held and this router's sweeper fires its deadline.
        durabilityProvider: resolveDurabilityProvider({ stores }),
      },
      // fsdev dev is local-only by definition; opt in to the privileged debug
      // surface so the DevTool's Resources panel can read full server state.
      debugEndpointsEnabled: true,
      // The DevTool's same-origin GETs carry no Origin header; this server
      // binds 127.0.0.1, so admitting them is safe.
      debugAllowAnonymousLocal: true,
      onError: (error: Error, context: { method: string; path: string }) => {
        process.stderr.write(`[API error] ${context.method} ${context.path}: ${error.message}\n`);
      },
    });
    flowNames = resolved.flows.map((f) => f.id);
    dataLine = local.dataLine;
    // The router holds these stores directly (not via a FlowState), so serve()
    // can't dispose them — the dev command closes them in its teardown.
    closeStores = local.close;
  }

  // Release the resolved runtime when a server fails to bind: dispose the
  // config's FlowState, or close the discovery path's SQLite stores.
  const releaseRuntime = async () => {
    if (resolved.source === "config") await resolved.flowState.dispose().catch(() => {});
    else closeStores?.();
  };

  return {
    serveApp,
    flowNames,
    dataLine,
    devtoolConfig,
    closeStores,
    releaseRuntime,
  };
}

/**
 * Resolves the DevTool static assets directory.
 * Tries the published @flow-state-dev/devtool package first,
 * then falls back to a local monorepo build.
 */
async function resolveDevToolAssets(): Promise<string> {
  // Try the @flow-state-dev/devtool package
  try {
    const devtoolPkg = await import("@flow-state-dev/devtool");
    return devtoolPkg.getDevToolAssetPath();
  } catch {
    // Not installed or assets not built — try fallback
  }

  // Monorepo fallback: apps/devtool/dist or packages/devtool/dist-client
  const monorepoFallbacks = [
    resolve(process.cwd(), "apps/devtool/dist"),
    resolve(process.cwd(), "packages/devtool/dist-client"),
  ];

  for (const candidate of monorepoFallbacks) {
    if (existsSync(resolve(candidate, "index.html"))) {
      return candidate;
    }
  }

  throw new CliError(
    "DevTool assets not found. Install @flow-state-dev/devtool or build the devtool app:\n" +
    "  pnpm add @flow-state-dev/devtool\n" +
    "  # or in the monorepo: cd apps/devtool && pnpm build",
    EXIT_CONFIG_ERROR,
  );
}
