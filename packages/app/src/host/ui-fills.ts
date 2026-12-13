/**
 * The host's half of UI slots. {@link buildUiFills} runs when the host
 * starts: it merges every kit's slots as `createFlowState({ kits })` will,
 * and builds each fill of every slot declared `slot.keyed(uiSlotValue)` (or a
 * `uiSlotValueWith` value) with
 * `bundleEntry`. {@link serveUiFills} lists them through a view, one slot at
 * a time, and serves the built files, each address carrying its hash: a
 * fill's module, and the stylesheet it imports, which the page links with it. A
 * plugin added later draws after a restart, with no page build.
 *
 * A fill that doesn't build is listed with its error, which `UiSlot` draws in
 * its place: a fill is never why the host doesn't start.
 */
import { readFile, rm } from "node:fs/promises";
import { basename, isAbsolute, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { defineFlow, defineKit, defineView, handler, type KitInstance, type SlotDeclaration } from "@flow-state-dev/core";
import { errorText } from "@flow-state-dev/core/helpers";
import type { InboundTransportAdapter, InboundTransportHost } from "@flow-state-dev/engine/host";
import { planKits, resolveFlowCaller, rootPath } from "@flow-state-dev/engine/internal";
import { z } from "zod";
import { bundleEntry } from "../ui/bundle-entry";
import { listedUiFill, UI_FILLS_FLOW, UI_FILLS_PATH, UI_FILLS_VIEW, type ListedUiFill } from "../ui/contract";
import { isUiSlotValue, type UiSlotValue } from "../ui/slot-value";

/** Every UI slot's fills, built: what the view lists, and the files behind their addresses. */
export interface UiFills {
  /** Each fill, in install order within its slot. */
  readonly listed: readonly ListedUiFill[];
  /** The built file a `<UI_FILLS_PATH><n>/<file>` address names, or `undefined` for none. */
  file(path: string): string | undefined;
}

/** What {@link buildUiFills} reads besides the kits: what `createFlowState` is given. */
export interface BuildUiFillsOptions {
  /** The app's root, as `createFlowState({ root })` takes it: a relative `entry` reads against it. Default: the working directory. */
  readonly root?: string | URL;
  /** The app's own fills, as `createFlowState({ fill })` takes them. */
  readonly fill?: Readonly<Record<string, unknown>>;
}

/** A fill's entry as a path: absolute as given, a `file:` URL's path, or read against the app's root. */
function entryPath(entry: string, root: string): string {
  if (entry.startsWith("file:")) return fileURLToPath(entry);
  return isAbsolute(entry) ? entry : resolve(root, entry);
}

/**
 * Build every UI slot's fills of `kits` into `outDir`, which is emptied
 * first. Every fill builds at once. Throws `FlowStateConfigError` for what
 * the app itself would refuse at construction (two fills under one key,
 * naming both); never for a fill's own code.
 */
export async function buildUiFills(kits: readonly KitInstance[], outDir: string, options: BuildUiFillsOptions = {}): Promise<UiFills> {
  const plan = planKits(kits, options.fill, options.root);
  const root = rootPath(options.root);
  const fills: { slot: string; key: string; value: UiSlotValue }[] = [];
  for (const kit of plan.order) {
    for (const [name, declaration] of Object.entries((kit.definition.slots ?? {}) as Record<string, SlotDeclaration>)) {
      if (declaration.kind !== "keyed" || !isUiSlotValue(declaration.schema)) continue;
      const slot = `${kit.kitName}.${name}`;
      for (const [key, value] of Object.entries(plan.slots.get(slot) as Record<string, UiSlotValue>)) fills.push({ slot, key, value });
    }
  }

  await rm(outDir, { recursive: true, force: true });
  const files = new Map<string, string>();
  const listed = await Promise.all(
    fills.map(async ({ slot, key, value }, n): Promise<ListedUiFill> => {
      const { entry: _entry, title, ...rest } = value as UiSlotValue & Record<string, string | number | boolean | undefined>;
      const fields = Object.fromEntries(Object.entries(rest).filter(([, field]) => field !== undefined)) as Record<string, string | number | boolean>;
      const named = { slot, key, ...(title !== undefined ? { title } : {}), ...(Object.keys(fields).length > 0 ? { fields } : {}) };
      const built = await bundleEntry({ entry: entryPath(value.entry, root), platform: "browser", outDir: join(outDir, String(n)) });
      if (!built.ok) return { ...named, error: built.error };
      for (const file of built.files) files.set(`${n}/${basename(file)}`, file);
      const js = built.files.find((file) => file.endsWith(".js"));
      if (js === undefined) return { ...named, error: `${value.entry} built no module.` };
      const address = (file: string) => `${UI_FILLS_PATH}${n}/${basename(file)}?v=${built.hash}`;
      const css = built.files.find((file) => file.endsWith(".css"));
      return { ...named, url: address(js), ...(css !== undefined ? { css: address(css) } : {}) };
    }),
  );
  return { listed, file: (path) => files.get(path) };
}

const CONTENT_TYPES: Readonly<Record<string, string>> = { js: "text/javascript; charset=utf-8", css: "text/css; charset=utf-8" };

/**
 * Whether the caller of a fill's file is one the fills view admits: resolved
 * at `app-ui`'s address by the engine's `resolveFlowCaller`, the one door a
 * no-session route asks through, which picks that flow's resolver and applies
 * the instance's owner pin. A page's `import()` sends its cookies and no body,
 * so a resolver reads the request as it does on any GET. `?userId=` is the
 * address's stand-in for the body the view gets, and reaches only the
 * framework's development resolver; a configured one never sees it.
 *
 * Fails closed: a host that doesn't name its resolver, or a resolver that
 * throws, refuses the caller. A refusal it meant is quiet; anything else is a
 * fault in the resolver, reported on the host's error log.
 */
async function admitsCaller(host: InboundTransportHost, request: Request): Promise<boolean> {
  const flow = host.registry.get(UI_FILLS_FLOW);
  const hostResolver = host.resolvers?.principal;
  if (flow === undefined || hostResolver === undefined) return false;
  try {
    const caller = await resolveFlowCaller({
      host,
      registry: host.registry,
      hostResolver,
      request,
      flow,
      action: UI_FILLS_VIEW,
      claimedUserId: new URL(request.url).searchParams.get("userId") || undefined,
    });
    return !("refused" in caller);
  } catch (error) {
    const report = { flowKind: flow.id, error: errorText(error) };
    if (host.logger?.error !== undefined) host.logger.error("[flow-state] the resolver threw on a fill's request; the caller is refused", report);
    else console.error("[flow-state] the resolver threw on a fill's request; the caller is refused", report);
    return false;
  }
}

/**
 * What a host installs to serve `fills`: a kit whose flow lists one slot's
 * fills through a view (`app-ui`'s `fills`, input `{ slot }`), and an adapter
 * that answers each built file at its address to a caller that view admits.
 * The caller it doesn't admit gets what an unused address gets, so a name
 * can't be probed. The file is cached by the caller's browser alone, for good
 * since the address carries its hash.
 */
export function serveUiFills(fills: UiFills): { readonly kit: KitInstance; readonly adapter: InboundTransportAdapter } {
  const flow = defineFlow({
    kind: UI_FILLS_FLOW,
    actions: {},
    description: "Each UI slot's fills, built when the host started. Nobody talks to it.",
    views: {
      [UI_FILLS_VIEW]: defineView({
        scope: "user",
        description: "One UI slot's fills: each one's address, or why it didn't build. `slot` is `<kit>.<slot>`.",
        block: handler({
          name: "ui-fills",
          inputSchema: z.object({ slot: z.string() }),
          outputSchema: z.array(listedUiFill),
          execute: ({ slot }) => fills.listed.filter((fill) => fill.slot === slot),
        }),
      }),
    },
  } as Parameters<typeof defineFlow>[0])({ id: UI_FILLS_FLOW });
  const kit = defineKit({ name: UI_FILLS_FLOW, install: () => ({ flows: [flow] }) })();
  const adapter: InboundTransportAdapter = {
    source: "app-ui-fills",
    createBindings: (host) => ({
      routes: [
        {
          method: "GET",
          path: `${UI_FILLS_PATH}:fill/:file`,
          handler: async (request, { params }) => {
            const path = (await admitsCaller(host, request)) ? fills.file(`${params.fill}/${params.file}`) : undefined;
            if (path === undefined) return new Response("No such fill.", { status: 404, headers: { "content-type": "text/plain; charset=utf-8" } });
            return new Response(await readFile(path), {
              headers: {
                "content-type": CONTENT_TYPES[path.slice(path.lastIndexOf(".") + 1)] ?? "application/octet-stream",
                "cache-control": "private, max-age=31536000, immutable",
              },
            });
          },
        },
      ],
    }),
  };
  return { kit, adapter };
}
