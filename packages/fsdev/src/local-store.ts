// FIX-2063 D1.
/**
 * The local store a no-config `fsdev run` and `fsdev dev` share.
 *
 * By default both open `fsdev.db` (SQLite) in fsdev's data folder,
 * `.flow-state/data/fsdev/` in the working directory, so a stop a terminal run
 * makes is listed and answered by the `fsdev dev` that reads the same file.
 * Each process has its own in-memory change bus, so what a run writes doesn't
 * push to the server's open pages: they show it on their next read.
 * SQLite's WAL mode and busy timeout let a run write beside a running server.
 * `--store filesystem` keeps a run's state as JSON files in that folder
 * instead: single-process, so `fsdev run` and `fsdev dev` can't share it at the
 * same time. A command with an app config uses the app's stores and refuses
 * the flag. `fsdev dev --app` names the folder for the app it serves.
 */
import { join, relative } from "node:path";
import { dataDir } from "@flow-state-dev/app/host";
import { DATA_DIR, FLOW_STATE_DIR } from "@flow-state-dev/core/flow-state-dir";
import { segmentNameProblem } from "@flow-state-dev/core/helpers";
import { type StoreRegistry } from "@flow-state-dev/engine";
import { createFilesystemStores } from "@flow-state-dev/engine/host";
import { createSQLiteStores } from "@flow-state-dev/store-sqlite/host";
import { CliError } from "./resolve-block";
import { EXIT_INVALID_ARGS } from "./exit-codes";

/** The app fsdev's own commands keep their data for: `fsdev run`, `fsdev chat` and a plain `fsdev dev`. */
export const FSDEV_DATA_APP = "fsdev";
/** The SQLite file `fsdev dev`, `fsdev run` and `fsdev chat` share, in the data folder. */
const LOCAL_DB_FILE = "fsdev.db";
/** fsdev's data folder, relative to the working directory, as help text names it. */
const FSDEV_DATA_DIR = join(FLOW_STATE_DIR, DATA_DIR, FSDEV_DATA_APP);

/**
 * The data folder's app name for `fsdev dev --app <package|dir>`: the
 * package's name without its scope, or the folder's name. One that can't name
 * a data folder (`flowStateDataPath`'s segment rule) keeps fsdev's own.
 */
export function appDataName(app: string | undefined): string {
  if (app === undefined) return FSDEV_DATA_APP;
  const name = app.replace(/[\\/]+$/, "").split(/[\\/]/).pop() ?? "";
  return segmentNameProblem(name) === undefined ? name : FSDEV_DATA_APP;
}

/** Help text for the `--store` flag, the same on every command that takes it. */
export const STORE_FLAG_HELP =
  `Local store without an app config: sqlite (default, ${join(FSDEV_DATA_DIR, LOCAL_DB_FILE)}, shared by fsdev run and fsdev dev; ` +
  "a run's writes don't push to a running fsdev dev's open pages) " +
  `or filesystem (JSON files under ${FSDEV_DATA_DIR}; single-process, so run and dev can't use it at the same time)`;

/** The local stores a no-config command can open. */
export type LocalStoreKind = "sqlite" | "filesystem";

/** One opened local store, with the line a command prints for it and how to close it. */
export interface LocalStores {
  stores: StoreRegistry;
  kind: LocalStoreKind;
  /** Where the data is, as a person reads it. */
  dataLine: string;
  /** The app's data root the store sits in: what a no-config runtime hands its blocks as `ctx.dataRoot`. */
  dataRoot: string;
  close(): void;
}

/**
 * Check a `--store` value. `undefined` stays `undefined`, so a command can tell
 * "not given" from the default. Refused beside an app config, whose stores are
 * the app's own.
 */
export function parseStoreFlag(value: string | undefined, hasConfig: boolean): LocalStoreKind | undefined {
  if (value === undefined) return undefined;
  if (hasConfig) {
    throw new CliError(
      `--store chooses the local store when there is no app config; this command loaded one, and its stores ` +
        `are the app's. Drop --store, or pass --no-config.`,
      EXIT_INVALID_ARGS,
    );
  }
  if (value !== "sqlite" && value !== "filesystem") {
    throw new CliError(`--store must be sqlite or filesystem, not "${value}".`, EXIT_INVALID_ARGS);
  }
  return value;
}

/**
 * Open the local store of `kind` (default SQLite) in `app`'s data folder under
 * the working directory: `dataDir(process.cwd(), app)`, created with its `.gitignore`.
 */
export async function openLocalStores(kind: LocalStoreKind = "sqlite", app: string = FSDEV_DATA_APP): Promise<LocalStores> {
  const cwd = process.cwd();
  const dir = dataDir(cwd, app);
  const shown = relative(cwd, dir) || dir;
  if (kind === "filesystem") {
    return {
      stores: createFilesystemStores({ rootDir: dir, developmentOnly: true }),
      kind,
      dataLine: `${shown} (filesystem, single-process)`,
      dataRoot: dir,
      close: () => {},
    };
  }
  const stores = createSQLiteStores({ filename: join(dir, LOCAL_DB_FILE) });
  return { stores, kind, dataLine: `${join(shown, LOCAL_DB_FILE)} (SQLite)`, dataRoot: dir, close: () => stores.close() };
}
