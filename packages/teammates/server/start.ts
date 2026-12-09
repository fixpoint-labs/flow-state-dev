/**
 * The Teammates server for an app folder, listening: `fsdev dev`'s app hook (`executeDevCommand`)
 * over the package's `fsdev.config`, which opens the folder `TEAMMATES_APP` names, with the package's
 * pages at the root, the flow API under `/api/flows`, and no DevTool. `teammates start` runs it in a
 * child process (`main.ts`).
 */
import { extname } from "node:path";
import { fileURLToPath } from "node:url";
import { errorText } from "@flow-state-dev/core/helpers";
import { executeDevCommand, type DevServer } from "@flow-state-dev/fsdev";
import { loadEnvFile } from "./env-file.ts";
import { setStartExchange, type OpenAppOverrides, type OpenedApp, type StartExchange } from "./open.ts";
import { SIGN_IN_META } from "./admin-ref.ts";
import { resolveSettings } from "./settings.ts";

/** `.ts` in a checkout, `.js` in an install. */
const EXT = extname(fileURLToPath(import.meta.url));
/** The server's one wiring: `fsdev.config.mts` in a checkout, its build `fsdev.config.mjs` in an install. */
const CONFIG = fileURLToPath(new URL(`../fsdev.config${EXT === ".ts" ? ".mts" : ".mjs"}`, import.meta.url));
/** The package's app module, whose `getAssetPath()` names the built pages. */
const APP = fileURLToPath(new URL(`../cli/index${EXT}`, import.meta.url));

/** Where to listen, what to serve, and what the config's open takes from the command. */
export interface StartOptions extends Omit<OpenAppOverrides, "port"> {
  /** The host to bind. Default `127.0.0.1`; fsdev refuses a network host without authentication. */
  readonly host?: string;
  /** The port; `0` takes a free one. Default: the app's `port` setting. A restart keeps it. */
  readonly port?: number;
  /** Open the page in a browser once it listens. */
  readonly open?: boolean;
  /** Serve pages from this folder in place of the package's own build. */
  readonly pages?: string;
  /** The server sits behind `teammates serve`'s sign-in: the page says so, and offers Sign out. */
  readonly signIn?: boolean;
}

/** The listening server, and the app folder it opened. */
export interface StartedServer extends DevServer {
  readonly app: OpenedApp;
}

/**
 * Serve the app folder at `appDir`. Sets `TEAMMATES_APP` for the config to read, and hands it the
 * rest of `options` (`startExchange`).
 *
 * @throws What opening the folder throws, or a bind failure naming the port.
 */
export async function startServer(appDir: string, options: StartOptions = {}): Promise<StartedServer> {
  // `teammates start` forks this process without `.env.local` in its environment; read it for the settings.
  const env = { ...process.env };
  loadEnvFile(appDir, env);
  const settings = resolveSettings(appDir, env);
  const port = options.port ?? settings.port;
  process.env.TEAMMATES_APP = settings.appDir;
  const { host, open, pages, signIn, ...overrides } = options;
  // The environment as it is before fsdev reads `.env.local` into it: a key from the file stays the file's, which Settings can change.
  const exchange: StartExchange = { overrides: { ...overrides, env: overrides.env ?? { ...process.env } } };
  setStartExchange(exchange);
  let server: DevServer;
  try {
    server = await executeDevCommand({
      cwd: settings.appDir,
      config: CONFIG,
      app: pages ?? APP,
      host,
      port: String(port),
      open: open === true,
      devtool: false,
      pageMeta: { "teammates-name": settings.name, ...(signIn === true ? { [SIGN_IN_META]: "1" } : {}) },
    });
  } catch (error) {
    if (errorText(error).includes("EADDRINUSE")) {
      throw new Error(`Port ${port} is in use. Is Teammates already running? Open http://localhost:${port}, or start with --port ${port + 1}.`);
    }
    throw error;
  } finally {
    setStartExchange(undefined);
  }
  const app = exchange.opened;
  if (app === undefined) {
    await server.close();
    throw new Error(`${CONFIG} didn't open the app through startExchange().`);
  }
  return { url: server.url, devtoolUrl: server.devtoolUrl, close: () => server.close(), app };
}
