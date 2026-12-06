/**
 * Vercel deployment adapter for flow-state-dev.
 *
 * Wraps a `FlowApiRouter` (from `createFlowApiRouter`) into Next.js App Router
 * handlers with Vercel-specific runtime configuration.
 *
 * `@flow-state-dev/engine` shapes every SSE response itself: heartbeats on
 * every live and GET-attach stream, and the headers that stop Vercel's proxy
 * from buffering it.
 */
import { createNetworkAuthGuard, declareEphemeralDisk, type FlowApiRouter } from "@flow-state-dev/engine/host";
import type { VercelHandlerInput, VercelHandlerOptions } from "./types";

/**
 * This host's runtime: on Vercel (`VERCEL` set, as the platform sets it), a
 * function's disk does not last between requests, so the router is told
 * before it serves one. It then refuses attachment uploads to a blob store
 * that keeps bytes on this host, by name, rather than storing files the next
 * request can't read; a hosted blob store is unaffected. Served anywhere else,
 * such as `next dev` or `next start` on a machine, the disk lasts and a local
 * blob store takes uploads.
 */
function onThisHost(router: FlowApiRouter): FlowApiRouter {
  if (process.env.VERCEL) declareEphemeralDisk(router);
  return router;
}

function resolveRouter(input: VercelHandlerInput): FlowApiRouter | Promise<FlowApiRouter> {
  const router = typeof input === "function" ? input() : input;
  return router instanceof Promise ? router.then(onThisHost) : onThisHost(router);
}

type CatchAllHandler = (
  req: Request,
  ctx: { params: Promise<{ path?: string[] }> }
) => Promise<Response>;

type BareHandler = (req: Request) => Promise<Response>;

/**
 * Shared handler factory used by both createVercelHandler and createVercelBareHandler.
 */
function createHandlerCore(
  app: VercelHandlerInput,
  options?: VercelHandlerOptions
) {
  const guard = createNetworkAuthGuard(options?.allowUnauthenticated);

  let cachedRouter: FlowApiRouter | Promise<FlowApiRouter> | undefined;

  function getRouter(): FlowApiRouter | Promise<FlowApiRouter> {
    if (cachedRouter === undefined) {
      cachedRouter = resolveRouter(app);
    }
    return cachedRouter;
  }

  return { getRouter, guard };
}

/**
 * Creates Next.js App Router handlers for deploying a flow-state-dev app to Vercel.
 *
 * Handles the Next.js 15 async params contract. The router's SSE responses
 * already carry the heartbeats and anti-buffering headers Vercel's proxy needs.
 *
 * ```ts
 * // app/api/fsd/[...path]/route.ts
 * import { createVercelHandler } from '@flow-state-dev/vercel';
 * import { getRouter } from '@/lib/server';
 *
 * export const { GET, POST, PATCH, DELETE } = createVercelHandler(getRouter);
 *
 * export const runtime = "nodejs";
 * export const maxDuration = 300;
 * export const dynamic = "force-dynamic";
 * ```
 */
export function createVercelHandler(
  app: VercelHandlerInput,
  options?: VercelHandlerOptions
): {
  GET: CatchAllHandler;
  POST: CatchAllHandler;
  PATCH: CatchAllHandler;
  DELETE: CatchAllHandler;
} {
  const { getRouter, guard } = createHandlerCore(app, options);

  function makeHandler(method: keyof FlowApiRouter): CatchAllHandler {
    return async (req, ctx) => {
      const [router, params] = await Promise.all([getRouter(), ctx.params]);
      const refused = await guard(router);
      if (refused !== undefined) return refused;
      return router[method](req, { params });
    };
  }

  return {
    GET: makeHandler("GET"),
    POST: makeHandler("POST"),
    PATCH: makeHandler("PATCH"),
    DELETE: makeHandler("DELETE")
  };
}

/**
 * Creates bare-path handlers for the `/api/flows` route (no path segments).
 *
 * Next.js `[...path]` catch-all requires at least one segment, so the bare
 * path needs a sibling `route.ts` that forwards to the router with an empty
 * path array.
 *
 * ```ts
 * // app/api/flows/route.ts
 * import { createVercelBareHandler } from '@flow-state-dev/vercel';
 * import { getRouter } from '@/lib/server';
 *
 * export const { GET, POST } = createVercelBareHandler(getRouter);
 * ```
 */
export function createVercelBareHandler(
  app: VercelHandlerInput,
  options?: VercelHandlerOptions
): {
  GET: BareHandler;
  POST: BareHandler;
} {
  const { getRouter, guard } = createHandlerCore(app, options);

  function makeBareHandler(method: keyof FlowApiRouter): BareHandler {
    return async (req) => {
      const router = await getRouter();
      const refused = await guard(router);
      if (refused !== undefined) return refused;
      return router[method](req, { params: { path: [] } });
    };
  }

  return {
    GET: makeBareHandler("GET"),
    POST: makeBareHandler("POST")
  };
}
