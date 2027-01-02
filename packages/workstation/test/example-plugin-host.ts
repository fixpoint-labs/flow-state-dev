/**
 * What the tests of the example plugins share: a plugin folder packed, added and served by the real
 * Workstation host with a scripted model, and its screens built as the page builds them.
 */
import { execFileSync } from "node:child_process";
import { cpSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import type { ComponentType } from "react";
import { addPlugin, checkPlugin, grantTrust, packPlugin, pluginKits, readEnables } from "@flow-state-dev/app/host";
import { bundleEntry } from "@flow-state-dev/app/kit";
import { createClient, viewRef, type Client } from "@flow-state-dev/client";
import type { KitInstance } from "@flow-state-dev/core";
import type { GeneratorModel, GeneratorModelResult, ModelResolver } from "@flow-state-dev/core/types";
import { createInProcessFetch } from "@flow-state-dev/engine";
import type { FolderSources } from "@flow-state-dev/engine/folder";
import { openWorkstation } from "../host.mts";

const PLUGINS = resolve(import.meta.dirname, "../../../plugins");
const cleanups: Array<() => Promise<unknown> | void> = [];

/** Close what the test opened. Call it in `afterEach`. */
export async function closePlugins(): Promise<void> {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
}

function sandbox(slug: string) {
  const root = mkdtempSync(join(tmpdir(), `workstation-${slug}-`));
  const home = process.env.HOME;
  process.env.HOME = join(root, "home");
  cleanups.push(() => {
    process.env.HOME = home;
    rmSync(root, { recursive: true, force: true });
  });
  const repo = join(root, "repo");
  execFileSync("git", ["init", "-q", repo]);
  const copy = join(root, slug);
  cpSync(join(PLUGINS, slug), copy, { recursive: true, filter: (src) => !src.endsWith(".fsd-plugin") });
  return { root, repo, copy, folder: join(repo, ".flow-state") };
}

const manifest = (folder: string) => JSON.parse(readFileSync(join(folder, "package.json"), "utf8")) as unknown;
/** The built kit, without the comments that name each file by where it was built. */
const bundle = (folder: string) => readFileSync(join(folder, "kit/bundle.mjs"), "utf8").replace(/^\/\/ .*\.tsx?$/gm, "// a file");

/** Pack a copy of the plugin: the files in the archive, and the manifest and built kit as committed and as built now. */
export async function packExample(slug: string) {
  const box = sandbox(slug);
  const packed = await packPlugin(box.copy, join(box.root, "out"));
  const of = (folder: string) => ({ manifest: manifest(folder), bundle: bundle(folder) });
  return {
    files: execFileSync("tar", ["tzf", packed.file], { encoding: "utf8" }).trim().split("\n").sort(),
    committed: of(join(PLUGINS, slug)),
    built: of(box.copy),
  };
}

/** One step of a scripted reply that calls a tool. */
export const callTool = (toolName: string, args: Record<string, unknown>): GeneratorModelResult =>
  ({ finishReason: "tool-calls", toolCalls: [{ toolCallId: `call-${toolName}-${Math.random()}`, toolName, args }] }) as GeneratorModelResult;
/** One step of a scripted reply that says `text` and ends the turn. */
export const say = (text: string): GeneratorModelResult => ({ text, finishReason: "stop" }) as GeneratorModelResult;

export type ModelCall = { readonly tools: readonly string[]; readonly prompt: string };

/** A model that plays `steps` in order, and the calls it got. Memory's own calls carry no tools and get an empty answer. */
export function scriptedModel(steps: readonly GeneratorModelResult[]): { resolver: ModelResolver; calls: ModelCall[] } {
  const calls: ModelCall[] = [];
  const step: NonNullable<GeneratorModel["generateStep"]> = async (options) => {
    const tools = (options.tools ?? []).map((tool) => tool.name).sort();
    if (tools.length === 0) return say('{"items":[]}');
    calls.push({ tools, prompt: options.messages.map((m: { content?: unknown }) => (typeof m.content === "string" ? m.content : JSON.stringify(m.content))).join("\n") });
    return steps[calls.length - 1] ?? say("Done.");
  };
  const model: GeneratorModel = { modelId: "scripted/example-plugin", generate: step, generateStep: step };
  return { resolver: Object.assign(() => model, { resolveId: (id: string) => id }), calls };
}

export type ListedFill = { key: string; title?: string; fields?: Record<string, unknown>; url?: string; css?: string; error?: string };

export interface OpenedPlugin {
  /** The page's fetch, as Alice. */
  fetcher: typeof fetch;
  /** A client of its own for `userId`, Alice by default. */
  client: (userId?: string) => Client;
  /** What a Workstation slot holds, built-ins included. `slot` is the slot's own name, `sheets` say. */
  fills: (slot: string) => Promise<ListedFill[]>;
  /** The same plugin over the same data, in a new host, as after a restart. */
  restart: () => Promise<OpenedPlugin>;
}

/** Pack the plugin, add the packed file to a folder, and open Workstation over that folder. */
export async function openPlugin(slug: string, options: { config?: Record<string, unknown>; model?: ModelResolver; models?: readonly string[] } = {}): Promise<OpenedPlugin> {
  const box = sandbox(slug);
  await grantTrust(box.repo, []);
  const packed = await packPlugin(box.copy, join(box.root, "out"));
  const added = await addPlugin(packed.file, { workingRoot: box.repo, scope: "folder", principals: "single", allow: () => true });
  if (!added.added) throw new Error(`"${slug}" wasn't added: ${JSON.stringify(added)}`);
  const folders: FolderSources = {
    scopes: [{ path: box.folder, scope: "folder" }],
    trusted: (path) => path === box.folder,
    enables: readEnables,
    plugin: checkPlugin,
  };

  const open = async (): Promise<OpenedPlugin> => {
    const [loaded] = await pluginKits(folders);
    if (loaded === undefined) throw new Error(`"${slug}" was added but not loaded.`);
    const app = await openWorkstation({
      store: join(box.root, "workstation.sqlite"),
      model: "openai/gpt-6-luna",
      ...(options.models === undefined ? {} : { models: options.models }),
      userId: "alice",
      user: (context) => context.request?.headers.get("x-test-user") ?? "alice",
      workdir: box.repo,
      runsRoot: join(box.root, "runs"),
      scriptedHarnessStepMs: 50,
      modelResolver: options.model ?? scriptedModel([]).resolver,
      folders,
      kits: [loaded.kit(options.config ?? {}) as KitInstance],
    });
    let closed = false;
    const close = async () => {
      if (closed) return;
      closed = true;
      await (app as unknown as { dispose?: () => Promise<void> }).dispose?.();
    };
    cleanups.push(close);
    const fetcher = createInProcessFetch(app as never) as unknown as typeof fetch;
    const client = (userId = "alice") =>
      createClient({
        userId,
        baseUrl: "",
        fetcher: (input, init) => {
          const headers = new Headers(init?.headers);
          headers.set("x-test-user", userId);
          return fetcher(input, { ...init, headers });
        },
      });
    return {
      fetcher: (input, init) => fetcher(input, init),
      client,
      fills: async (slot) => (await client().view(viewRef("app-ui", "fills"), { slot: `workstation.${slot}` } as never)).value as ListedFill[],
      restart: async () => {
        await close();
        return open();
      },
    };
  };
  return open();
}

let evaluated = 0;
/**
 * One of the plugin's screens, built as the host builds it and run against the libraries the page
 * supplies plugins (`src/main.tsx`). Needs a DOM.
 */
export async function loadScreen<P extends object>(slug: string, file: string): Promise<ComponentType<P>> {
  return onPage(await loadFill<P>(slug, file));
}

/** {@link loadScreen} without the page around it, for a test that closes the screen while the page stays: put {@link onPage} round what does. */
export async function loadFill<P extends object>(slug: string, file: string): Promise<ComponentType<P>> {
  // Loaded here, not at the top: the host's own tests use this file with no DOM.
  const [{ provideHostLibraries }, pluginUi, workforce] = await Promise.all([import("@flow-state-dev/app/react"), import("../plugin-ui"), import("@flow-state-dev/workforce/browser")]);
  provideHostLibraries({ "@flow-state-dev/workstation/plugin-ui": pluginUi, "@flow-state-dev/workforce/browser": workforce });
  const outDir = mkdtempSync(join(tmpdir(), `workstation-${slug}-ui-`));
  cleanups.push(() => rmSync(outDir, { recursive: true, force: true }));
  const built = await bundleEntry({ entry: join(PLUGINS, slug, "ui", file), platform: "browser", outDir });
  if (!built.ok) throw new Error(`${file}: ${built.error}`);
  const source = readFileSync(built.files.find((name) => name.endsWith(".js"))!, "utf8");
  const module = (await import(/* @vite-ignore */ `data:text/javascript;base64,${Buffer.from(`${source}\n// ${(evaluated += 1)}`).toString("base64")}`)) as { default: ComponentType<P> };
  return module.default;
}

/** `Fill` with what Workstation's page has around every screen of a plugin: its client, its team and its chat. Reads through the `FlowProvider` the test draws it under. */
export async function onPage<P extends object>(Fill: ComponentType<P>): Promise<ComponentType<P>> {
  const [{ createElement, useMemo }, { useClient, useFlowContext }, { AppProvider }, { PluginCards }, { PluginChatProvider }, { useTeam }, { lookOf }] = await Promise.all([
    import("react"), import("@flow-state-dev/react"), import("../src/app"), import("../src/components/lines"), import("../src/components/PluginChat"), import("../plugin-ui"), import("../src/lib/looks"),
  ]);
  return function OnPage(props: P) {
    const { baseUrl, fetcher } = useFlowContext();
    const connection = useMemo(() => ({ basePath: baseUrl, fetcher }), [baseUrl, fetcher]);
    const workers = useTeam();
    const team = useMemo(() => {
      const nameOf = (id: string) => workers?.find((one) => one.id === id)?.name ?? id;
      return { workers: workers ?? [], nameOf, lookOf: (id: string) => lookOf({ id, name: nameOf(id) }), isCoding: () => false };
    }, [workers]);
    return createElement(AppProvider, { client: useClient(), connection }, createElement(PluginCards, null, createElement(PluginChatProvider, team, createElement(Fill, props))));
  };
}
