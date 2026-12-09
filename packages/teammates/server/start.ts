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
import { resolveSettings } from "./settings.ts";

/** `.ts` in a checkout, `.js` in an install. */
const EXT = extname(fileURLToPath(import.meta.url));
/** The server's one wiring: `fsdev.config.mts` in a checkout, its build `fsdev.config.mjs` in an install. */
const CONFIG = fileURLToPath(new URL(`../fsdev.config${EXT === ".ts" ? ".mts" : ".mjs"}`, import.meta.url));
/** The package's app module, whose `getAssetPath()` names the built pages. */
const APP = fileURLToPath(new URL(`../cli/index${EXT}`, import.meta.url));

/** Where to listen, and what to serve. */
export interface StartOptions {
  /** The host to bind. Default `127.0.0.1`; fsdev refuses a network host without authentication. */
  readonly host?: string;
  /** The port; `0` takes a free one. Default: the app's `port` setting. */
  readonly port?: number;
  /** Open the page in a browser once it listens. */
  readonly open?: boolean;
  /** Serve pages from this folder in place of the package's own build. */
  readonly pages?: string;
}

/**
 * Serve the app folder at `appDir`. Sets `TEAMMATES_APP` for the config to read.
 *
 * @throws What opening the folder throws, or a bind failure naming the port.
 */
export async function startServer(appDir: string, options: StartOptions = {}): Promise<DevServer> {
  // `teammates start` forks this process without `.env.local` in its environment; read it for the settings.
  const env = { ...process.env };
  loadEnvFile(appDir, env);
  const settings = resolveSettings(appDir, env);
  const port = options.port ?? settings.port;
  process.env.TEAMMATES_APP = settings.appDir;
  try {
    return await executeDevCommand({
      cwd: settings.appDir,
      config: CONFIG,
      app: options.pages ?? APP,
      host: options.host,
      port: String(port),
      open: options.open === true,
      devtool: false,
      pageMeta: { "teammates-name": settings.name },
    });
  } catch (error) {
    if (errorText(error).includes("EADDRINUSE")) {
      throw new Error(`Port ${port} is in use. Is Teammates already running? Open http://localhost:${port}, or start with --port ${port + 1}.`);
    }
    throw error;
  }
}
