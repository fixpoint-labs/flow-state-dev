#!/usr/bin/env -S tsx
/**
 * `pnpm registry:refresh`: copy every registry component Testbed installs
 * from `packages/ui/registry/components` into `components/flow-state/`, with
 * the same options the drift test checks (`scripts/registry-copies.ts`).
 */
import { refreshRegistryCopies } from "../../../packages/ui/scripts/registry-drift";
import { TESTBED_REGISTRY_COPIES } from "./registry-copies";

const written = refreshRegistryCopies(TESTBED_REGISTRY_COPIES);
console.log(`refreshed ${written.length} registry copies in components/flow-state/`);
