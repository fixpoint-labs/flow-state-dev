/**
 * Provider/gateway package-loading behavior of createModelResolver.
 *
 * The loader migrated from synchronous `createRequire` execution to
 * sync availability checks (module resolution) + lazy dynamic `import()`
 * inside the resolved GeneratorModel (AI SDK 7 is ESM-only). These tests pin
 * the externally observable contract across that split:
 *
 * - missing provider package + no gateway → actionable install error
 * - missing provider package + configured gateway → gateway fall-through
 * - `resolveId` reports the candidate the executing path would use
 * - real provider packages load through the real loader (runtime smoke)
 * - `process.cwd()` resolution fallback for pnpm-strict app installs
 *
 * NOTE: these tests rely on `@ai-sdk/google` not being reachable from core, and on
 * `@ai-sdk/openai` being a core devDependency (installed for the runtime smoke). Other packages
 * here do install Google's, and pnpm's bin shims put every installed package on `NODE_PATH`, so
 * it is cleared for this file.
 */
import { Module } from "node:module";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { MockLanguageModelV3 } from "ai/test";
import { createModelResolver } from "../../src/models/createModelResolver";

/** Set `NODE_PATH` and have Node read it again: it is read once, at start. */
function setNodePath(value: string | undefined): void {
  if (value === undefined) delete process.env.NODE_PATH;
  else process.env.NODE_PATH = value;
  (Module as unknown as { _initPaths(): void })._initPaths();
}
const shimNodePath = process.env.NODE_PATH;
beforeAll(() => setNodePath(undefined));
afterAll(() => setNodePath(shimNodePath));

function mockGatewayInstance() {
  return {
    languageModel: (id: string) =>
      new MockLanguageModelV3({
        doGenerate: async () => ({
          content: [{ type: "text", text: `via-gateway:${id}` }],
          finishReason: { unified: "stop", raw: undefined },
          usage: {
            inputTokens: { total: 5, noCache: 5, cacheRead: undefined, cacheWrite: undefined },
            outputTokens: { total: 3, text: 3, reasoning: undefined },
          },
          warnings: [],
        }),
      }),
  };
}

describe("createModelResolver — provider package loading", () => {
  it("missing provider package with no gateway produces the actionable install error", () => {
    // `@ai-sdk/google` is not reachable from core. A key alone makes
    // the provider *detected* but not *loadable*; with no gateway configured
    // the resolver must surface the actionable enumeration, not an opaque
    // module-resolution error.
    const resolver = createModelResolver({ keys: { google: "test-key" } });
    expect(() => resolver("google/gemini-3")).toThrow(
      /No provider available for "google".*Install the provider package/s
    );
  });

  it("falls through to a configured gateway when the provider package is not installed (FIX-609)", async () => {
    // Key present (provider detected) but `@ai-sdk/google` is not
    // installed → the direct path is unavailable at resolution and the
    // configured gateway instance must serve the bare provider/model string.
    const resolver = createModelResolver({
      keys: { google: "test-key" },
      gateways: { vercel: mockGatewayInstance() },
    });
    const model = resolver("google/gemini-3");
    const result = await model.generate({ messages: [{ role: "user", content: "hi" }] });
    expect(result.text).toBe("via-gateway:google/gemini-3");
  });

  it("resolveId('intent/…') skips an unavailable first candidate and returns the one the executing path would use", () => {
    // google has a key but its package is not installed and no gateway is
    // configured → unavailable. openai has a key AND an installed package
    // (core devDependency) → available. Both the executing path and
    // `resolveId` must land on the same (second) candidate — availability is
    // decided synchronously via module resolution, not deferred to the lazy
    // package import.
    const resolver = createModelResolver({
      intents: { chat: ["google/gemini-3", "openai/gpt-5.4-mini"] },
      defaultModel: "openai/gpt-5.4-mini",
      keys: { google: "test-key", openai: "test-key" },
    });
    expect(resolver.resolveId("intent/chat")).toBe("openai/gpt-5.4-mini");
    // The executing path resolves without throwing (same winning candidate).
    expect(() => resolver("intent/chat")).not.toThrow();
  });

  it("runtime smoke: resolves a real direct provider id through the real dynamic-import loader", async () => {
    // Typecheck and the mocked suites never execute the loader; this test
    // imports the real `@ai-sdk/openai` package (core devDependency), runs
    // its factory, and constructs a language model. The pre-aborted signal
    // stops the call before any network I/O — an abort-shaped rejection
    // proves the whole load path executed; a "not installed"/"failed to
    // load" rejection would mean the loader broke.
    const resolver = createModelResolver({ keys: { openai: "sk-test-not-real" } });
    const model = resolver("openai/gpt-5.4-mini");

    const controller = new AbortController();
    controller.abort();

    let caught: unknown;
    try {
      await model.generate({
        messages: [{ role: "user", content: "hi" }],
        signal: controller.signal,
      });
    } catch (err) {
      caught = err;
    }
    expect(caught).toBeDefined();
    const text = `${(caught as Error)?.name}: ${(caught as Error)?.message}`;
    expect(text).not.toMatch(/not installed|failed to load/i);
    expect(text).toMatch(/abort/i);
  });

  // An app turns a gateway on with its key alone, so the gateway's package
  // must load from wherever core is installed: core depends on both, and an
  // app that never installs them still gets working replies.
  for (const [envVar, gateway] of [
    ["AI_GATEWAY_API_KEY", "vercel"],
    ["OPENROUTER_API_KEY", "openrouter"],
  ] as const) {
    it(`a key alone turns on the ${gateway} gateway: its package loads with core`, async () => {
      vi.stubEnv(envVar, "test-key-not-real");
      try {
        // No provider key: `openai/...` can only be served by the gateway.
        const resolver = createModelResolver();
        const model = resolver("openai/gpt-5.4-mini");

        // Pre-aborted: the package loads and builds its model, then the call
        // stops before any network I/O.
        const controller = new AbortController();
        controller.abort();
        const caught = await model
          .generate({ messages: [{ role: "user", content: "hi" }], signal: controller.signal })
          .then(() => undefined, (err: unknown) => err as Error);
        const text = `${caught?.name}: ${caught?.message}`;
        expect(text).not.toMatch(/not installed|failed to load/i);
        expect(text).toMatch(/abort/i);
      } finally {
        vi.unstubAllEnvs();
      }
    });
  }

  it("a package-loaded model offers the single-step methods, so a generator owns its tool loop", async () => {
    // Without `generateStep`/`streamStep` a generator hands the tool loop to
    // the SDK, where a tool's `ctx.suspend()` comes back to the model as a
    // failed tool call instead of pausing the run for a person's answer.
    const resolver = createModelResolver({ keys: { openai: "sk-test-not-real" } });
    const model = resolver("openai/gpt-5.4-mini");
    expect(typeof model.generateStep).toBe("function");
    expect(typeof model.streamStep).toBe("function");

    // Delegates through the real loader: an abort, not a load failure.
    const controller = new AbortController();
    controller.abort();
    const caught = await model
      .generateStep!({ messages: [{ role: "user", content: "hi" }], signal: controller.signal })
      .then(() => undefined, (err: unknown) => err as Error);
    expect(`${caught?.name}: ${caught?.message}`).toMatch(/abort/i);
  });

  it("falls back to process.cwd() resolution for pnpm-strict app installs", async () => {
    // Build a fake app root whose node_modules contains `@ai-sdk/google`
    // (which core can't reach on its own), exporting the v7 factory name.
    // The loader's own-location resolution fails; the cwd fallback must find
    // and execute the app-installed package.
    const appRoot = mkdtempSync(join(tmpdir(), "fsdev-cwd-fallback-"));
    const pkgDir = join(appRoot, "node_modules", "@ai-sdk", "google");
    mkdirSync(pkgDir, { recursive: true });
    writeFileSync(
      join(pkgDir, "package.json"),
      JSON.stringify({
        name: "@ai-sdk/google",
        version: "0.0.0-test",
        type: "module",
        main: "./index.js",
        exports: { ".": "./index.js" },
      })
    );
    writeFileSync(
      join(pkgDir, "index.js"),
      `export function createGoogle({ apiKey }) {
  return (modelId) => ({
    specificationVersion: "v3",
    provider: "google.generative-ai",
    modelId,
    supportedUrls: {},
    async doGenerate() {
      return {
        content: [{ type: "text", text: "from-cwd-fallback:" + modelId }],
        finishReason: { unified: "stop", raw: undefined },
        usage: {
          inputTokens: { total: 1, noCache: 1, cacheRead: undefined, cacheWrite: undefined },
          outputTokens: { total: 1, text: 1, reasoning: undefined },
        },
        warnings: [],
      };
    },
  });
}
`
    );

    const originalCwd = process.cwd();
    process.chdir(appRoot);
    try {
      // Fresh module instance so the module-scope cwd-anchored resolver picks
      // up the new working directory.
      vi.resetModules();
      const { createModelResolver: createFromAppRoot } = await import(
        "../../src/models/createModelResolver"
      );
      const resolver = createFromAppRoot({ keys: { google: "test-key" } });
      const model = resolver("google/gemini-3");
      const result = await model.generate({ messages: [{ role: "user", content: "hi" }] });
      expect(result.text).toBe("from-cwd-fallback:gemini-3");
    } finally {
      process.chdir(originalCwd);
      vi.resetModules();
      rmSync(appRoot, { recursive: true, force: true });
    }
  });

  // -------------------------------------------------------------------------
  // Broken-install intent fallback (AI SDK 7 migration regression)
  //
  // v6 executed provider packages at resolve time, so a candidate whose
  // package resolved on disk but failed to execute was filtered before the
  // fallback model was built. The lazy loader defers execution to the first
  // generate/stream call, so the same broken install now surfaces there as a
  // ProviderLoadError — and the intent fallback loops must skip the candidate.
  // -------------------------------------------------------------------------

  /**
   * Build a fake app root whose node_modules contains a BROKEN
   * `@ai-sdk/google`: the package resolves on disk (passing the sync
   * availability filter) but its module body throws at import time. Runs
   * `fn` with a resolver created from a fresh module instance anchored to
   * that app root; the intent's second candidate is served by an explicit
   * mock provider.
   */
  async function withBrokenGoogleInstall(
    fn: (resolver: ReturnType<typeof createModelResolver>) => Promise<void>,
    // Default body throws at import time; callers can substitute a module
    // that loads fine but lacks the expected factory export (wrong major).
    indexJsBody = `throw new Error("broken install: module evaluation failed");\n`
  ): Promise<void> {
    const appRoot = mkdtempSync(join(tmpdir(), "fsdev-broken-install-"));
    const pkgDir = join(appRoot, "node_modules", "@ai-sdk", "google");
    mkdirSync(pkgDir, { recursive: true });
    writeFileSync(
      join(pkgDir, "package.json"),
      JSON.stringify({
        name: "@ai-sdk/google",
        version: "0.0.0-test",
        type: "module",
        main: "./index.js",
        exports: { ".": "./index.js" },
      })
    );
    writeFileSync(join(pkgDir, "index.js"), indexJsBody);

    const originalCwd = process.cwd();
    process.chdir(appRoot);
    try {
      vi.resetModules();
      const { createModelResolver: createFromAppRoot } = await import(
        "../../src/models/createModelResolver"
      );
      const resolver = createFromAppRoot({
        keys: { google: "test-key" },
        intents: { chat: ["google/gemini-3", "openai/gpt-5.4-mini"] },
        defaultModel: "openai/gpt-5.4-mini",
        providers: {
          openai: (modelId: string) =>
            new MockLanguageModelV3({
              doGenerate: async () => ({
                content: [{ type: "text", text: `via-fallback:${modelId}` }],
                finishReason: { unified: "stop", raw: undefined },
                usage: {
                  inputTokens: { total: 1, noCache: 1, cacheRead: undefined, cacheWrite: undefined },
                  outputTokens: { total: 1, text: 1, reasoning: undefined },
                },
                warnings: [],
              }),
              doStream: {
                stream: new ReadableStream({
                  start(controller) {
                    controller.enqueue({
                      type: "text-delta",
                      id: "t1",
                      delta: `via-fallback:${modelId}`,
                    } as any);
                    controller.enqueue({
                      type: "finish",
                      finishReason: { unified: "stop", raw: undefined },
                      usage: {
                        inputTokens: { total: 1, noCache: 1 },
                        outputTokens: { total: 1, text: 1 },
                      },
                    } as any);
                    controller.close();
                  },
                }),
              },
            }),
        },
      });
      await fn(resolver);
    } finally {
      process.chdir(originalCwd);
      vi.resetModules();
      rmSync(appRoot, { recursive: true, force: true });
    }
  }

  it("stream on an intent falls through a resolvable-but-broken provider install to the next candidate", async () => {
    await withBrokenGoogleInstall(async (resolver) => {
      const model = resolver("intent/chat");
      const chunks: Array<{ type: string; textDelta?: string }> = [];
      for await (const chunk of model.stream!({
        messages: [{ role: "user", content: "hi" }],
      })) {
        chunks.push(chunk as { type: string; textDelta?: string });
      }
      const text = chunks
        .filter((c) => c.type === "text_delta")
        .map((c) => c.textDelta)
        .join("");
      expect(text).toBe("via-fallback:gpt-5.4-mini");
    });
  });

  it("stream on an intent falls through a wrong-major install (module loads, factory export missing)", async () => {
    await withBrokenGoogleInstall(
      async (resolver) => {
        const model = resolver("intent/chat");
        const chunks: Array<{ type: string; textDelta?: string }> = [];
        for await (const chunk of model.stream!({
          messages: [{ role: "user", content: "hi" }],
        })) {
          chunks.push(chunk as { type: string; textDelta?: string });
        }
        const text = chunks
          .filter((c) => c.type === "text_delta")
          .map((c) => c.textDelta)
          .join("");
        expect(text).toBe("via-fallback:gpt-5.4-mini");
      },
      // Module evaluates cleanly but exports the wrong surface — an old
      // major without `createGoogle`. Must be skipped like an import failure.
      `export const createGoogleGenerativeAI = () => () => ({});\n`
    );
  });

  it("generate on an intent falls through the same broken install (mirror check)", async () => {
    await withBrokenGoogleInstall(async (resolver) => {
      const model = resolver("intent/chat");
      const result = await model.generate({
        messages: [{ role: "user", content: "hi" }],
      });
      expect(result.text).toBe("via-fallback:gpt-5.4-mini");
    });
  });
});
