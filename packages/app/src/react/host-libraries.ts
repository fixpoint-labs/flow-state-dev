/**
 * The page's half of `HOST_LIBRARIES`: the page's own React, React DOM, JSX
 * runtime, zod and `@flow-state-dev/react` and `/client` (this module's
 * imports, so the page's bundler gives it the page's copies), put on
 * `HOST_LIBRARIES_GLOBAL` before any fill loads. A page that hands its fills
 * another `@flow-state-dev/*` package adds it with
 * {@link provideHostLibraries}.
 */
import * as React from "react";
import * as ReactDOM from "react-dom";
import * as jsxRuntime from "react/jsx-runtime";
import * as zod from "zod";
import * as flowStateReact from "@flow-state-dev/react";
import * as flowStateClient from "@flow-state-dev/client";
import { HOST_LIBRARIES_GLOBAL, isHostLibrary } from "../ui/contract";

type Table = Record<string, unknown>;

/** The page's table, made with this module's own libraries the first time. */
export function hostLibraryTable(): Table {
  const global = globalThis as Record<string, unknown>;
  let table = global[HOST_LIBRARIES_GLOBAL] as Table | undefined;
  if (table === undefined) {
    table = {
      react: React,
      "react/jsx-runtime": jsxRuntime,
      "react-dom": ReactDOM,
      zod,
      "@flow-state-dev/react": flowStateReact,
      "@flow-state-dev/client": flowStateClient,
    };
    global[HOST_LIBRARIES_GLOBAL] = table;
  }
  return table;
}

/**
 * Supply more host libraries to the page's fills, by module name, such as
 * `{ "@flow-state-dev/ui": ui }`. Call it before the page draws a `UiSlot`.
 *
 * @throws When a name isn't in `HOST_LIBRARIES`: a fill bundles that one itself.
 */
export function provideHostLibraries(modules: Readonly<Record<string, unknown>>): void {
  const outside = Object.keys(modules).filter((name) => !isHostLibrary(name));
  if (outside.length > 0) throw new Error(`provideHostLibraries: ${outside.join(", ")} isn't a host library; a fill bundles it itself.`);
  Object.assign(hostLibraryTable(), modules);
}
