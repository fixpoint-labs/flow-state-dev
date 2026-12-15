import { defineConfig } from "vitest/config";
import { resolve } from "node:path";

const root = resolve(import.meta.dirname, "../..");

export default defineConfig({
  test: {
    // Stubs DNS so the fetch/crawl network guard never hits a real resolver.
    setupFiles: [resolve(import.meta.dirname, "test/setup/dns.ts")],
  },
  resolve: {
    alias: {
      "@flow-state-dev/core/resource-template": resolve(root, "packages/core/src/resource-template/resource-template.ts"),
      "@flow-state-dev/core/prompt-file": resolve(root, "packages/core/src/prompt/prompt-file.ts"),
      "@flow-state-dev/core/types": resolve(root, "packages/core/src/types/index.ts"),
      "@flow-state-dev/core/harness": resolve(root, "packages/core/src/harness/index.ts"),
      "@flow-state-dev/core/internal": resolve(root, "packages/core/src/internal/index.ts"),
      "@flow-state-dev/core/items": resolve(root, "packages/core/src/items/index.ts"),
      "@flow-state-dev/core/attachments": resolve(root, "packages/core/src/attachments.ts"),
      "@flow-state-dev/core/graph": resolve(root, "packages/core/src/graph/index.ts"),
      "@flow-state-dev/core/helpers": resolve(root, "packages/core/src/helpers/index.ts"),
      "@flow-state-dev/core/models": resolve(root, "packages/core/src/models/index.ts"),
      "@flow-state-dev/core/capability": resolve(root, "packages/core/src/capability/index.ts"),
      "@flow-state-dev/core/flow-state-dir": resolve(root, "packages/core/src/flow-state-dir.ts"),
      "@flow-state-dev/core": resolve(root, "packages/core/src/index.ts"),
      "@flow-state-dev/testing": resolve(root, "packages/testing/src/index.ts"),
      "@flow-state-dev/engine/host": resolve(root, "packages/engine/src/host.ts"),
      "@flow-state-dev/engine/internal": resolve(root, "packages/engine/src/internal.ts"),
      "@flow-state-dev/engine": resolve(root, "packages/engine/src/index.ts"),
      "@flow-state-dev/tools": resolve(root, "packages/tools/src/index.ts"),
      "@flow-state-dev/tools/search": resolve(root, "packages/tools/src/search/index.ts"),
    },
  },
});
