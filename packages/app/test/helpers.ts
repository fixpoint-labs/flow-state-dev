/**
 * A temp home and working root per test: `HOME` points at the home, so the
 * user scope and `trust.json` are the test's own, never the machine's.
 */
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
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
