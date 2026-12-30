/**
 * An app that serves many principals, for the closure's leg d, built on
 * `createAppCli({ principals: "multi" })` alone. Its resolver names each
 * caller from a fixture credential (the bearer token), never the request
 * body: a test-only stand-in, not a sign-in shape. The tenant rides the
 * framework's tenant header and is refused unless it is the credential's own.
 *
 * Per caller, `save` writes a user setting through the kit's settings and a
 * file in the caller's own folder under the app's data root, and `read`
 * answers both. `ask` runs a generator and `judge` an evaluator, each with a
 * string model resolved by the kit's model resolver, so the run reads which
 * key every model call carried. It imports nothing from Workstation or fsdev.
 */
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { z } from "zod";
import { boolean, defineFlow, defineKit, evaluator, generator, handler } from "@flow-state-dev/core";
import { createFlowState, type FlowState } from "@flow-state-dev/engine";
import { createAppCli, kitSettings, type OpenedFolder } from "@flow-state-dev/app/host";
import { principalFolder } from "@flow-state-dev/workspace/internal";

/** The four fixture credentials, and the principal each names. */
export const CALLERS = {
  "cred-alice": { tenantId: "t-one", orgId: "o-one", userId: "alice" },
  "cred-bob": { tenantId: "t-one", orgId: "o-two", userId: "bob" },
  "cred-alice-other-tenant": { tenantId: "t-two", orgId: "o-one", userId: "alice" },
  "cred-alice-other-org": { tenantId: "t-one", orgId: "o-three", userId: "alice" },
} as const;

/** The models the generator and the evaluator name, as strings the kit's resolver resolves. */
export const GENERATOR_MODEL = "openai/goal-generator";
export const EVALUATOR_MODEL = "openai/goal-evaluator";

const kitFor = (app: string) => defineKit({ name: app, config: z.object({ note: z.string().optional() }), install: () => ({ flows: [] }) });

type Ctx = { session: { identity: { userId?: string; orgId?: string; tenantId?: string } } };
/** The verified principal a block runs as, from the session the host opened for it. */
const principalOf = (ctx: Ctx) => ({ tenantId: ctx.session.identity.tenantId, orgId: ctx.session.identity.orgId, userId: ctx.session.identity.userId! });

function teamFlow(opened: OpenedFolder<{ note?: string }>, kit: ReturnType<typeof kitFor>) {
  const settings = kitSettings(kit);
  const from = (ctx: Ctx) => ({ workingRoot: opened.workingRoot, trust: opened.trust, principals: "multi" as const, principal: principalOf(ctx) });
  const folderOf = (ctx: Ctx) => principalFolder(opened.dataRoot, principalOf(ctx));
  const loose = z.object({}).passthrough();
  return defineFlow({
    kind: "team",
    actions: {
      save: {
        inputSchema: z.object({ value: z.string() }),
        block: handler({
          name: "save",
          inputSchema: z.object({ value: z.string() }),
          execute: async (input, ctx) => {
            await settings.write(from(ctx), "user", { note: input.value });
            mkdirSync(folderOf(ctx), { recursive: true });
            writeFileSync(join(folderOf(ctx), "note.txt"), input.value);
            return { folder: folderOf(ctx) };
          },
        }),
      },
      read: {
        inputSchema: loose,
        block: handler({
          name: "read",
          inputSchema: loose,
          execute: async (_input, ctx) => {
            const read = await settings.read(from(ctx));
            let file: string | null = null;
            try {
              file = readFileSync(join(folderOf(ctx), "note.txt"), "utf8");
            } catch {
              file = null;
            }
            return { setting: read.note ?? null, file, folder: folderOf(ctx) };
          },
        }),
      },
      ask: {
        inputSchema: loose,
        block: generator({ name: "ask", model: GENERATOR_MODEL, inputSchema: loose, prompt: "Say hello.", user: () => "Hello?" }),
      },
      judge: {
        inputSchema: loose,
        block: evaluator({ name: "judge", model: EVALUATOR_MODEL, inputSchema: loose, state: () => "The sky is blue.", questions: { fine: boolean("Is the statement fine?") } }),
      },
    },
  })();
}

/** Run the app named `app` on the kit, for many principals. */
export function runTeamApp(app: string): void {
  const kit = kitFor(app);
  void createAppCli({
    app,
    kit,
    principals: "multi",
    defaultFolder: `~/${app}`,
    start: (opened): FlowState =>
      createFlowState({
        flows: [teamFlow(opened, kit)],
        dataRoot: opened.dataRoot,
        modelResolver: opened.models(),
        resolvePrincipal: ({ request }) => {
          const token = /^Bearer\s+(\S+)$/.exec(request?.headers.get("authorization") ?? "")?.[1];
          const caller = token === undefined ? undefined : CALLERS[token as keyof typeof CALLERS];
          // The tenant header must name the credential's own tenant, or the caller is nobody.
          if (caller === undefined || request?.headers.get("x-tenant-id") !== caller.tenantId) return null;
          return { userId: caller.userId, orgId: caller.orgId };
        },
      }),
  }).run(process.argv);
}
