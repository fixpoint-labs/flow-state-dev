/**
 * The Teammates server for an app folder, listening: the flow API under `/api/flows` and the pages at
 * the root, on one port, with no DevTool. `teammates start` runs it in a child process
 * (`main.ts`); a test can run it in its own.
 */
import { serve } from "@flow-state-dev/node";
import { getAssetPath } from "../cli/index.ts";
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
  const app = await openTeammatesApp(appDir, options);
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
      pageMeta: { "teammates-name": app.settings.name },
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
