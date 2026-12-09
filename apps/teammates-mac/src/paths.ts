/**
 * Where the Mac app keeps and finds things. The app folder is `~/Library/Application Support/Teammates`
 * (D9), a plain Teammates app folder: the window's own data (Chromium's storage, the window's size,
 * the port it last used) lives beside it under the app's id, so `teammates init` finds the folder
 * empty and nothing of the window's ends up in a kit or a backup of the folder. The command it runs is
 * the Teammates bundled in the app on the Node bundled with it; from a checkout (`pnpm start` here)
 * it is the checkout's own `teammates`, on the Node that runs pnpm.
 */
import { join, resolve } from "node:path";

/** The app's id: the bundle identifier, and the name of the folder the window keeps its data in. */
const APP_ID = "com.fixpointlabs.teammates";

/** The variable that points the app at another app folder: for a second team, and for the self-check. */
export const APP_FOLDER_VARIABLE = "TEAMMATES_APP_FOLDER";

/** The paths the app runs with. */
export interface AppPaths {
  /** The Teammates app folder: settings, `.env.local`, kits and data. */
  readonly appDir: string;
  /** The window's own data: Chromium's storage and `window.json`. */
  readonly windowDataDir: string;
  /** The folder the server's log is written to. */
  readonly logsDir: string;
  /** The Node that runs `teammates`. */
  readonly node: string;
  /** The `teammates` command's entry, run on {@link node}. */
  readonly teammates: string;
  /** The folder holding {@link node}, put first on the server's PATH so a kit's `node` is that one. */
  readonly nodeBinDir: string | undefined;
}

/** What the paths are worked out from: Electron's own paths, and whether the app runs packaged. */
export interface PathInputs {
  readonly packaged: boolean;
  /** `process.resourcesPath`: the app bundle's `Contents/Resources`. */
  readonly resourcesPath: string;
  /** `app.getPath("appData")`: `~/Library/Application Support`. */
  readonly appData: string;
  /** `app.getPath("logs")`: `~/Library/Logs/Teammates`. */
  readonly logs: string;
  /** This app's folder in a checkout (`apps/teammates-mac`), for running unpackaged. */
  readonly appRoot: string;
  readonly env: NodeJS.ProcessEnv;
  /** The Node that runs the checkout's `teammates` when unpackaged: the one pnpm runs. */
  readonly devNode: string;
}

/** The paths for `inputs`. */
export function appPaths(inputs: PathInputs): AppPaths {
  const override = inputs.env[APP_FOLDER_VARIABLE];
  const appDir = override !== undefined && override.trim() !== "" ? resolve(override) : join(inputs.appData, "Teammates");
  const shared = { appDir, windowDataDir: join(inputs.appData, APP_ID), logsDir: inputs.logs };
  if (inputs.packaged) {
    const nodeBinDir = join(inputs.resourcesPath, "node", "bin");
    return {
      ...shared,
      node: join(nodeBinDir, "node"),
      teammates: join(inputs.resourcesPath, "teammates", "node_modules", "@flow-state-dev", "teammates", "bin", "teammates.mjs"),
      nodeBinDir,
    };
  }
  return { ...shared, node: inputs.devNode, teammates: resolve(inputs.appRoot, "..", "..", "packages", "teammates", "bin", "teammates.mjs"), nodeBinDir: undefined };
}
