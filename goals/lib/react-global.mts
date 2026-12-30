/**
 * Puts React on the global scope. Import it first in a runner that loads an
 * app's `.tsx`: tsx compiles files outside this package's tsconfig to
 * `React.createElement`, and some of them draw as they load.
 */
import * as React from "react";

Object.assign(globalThis, { React });
