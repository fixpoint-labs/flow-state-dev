/**
 * A temp home and working root per test: `HOME` points at the home, so the
 * user scope and `trust.json` are the test's own, never the machine's.
 */
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { create } from "tar";
import { afterEach, beforeEach, vi } from "vitest";

export interface Sandbox {
  /** The test's `$HOME`. */
  home: string;
  /** A working root under it, `<home>/repo`. */
  root: string;
  /** Write files under `base`, making their folders. */
  plant(base: string, files: Record<string, string>): void;
}

export function useSandbox(): Sandbox {
  const box = {} as Sandbox;
  let top = "";
  beforeEach(() => {
    top = realpathSync(mkdtempSync(join(tmpdir(), "fsd-app-")));
    box.home = join(top, "home");
    box.root = join(top, "work", "repo");
    mkdirSync(box.home, { recursive: true });
    mkdirSync(box.root, { recursive: true });
    vi.stubEnv("HOME", box.home);
    box.plant = (base, files) => {
      for (const [path, body] of Object.entries(files)) {
        const full = join(base, path);
        mkdirSync(dirname(full), { recursive: true });
        writeFileSync(full, body);
      }
    };
  });
  afterEach(() => {
    vi.unstubAllEnvs();
    rmSync(top, { recursive: true, force: true });
  });
  return box;
}

/**
 * Build a gzipped archive of `entries` (paths under `cwd`) with the `tar` library the host reads them with,
 * never the machine's own `tar`: BSD tar on macOS has no `--transform` and writes `._*` files into the archive.
 * `rename` rewrites an entry's stored path (keeping `..`), to make the archive a hostile one.
 */
export async function makeArchive(file: string, cwd: string, entries: readonly string[], rename?: Record<string, string>): Promise<void> {
  await create(
    {
      gzip: true,
      file,
      cwd,
      portable: true,
      ...(rename && {
        preservePaths: true,
        onWriteEntry: (entry) => {
          const to = rename[entry.path];
          if (to !== undefined) entry.path = to;
        },
      }),
    },
    [...entries],
  );
}
