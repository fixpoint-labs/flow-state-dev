// FIX-3156 D1; Windows and Linux installers are FIX-3228.
/**
 * Every per-OS decision the desktop app makes, in one table. Packaging for Windows fills in its
 * row and adds its installers' settings here; a macOS nicety that can't be a row here is
 * refused. What Electron and Node already resolve per OS (the app-data folder, how an opened file
 * arrives, `CmdOrCtrl` in a menu shortcut) stays with them and is not a row.
 */

/** One operating system's decisions. */
export interface PlatformDecisions {
  /**
   * Folders put on the server's `PATH` after the person's own, so the coding agents find tools a
   * launch from the OS (not a terminal) leaves off it: where that OS's package manager installs.
   */
  readonly toolPaths: readonly string[];
  /** Closing the last window leaves the app (and its server) running, as that OS's apps do. Quit always stops both. */
  readonly staysOpenWithNoWindow: boolean;
}

/** The table. */
export const PLATFORMS = {
  darwin: { toolPaths: ["/opt/homebrew/bin", "/usr/local/bin"], staysOpenWithNoWindow: true },
  linux: { toolPaths: [], staysOpenWithNoWindow: false },
  win32: { toolPaths: [], staysOpenWithNoWindow: false },
} as const satisfies Record<string, PlatformDecisions>;

/**
 * This OS's row.
 *
 * @throws Error for an OS the table has no row for: it is added here, never guessed.
 */
export function platformDecisions(platform: NodeJS.Platform = process.platform): PlatformDecisions {
  if (!Object.hasOwn(PLATFORMS, platform)) throw new Error(`Teammates' desktop app has no decisions for ${platform} yet.`);
  return PLATFORMS[platform as keyof typeof PLATFORMS];
}
