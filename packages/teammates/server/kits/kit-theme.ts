/**
 * The Tailwind theme a kit's screens compile against: the page's own colour names
 * (`bg-surface`, `text-muted-foreground`, …), read from the page's stylesheets. The page build
 * writes it to `dist-client/kit-theme.css` (`vite.config.ts`), so an install, which ships no page
 * source, has it; a checkout without a build reads the source.
 */
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { packageRoot } from "../package-root.ts";

/** The file the page build writes, in `dist-client/`. */
export const KIT_THEME_FILE = "kit-theme.css";

/** The stylesheets that name the page's colours, from the package root. */
const SOURCES = ["src/components/flow-state/tokens.css", "src/styles.css"];

/** The `@theme inline` blocks and custom variants of the page's stylesheets under `root`. */
export function kitThemeFrom(root: string): string {
  const parts = SOURCES.flatMap((file) => readFileSync(join(root, file), "utf8").match(/@theme inline \{[^}]*\}|@custom-variant [^;]*;/g) ?? []);
  return `/* The page's colour names, for kits' screens. Written by the page build. */\n${parts.join("\n\n")}\n`;
}

/** The kit theme of this copy of Teammates: the built one, else the source's, else none. */
export function kitTheme(root = packageRoot(import.meta.url)): string {
  const built = join(root, "dist-client", KIT_THEME_FILE);
  if (existsSync(built)) return readFileSync(built, "utf8");
  return existsSync(join(root, SOURCES[1]!)) ? kitThemeFrom(root) : "";
}
