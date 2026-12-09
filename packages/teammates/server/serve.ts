/**
 * The Teammates server for an app folder, listening: the flow API under `/api/flows` and the pages at
 * the root, on one port, with no DevTool. Beside the pages it serves each kit's built screens
 * (`/kit-screens/<kit>.js` and `.css`) and each kit in `kits/` packed to download
 * (`/kits/<kit>.teammates-kit`), which the Kits screen's Export links to. `teammates start` runs it
 * in a child process (`main.ts`); a test can run it in its own.
 */
import { createReadStream, mkdtempSync, rmSync } from "node:fs";
import type { ServerResponse } from "node:http";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import { serve, type PageHandler } from "@flow-state-dev/node";
import { getAssetPath } from "../cli/index.ts";
import { KIT_EXTENSION, kitNameSchema } from "./kits/manifest.ts";
import { KIT_SCREENS_PATH } from "./kits/screens.ts";
import { SIGN_IN_META } from "./admin-ref.ts";
import { packKit } from "./kits/share.ts";
import { openTeammatesApp, type OpenAppOverrides, type OpenedApp } from "./open.ts";

/** Where to listen, and what to serve. */
export interface ServeAppOptions extends OpenAppOverrides {
  /** The host to bind. Default `127.0.0.1`. */
  readonly host?: string;
  /** The port; `0` takes a free one. Default: the app's `port` setting. */
  readonly port?: number;
  /** Serve pages from this folder in place of the package's own build. */
  readonly pages?: string;
  /** Bind a network host though the server takes every caller as the app's one user. */
  readonly allowUnauthenticated?: boolean;
  /** The server sits behind `teammates serve`'s sign-in: the page says so, and offers Sign out. */
  readonly signIn?: boolean;
  /** Whether the server closes itself on SIGINT and SIGTERM. Default `true`. */
  readonly handleSignals?: boolean;
}

/** A listening app: its address, and how to stop it. */
export interface ServedApp {
  readonly app: OpenedApp;
  readonly url: string;
  readonly port: number;
  close(): Promise<void>;
}

/** Open the app folder at `appDir` and serve it. @throws What opening throws, or a bind failure naming the port. */
export async function serveApp(appDir: string, options: ServeAppOptions = {}): Promise<ServedApp> {
  // The engine traces every action and block at info: a terminal running Teammates gets its warnings and errors.
  const app = await openTeammatesApp(appDir, { logger: TERMINAL_LOGGER, ...options });
  const host = options.host ?? "127.0.0.1";
  const port = options.port ?? app.settings.port;
  let handle;
  try {
    handle = await serve(app.state, {
      host,
      port,
      basePath: "/api/flows",
      staticDir: options.pages ?? getAssetPath(),
      ...(app.state.meta.devtool === undefined ? {} : { devtoolConfig: app.state.meta.devtool }),
      pageMeta: { "teammates-name": app.settings.name, ...(options.signIn === true ? { [SIGN_IN_META]: "1" } : {}) },
      pageHandler: kitFiles(app),
      handleSignals: options.handleSignals ?? true,
      ...(options.allowUnauthenticated === true ? { allowUnauthenticated: true } : {}),
    });
  } catch (error) {
    await app.state.dispose().catch(() => {});
    if ((error as NodeJS.ErrnoException).code === "EADDRINUSE") {
      throw new Error(`Port ${port} is in use. Is Teammates already running? Open http://localhost:${port}, or start with --port ${port + 1}.`);
    }
    throw error;
  }
  const shown = host === "0.0.0.0" || host === "::" ? "localhost" : host.includes(":") ? `[${host}]` : host;
  return { app, url: `http://${shown}:${handle.port}/`, port: handle.port, close: () => handle.close() };
}

/** What reaches the terminal of `teammates start`: the engine's warnings and errors, not its traces. */
const TERMINAL_LOGGER = {
  warn: (message: string, context: Record<string, unknown>) => console.warn(message, context),
  error: (message: string, context: Record<string, unknown>) => console.error(message, context),
};

const KIT_DOWNLOAD = new RegExp(`^/kits/([^/]+)${KIT_EXTENSION.replace(".", "\\.")}$`);

/** The kit files the server answers beside the pages: built screens, and kits packed to download. */
function kitFiles(app: OpenedApp): PageHandler {
  return (req, res, next) => {
    const path = new URL(req.url ?? "/", "http://localhost").pathname;
    if (path.startsWith(KIT_SCREENS_PATH)) {
      const file = app.screens.file(path.slice(KIT_SCREENS_PATH.length));
      if (file === undefined) return answer(res, 404, "No such kit screens.");
      res.writeHead(200, { "content-type": file.type, "cache-control": "public, max-age=31536000, immutable" });
      createReadStream(file.path).pipe(res);
      return;
    }
    const download = KIT_DOWNLOAD.exec(path);
    if (download === null) return next();
    void sendPacked(app, decodeURIComponent(download[1]!), res).catch(next);
  };
}

/** Pack kit `name` from the app folder and send it as a download. */
async function sendPacked(app: OpenedApp, name: string, res: ServerResponse): Promise<void> {
  if (!kitNameSchema.safeParse(name).success) return answer(res, 404, "No such kit.");
  const dir = mkdtempSync(join(tmpdir(), "teammates-export-"));
  try {
    const packed = await packKit(app.settings.appDir, name, dir).catch((error: Error) => error);
    if (packed instanceof Error) return answer(res, 422, packed.message);
    res.writeHead(200, { "content-type": "application/gzip", "content-disposition": `attachment; filename="${basename(packed.file)}"`, "cache-control": "no-store" });
    await new Promise<void>((done, fail) => createReadStream(packed.file).on("error", fail).on("end", done).pipe(res));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

function answer(res: ServerResponse, status: number, text: string): void {
  res.writeHead(status, { "content-type": "text/plain; charset=utf-8" });
  res.end(text);
}
