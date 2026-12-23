/**
 * Every test's page imports a UI slot's fill as `ui-fills.ts` stands it in, and starts on the
 * built-in tabs alone. A `findBy…` or `waitFor` waits five seconds, not the library's one: the tests
 * draw the whole app, and a busy machine takes more than a second to.
 */
import { afterEach, vi } from "vitest";
import { importTestFill, setUiFills } from "./ui-fills";

// A file that makes its own DOM (`example-plugin-dom.ts`) loads the library after it: loaded here first, React would find no DOM.
if (typeof document !== "undefined") (await import("@testing-library/react")).configure({ asyncUtilTimeout: 5_000 });

vi.mock("../../app/src/react/load-fill.ts", () => ({ importFill: importTestFill, fillHref: (url: string) => url }));

afterEach(() => setUiFills());
