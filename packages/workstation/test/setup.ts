/**
 * Every test's page imports a UI slot's fill as `ui-fills.ts` stands it in, and starts on the
 * built-in tabs alone. A `findBy…` or `waitFor` waits five seconds, not the library's one: the tests
 * draw the whole app, and a busy machine takes more than a second to.
 */
import { realpathSync } from "node:fs";
import { tmpdir } from "node:os";
import { afterEach, vi } from "vitest";
import { importTestFill, setUiFills } from "./ui-fills";

// On macOS `tmpdir()` is a link, and Vite and esbuild spell a path under it by where it points: a test's temp folder is made at the real path.
process.env.TMPDIR = realpathSync(tmpdir());

// Only with a DOM: loaded without one, React and this library never use one a test makes later (`example-plugin-dom.ts`).
if (typeof document !== "undefined") (await import("@testing-library/react")).configure({ asyncUtilTimeout: 5_000 });

vi.mock("../../app/src/react/load-fill.ts", () => ({ importFill: importTestFill, fillHref: (url: string) => url, loadFillStylesheet: async () => {} }));

afterEach(() => setUiFills());
