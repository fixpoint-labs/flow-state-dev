/**
 * Every test's page imports a UI slot's fill as `ui-fills.ts` stands it in, and starts on the
 * built-in tabs alone.
 */
import { afterEach, vi } from "vitest";
import { importTestFill, setUiFills } from "./ui-fills";

vi.mock("../../app/src/react/load-fill.ts", () => ({ importFill: importTestFill, fillHref: (url: string) => url }));

afterEach(() => setUiFills());
