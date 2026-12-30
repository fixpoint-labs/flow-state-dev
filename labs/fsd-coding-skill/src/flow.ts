/**
 * One coding flow with four static doors sharing the host-selected adapter.
 */
import { realpathSync } from "node:fs";
import { defineFlow, sequencer } from "@flow-state-dev/core";
import { harnessEnv, type harnessRunInputSchema } from "@flow-state-dev/core/harness";
import { withOutcome } from "@flow-state-dev/core/helpers";
import type { BlockDefinition } from "@flow-state-dev/core/types";
import type { HarnessCallbackContext, HarnessRunHandle } from "@flow-state-dev/core/harness";
import type { z } from "zod";
import { claudeCodeAgent, type ClaudeCodeAgentOptions } from "@flow-state-dev/claude-code";
import { codexAgent, type CodexAgentOptions } from "@flow-state-dev/codex";
import { CURSOR_PASS, cursorAgent, type CursorAgentOptions } from "@flow-state-dev/cursor";
import {
  DOOR_PREFIX,
  FLOW_KIND,
  fixFsdInputSchema,
  sessionStateSchema,
  taskInputSchema,
  type CodingDoor,
  type FixFsdInput,
  type HostHarness,
  type TaskInput,
} from "./schemas";

type CodingAgent = BlockDefinition<
  typeof harnessRunInputSchema,
  z.ZodType<HarnessRunHandle, z.ZodTypeDef, unknown>
>;

export interface FsdCodingHostOptions {
  /** Host-selected adapter. Omitted means Cursor. */
  harness?: HostHarness;
  /** Directory the harness works in. Closed over — not taken from input. */
  cwd: string;
  /** Explicit host model override; omitted preserves adapter bags/defaults. */
  model?: string;
  /** Explicit host opt-in for Codex sandbox network access. */
  networkAccess?: boolean;
  /** Extra host-selected writable directories for Codex workspace-write runs. */
  additionalDirectories?: string[];
  /** Codex's supported thread/client bags and client seam. Host feeds win. */
  codex?: CodexAgentOptions;
  /**
   * Extra `cursorAgent` options. Tests pass the version-gate seam and client
   * double here. Host-owned keys (`cwd` / `resume` / `onSession`) still win
   * after the spread.
   */
  cursor?: CursorAgentOptions;
  /**
   * Extra `claudeCodeAgent` options. Tests pass `resolveClaudeAgent`.
   * Host-owned keys (`cwd` / `resume` / `onSession`) still win after the
   * spread. The factory always sets `detached: true` so those host feeds
   * are legal and session state stays `harnessSessions`.
   */
  claude?: ClaudeCodeAgentOptions;
}

/**
 * Hand the stored vendor id to this resume, then drop it. `onSession` writes
 * it back only when the adapter reconfirms a live session. A failed
 * `client.resume` / a Codex stream with no `thread.started` otherwise leaves
 * the dead id in place and `fixFsd` loops on it.
 */
async function consumeStateId(ctx: HarnessCallbackContext, harness: HostHarness): Promise<string | null> {
  return (await withOutcome(
    (mutator) => ctx.session.atomicState(mutator),
    (state: z.infer<typeof sessionStateSchema>) => {
      const { [harness]: id, ...rest } = state.harnessSessions;
      if (typeof id !== "string" || id === "") return { state, result: null };
      return { state: { ...state, harnessSessions: rest }, result: id };
    },
  )) ?? null;
}

function hostResolvers(options: FsdCodingHostOptions): Pick<CursorAgentOptions, "cwd" | "resume" | "onSession"> {
  const harness = options.harness ?? "cursor";
  return {
    cwd: () => options.cwd,
    resume: (ctx) => consumeStateId(ctx, harness),
    onSession: async (id, ctx) => {
      await ctx.session.atomicState((state: z.infer<typeof sessionStateSchema>) => ({
        ...state,
        harnessSessions: { ...state.harnessSessions, [harness]: id },
      }));
    },
  };
}

function wrapDoor<TInput extends z.ZodType>(
  name: CodingDoor,
  inputSchema: TInput,
  toPrompt: (input: z.infer<TInput>) => string,
  agent: CodingAgent,
) {
  return sequencer({
    name,
    description: name === "fixFsd"
      ? "Declared self-heal door: fix FSD / the harness, then retry the original door"
      : `Declared coding door: ${name}`,
    inputSchema,
  }).step((input: z.infer<TInput>) => ({ prompt: toPrompt(input) }), agent);
}

function taskPrompt(name: "implement" | "fix" | "openPr") {
  return (input: TaskInput) => `${DOOR_PREFIX[name]}\n\n${input.task}`;
}

function fixFsdPrompt(input: FixFsdInput) {
  const notes = input.notes === undefined || input.notes === "" ? "" : `\n\nNotes:\n${input.notes}`;
  return `${DOOR_PREFIX.fixFsd}\n\nRepro:\n${input.repro}${notes}`;
}

/**
 * Build the `fsd-coding` singleton against a host-resolved checkout.
 *
 * Instance id is the kind (singleton default). `--session` distinguishes turns.
 * Do not invent a collection / instance floor (FIX-1320).
 */
export function createFsdCodingFlow(options: FsdCodingHostOptions) {
  const resolvers = hostResolvers(options);
  let agent: CodingAgent;
  switch (options.harness ?? "cursor") {
    case "codex":
      agent = codexAgent({
        ...options.codex,
        ...resolvers,
        name: "codex-agent",
        thread: {
          ...options.codex?.thread,
          ...(options.model === undefined ? {} : { model: options.model }),
          ...(options.networkAccess === undefined || options.networkAccess === false ? {} : {
            networkAccessEnabled: true,
          }),
          ...(options.additionalDirectories === undefined ? {} : {
            additionalDirectories: options.additionalDirectories,
          }),
        },
      });
      break;
    case "cursor": {
      if (options.networkAccess) {
        throw new Error("FSD_CODING_NETWORK_ACCESS is only supported with FSD_CODING_HARNESS=codex");
      }
      if (options.additionalDirectories !== undefined) {
        throw new Error("FSD_CODING_ADD_DIR is only supported with FSD_CODING_HARNESS=codex");
      }
      const configuredAgent = options.cursor?.agent ?? { model: { id: "composer-2.5" } };
      agent = cursorAgent({
        // In a process of its own, so it gets none of the host's keys for direct model calls. A test's client can't run in one.
        ...(options.cursor?.resolveCursorClient === undefined ? { env: harnessEnv({ pass: CURSOR_PASS }) } : {}),
        ...options.cursor,
        ...resolvers,
        name: "cursor-agent",
        agent: options.model === undefined ? configuredAgent : {
          ...configuredAgent,
          model: { ...configuredAgent.model, id: options.model },
        },
      });
      break;
    }
    case "claude": {
      if (options.networkAccess) {
        throw new Error("FSD_CODING_NETWORK_ACCESS is only supported with FSD_CODING_HARNESS=codex");
      }
      if (options.additionalDirectories !== undefined) {
        throw new Error("FSD_CODING_ADD_DIR is only supported with FSD_CODING_HARNESS=codex");
      }
      const permissionMode = options.claude?.permissionMode ?? "bypassPermissions";
      if (permissionMode === "bypassPermissions" && (process.getuid?.() === 0 || process.geteuid?.() === 0)) {
        throw new Error("Claude bypassPermissions cannot run as root/sudo; use a non-root signed-in host or explicitly configure a supported options.claude.permissionMode.");
      }
      const cwd = realpathSync(options.cwd);
      agent = claudeCodeAgent({
        // Coding doors do their own work instead of spawning unbounded subagents.
        disallowedTools: ["Agent", "Task"],
        // FIX-2997: contained, mapped by the Claude Code package: writes only in cwd, its sandbox required.
        access: () => "contained",
        ...options.claude,
        ...resolvers,
        permissionMode,
        cwd: () => cwd,
        detached: true,
        name: "claude-agent",
        ...(options.model === undefined ? {} : { model: options.model }),
      });
      break;
    }
    default:
      throw new Error(`invalid harness "${options.harness}"; expected codex, cursor, or claude`);
  }

  const definition = defineFlow({
    kind: FLOW_KIND,
    actions: {
      implement: { block: wrapDoor("implement", taskInputSchema, taskPrompt("implement"), agent) },
      fix: { block: wrapDoor("fix", taskInputSchema, taskPrompt("fix"), agent) },
      openPr: { block: wrapDoor("openPr", taskInputSchema, taskPrompt("openPr"), agent) },
      fixFsd: { block: wrapDoor("fixFsd", fixFsdInputSchema, fixFsdPrompt, agent) },
    },
    session: { stateSchema: sessionStateSchema },
  });

  return definition();
}
