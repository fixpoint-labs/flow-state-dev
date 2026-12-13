/**
 * `fsdev serve` command — starts a production HTTP server for the flow API and
 * MCP endpoints, with no DevTool UI.
 *
 * The production counterpart to `fsdev dev`, through the same host: it loads
 * the app's committed `fsdev.config.*` (never directory discovery) and hands
 * its `FlowState` to the app kit's `runAppHost` with no app and no DevTool, no
 * restart parent and no sign-in, binding PaaS-friendly defaults
 * (`$HOST ?? 0.0.0.0`, `$PORT ?? 3000`) — the inverse of `dev`'s localhost +
 * fixed port. Before binding a network host the host runs the shared
 * loopback-bind guard, which refuses to expose a flow that would run on the
 * framework's default (unauthenticated) principal resolver.
 */
import type { Command } from "commander";
import { runAppHost } from "@flow-state-dev/app/host";
import { resolveRuntimeSource } from "../resolve-runtime";
import { CliError } from "../resolve-block";
import { cliAction, collectValues } from "../cli-options";
import { EXIT_CONFIG_ERROR } from "../exit-codes";
import { errorText } from "@flow-state-dev/core/helpers";

/** The port when neither `--port` nor `$PORT` names one. */
const DEFAULT_PORT = 3000;

interface ServeCommandOptions {
  /** `-p, --port` — omit to let `$PORT ?? 3000` apply. */
  port?: string;
  /** `--host` — omit to let `$HOST ?? 0.0.0.0` apply. */
  host?: string;
  /** Explicit `--config <path>`. No `--no-config`: serve always requires a committed config. */
  config?: string;
  /** Explicit `--dotenv <path>` entries to load before the cwd `.env.local` walk-up. */
  dotenv?: string[];
  /** Bind a network host even if a flow has no authentication configured. */
  allowUnauthenticated?: boolean;
  /** Override the working directory (defaults to process.cwd()). For tests. */
  cwd?: string;
}

/** Registers the `serve` subcommand on the given commander program. */
export function registerServeCommand(program: Command): void {
  program
    .command("serve")
    .description("Start a production server for the flow API and MCP endpoints (no DevTool UI)")
    .option("-p, --port <port>", "Port to listen on (default: $PORT, then 3000)")
    .option("--host <host>", "Host to bind (default: $HOST, then 0.0.0.0)")
    .option("--config <path>", "Path to an fsdev config file (default: fsdev.config.{ts,mts,js,mjs} in cwd)")
    .option("--dotenv <path>", "Load a specific .env file (repeatable, resolved from cwd)", collectValues, undefined)
    .option("--allow-unauthenticated", "Bind a network host even if a flow has no authentication configured")
    .action(cliAction(async (options: ServeCommandOptions) => {
      await executeServeCommand(options);
    }));
}

/** Core execution logic for `fsdev serve`, separated for testability. */
export async function executeServeCommand(options: ServeCommandOptions): Promise<void> {
  // `--port` wins, else `$PORT`, else 3000. A shell `$PORT` is checked here,
  // before any config loads; one only an env file sets is read once the files
  // load, below.
  let port = parsePort(options.port ?? nonEmpty(process.env.PORT));

  // Load .env and the committed config. requireConfig throws before directory
  // discovery runs, so a repo with conventional flow modules doesn't import them
  // on the way to the "requires committed config" error. A successful return is
  // always source: "config".
  const resolved = await resolveRuntimeSource({
    cwd: options.cwd,
    config: options.config ?? true,
    dotenv: options.dotenv,
    requireConfig: true,
  });
  if (resolved.source !== "config") {
    // Unreachable: requireConfig makes a non-config resolution throw. Narrows the
    // union for TypeScript and fails loudly if that invariant ever changes.
    throw new CliError("fsdev serve requires a committed fsdev config.", EXIT_CONFIG_ERROR);
  }

  try {
    port ??= parsePort(nonEmpty(process.env.PORT));
  } catch (err) {
    await resolved.flowState.dispose().catch(() => {});
    throw err;
  }

  // $HOST fallback mirrors $PORT's (an empty env value counts as unset) and
  // preserves the documented `HOST=127.0.0.1` local-only recipe for apps
  // migrating off a hand-written entrypoint.
  const envHost = process.env.HOST;
  const host =
    options.host ?? (envHost !== undefined && envHost.length > 0 ? envHost : undefined) ?? "0.0.0.0";

  // No app and no DevTool, so the host mounts no pages; the config's adapters
  // (e.g. MCP) mount as they do under `dev`. The host installs the
  // SIGINT/SIGTERM path that drains and disposes the FlowState, and releases
  // it when the guard or the listen fails.
  const flowState = resolved.flowState;
  const server = await runAppHost({
    host,
    port: port ?? DEFAULT_PORT,
    cwd: options.cwd ?? process.cwd(),
    open: false,
    allowUnauthenticated: options.allowUnauthenticated,
    runtime: async () => ({
      serveApp: flowState,
      // The config's flow keys: listing the flow kinds would initialize the stores before the bind.
      flowNames: flowState.meta.flowKeys,
      dataLine: `config: ${resolved.configPath}`,
      releaseRuntime: () => flowState.dispose(),
    }),
  }).catch((err: unknown) => {
    // A guard or listen failure: an operational misconfiguration a deployment
    // script can act on (exit 3), not an internal bug.
    throw new CliError(`Failed to start server on ${host}:${port ?? DEFAULT_PORT}: ${errorText(err)}`, EXIT_CONFIG_ERROR);
  });

  // Router construction (store init + adapter route validation, e.g. duplicate
  // MCP bindings) runs async once the server binds and, on failure, surfaces
  // only as /healthz 500. Await it here so a post-bind init failure fails
  // `fsdev serve` with EXIT_CONFIG_ERROR (what the deployment docs and process
  // supervisors expect) instead of leaving a bound process that 500s every
  // request. ready() observes the same memoized init — no double initialization.
  try {
    await flowState.ready();
  } catch (err) {
    // close() drains the server and disposes the FlowState.
    await server.close().catch(() => {});
    throw new CliError(`Server failed to initialize: ${errorText(err)}`, EXIT_CONFIG_ERROR);
  }
}

/** An env value, with an empty one as unset. */
function nonEmpty(value: string | undefined): string | undefined {
  return value !== undefined && value.length > 0 ? value : undefined;
}

/**
 * A port from `--port` or `$PORT`: an all-digits string in range, else exit 3.
 * `parseInt` would silently truncate `3000abc` to 3000 or `1e3` to 1 and bind
 * the wrong port on a typo, and the docs classify an invalid port as exit 3.
 */
function parsePort(input: string | undefined): number | undefined {
  if (input === undefined) return undefined;
  const port = /^\d+$/.test(input) ? Number(input) : NaN;
  if (!Number.isInteger(port) || port < 0 || port > 65535) throw new CliError(`Invalid port: ${input}`, EXIT_CONFIG_ERROR);
  return port;
}
