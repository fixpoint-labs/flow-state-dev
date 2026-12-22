/**
 * `projectSourceMixin`: a worker reads the project its session works in,
 * without a coding run.
 *
 * Three tools, `globProjectSource`, `readProjectSource` and
 * `grepProjectSource`, in one preset, `read`, which a worker picks in its own
 * file (`mixins: { projectSource: [read] }`). Each tool asks the
 * workspace host's own run source for the session's project (for an app that
 * runs coding on projects, `projectWorkspace(lookup)`), then the host's read view
 * (`WorkspaceHost.readSource`) for the files. So the lookup, the membership
 * check and the refusals are the coding run's, by construction, and the host
 * owns the clone, the remote allowlist and the caps. The tools only pass the
 * question on and the answer back.
 *
 * A refusal is a tool result, never a thrown error: `{ kind: "refused",
 * reason, message }`, with the reason and message the source or the host
 * gave, so the model can say why. No tool here writes, and no preset adds one:
 * a change to a project's files is a coding run's job.
 *
 * The three tools' builder, {@link sourceReadTools}, names no project: it is
 * also Workforce's `sourceReadMixin`, over a host with one fixed source, and
 * reaches it through `@flow-state-dev/projects/internal`.
 */

import { defineMixin, handler, type MixinRef } from "@flow-state-dev/core";
import type { BlockContext } from "@flow-state-dev/core/types";
import {
  SOURCE_READ_LIMITS,
  WorkspaceRefusedError,
  type SourceReadRequest,
  type SourceReadResult,
  type WorkspaceHost
} from "@flow-state-dev/workspace";
import { z } from "zod";
import { projectWorkspaceMixin, type RunProjectLookup } from "./run-project";

/** The mixin's name, as a worker's file names it under `mixins:`. */
export const PROJECT_SOURCE_MIXIN = "projectSource";

/** Options for {@link projectSourceMixin}. */
export interface ProjectSourceMixinOptions {
  /**
   * The workspace host the app's coding runs use, built with
   * `source: projectWorkspace(lookup)`. It must have a read view (`readSource`).
   */
  workspace: WorkspaceHost;
  /** The lookup the host's source was built with: its collections are the tools' own. */
  lookup: RunProjectLookup;
}

/** What a read the source or the host refused answers. */
const refusedSchema = z.object({ kind: z.literal("refused"), reason: z.string(), message: z.string() });

/** Where a read came from: a commit of the repository, or the kept files. */
const atSchema = z.union([
  z.object({
    kind: z.literal("repo"),
    commit: z.string(),
    branch: z.string(),
    fetchedAt: z.string().nullable(),
    ageMs: z.number().nullable()
  }),
  z.object({ kind: z.literal("files") })
]);

const cutSchema = z.object({ left: z.number(), by: z.enum(["paths", "lines", "bytes", "matches", "limit"]) }).nullable();

/** What `globProjectSource` answers. */
export const globProjectSourceOutputSchema = z.union([
  refusedSchema,
  z.object({ kind: z.literal("glob"), at: atSchema, paths: z.array(z.string()), cut: cutSchema })
]);

/** What `readProjectSource` answers. */
export const readProjectSourceOutputSchema = z.union([
  refusedSchema,
  z.object({
    kind: z.literal("read"),
    at: atSchema,
    path: z.string(),
    status: z.enum(["ok", "missing", "directory", "binary", "too-large"]),
    content: z.string().optional(),
    startLine: z.number().optional(),
    endLine: z.number().optional(),
    totalLines: z.number().optional(),
    bytes: z.number().optional(),
    cut: cutSchema.optional()
  })
]);

/** What `grepProjectSource` answers. */
export const grepProjectSourceOutputSchema = z.union([
  refusedSchema,
  z.object({
    kind: z.literal("grep"),
    at: atSchema,
    dialect: z.enum(["extended-regex", "javascript-regex", "literal"]),
    matches: z.array(z.object({ path: z.string(), line: z.number(), snippet: z.string() })),
    binary: z.literal("skipped"),
    cut: cutSchema
  })
]);

/** A refusal, from the run source or the host, as a tool answers it. */
type Refused = z.infer<typeof refusedSchema>;

/**
 * The host's result types and the tools' recorded schemas describe the same
 * payload. This fails to compile when a field or a value the host can return
 * is missing from the schemas.
 */
type ToolAnswer =
  | z.infer<typeof globProjectSourceOutputSchema>
  | z.infer<typeof readProjectSourceOutputSchema>
  | z.infer<typeof grepProjectSourceOutputSchema>;
const schemasCoverHostResults = (answer: SourceReadResult | Refused): ToolAnswer => answer;
void schemasCoverHostResults;

/**
 * One read of the session's project: the host's run source finds the project
 * (or refuses), and the host's read view answers. A refusal from either comes
 * back as a result. Shared by the three tools; exported for its tests.
 */
export async function readProjectSourceFor(
  workspace: WorkspaceHost,
  ctx: BlockContext,
  request: SourceReadRequest
): Promise<SourceReadResult | Refused> {
  const answer = await workspace.source(ctx);
  if (answer.kind === "refused") return { kind: "refused", reason: answer.reason, message: answer.message };
  try {
    return await workspace.readSource!(answer, request);
  } catch (error) {
    if (error instanceof WorkspaceRefusedError) return { kind: "refused", reason: error.reason, message: error.message };
    throw error;
  }
}

/** How one set of the three read tools names itself and what it reads, to the model. */
export interface SourceReadWording {
  /** The tools' names: glob, read and grep. */
  readonly names: { readonly glob: string; readonly read: string; readonly grep: string };
  /** What is read, as the descriptions say it: "the project this session works in". */
  readonly what: string;
  /** Where a path starts: "the project's root". */
  readonly root: string;
  /** Mixins each tool uses: the collections its run source reads. */
  readonly uses: readonly MixinRef[];
}

/** The project's wording: the tools `projectSourceMixin` offers. The run source reads `uses`, as the tools' own. */
const projectWording = (lookup: RunProjectLookup): SourceReadWording => ({
  names: { glob: "globProjectSource", read: "readProjectSource", grep: "grepProjectSource" },
  what: "the project this session works in",
  root: "the project's root",
  uses: [projectWorkspaceMixin(lookup)],
});

/** One read, answered or refused: what each of the three tools passes its question to. */
export type SourceRead = (ctx: BlockContext, request: SourceReadRequest) => Promise<SourceReadResult | Refused>;

/**
 * The three read tools, named and described by `wording`, each passing its
 * question to `read`: for a workspace host, {@link readProjectSourceFor}, which
 * asks the host's run source for what to read, then its read view.
 */
export function sourceReadTools(read: SourceRead, wording: SourceReadWording) {
  const { names, what, root } = wording;
  const uses = [...wording.uses];
  const glob = handler({
    name: names.glob,
    description:
      `List the files of ${what} whose path matches a glob pattern (e.g. 'src/**', '**/*.ts'). ` +
      "With no pattern, lists every file. A repository is read at its default branch, and the result names the commit. " +
      `At most ${SOURCE_READ_LIMITS.paths} paths; the result says how many more there were.`,
    inputSchema: z.object({
      pattern: z.string().nullable().default(null).describe(`Glob matched against each path from ${root}. Null lists every file.`),
      limit: z.number().int().positive().nullable().default(null).describe(`At most this many paths. Null: up to ${SOURCE_READ_LIMITS.paths}.`)
    }),
    outputSchema: globProjectSourceOutputSchema,
    ...(uses.length === 0 ? {} : { uses }),
    execute: async (input, ctx) =>
      (await read(ctx, { kind: "glob", pattern: input.pattern, limit: input.limit })) as never
  });

  const readFile = handler({
    name: names.read,
    description:
      `Read one file of ${what}, by its path from ${root} (e.g. 'src/index.ts'), or a range of its lines. ` +
      `Returns at most ${SOURCE_READ_LIMITS.lines} lines or ${SOURCE_READ_LIMITS.bytes / 1024} KB, with the file's line count; the result says how many lines were left out, so read on with startLine. ` +
      "Binary files are refused.",
    inputSchema: z.object({
      path: z.string().describe(`The file's path from ${root}, '/'-separated, e.g. 'src/index.ts'.`),
      startLine: z.number().int().positive().nullable().default(null).describe("First line to return, counting from 1. Null: 1."),
      endLine: z.number().int().positive().nullable().default(null).describe("Last line to return. Null: the end of the file.")
    }),
    outputSchema: readProjectSourceOutputSchema,
    ...(uses.length === 0 ? {} : { uses }),
    execute: async (input, ctx) =>
      (await read(ctx, {
        kind: "read",
        path: input.path,
        startLine: input.startLine,
        endLine: input.endLine
      })) as never
  });

  const grep = handler({
    name: names.grep,
    description:
      `Search the files of ${what} for a regular expression, or for the text as written when it isn't one. ` +
      "The result names the dialect it used: git's extended regular expressions for a repository, JavaScript's for files with no repository. " +
      `Returns each matching line's path, line number and text. Binary files are skipped. At most ${SOURCE_READ_LIMITS.matches} matches.`,
    inputSchema: z.object({
      pattern: z.string().describe("Regular expression or text to find in each line."),
      prefix: z.string().nullable().default(null).describe("Search only files at or under this path, e.g. 'src/billing'. Null searches every file."),
      maxResults: z.number().int().positive().nullable().default(null).describe(`At most this many matches. Null: up to ${SOURCE_READ_LIMITS.matches}.`)
    }),
    outputSchema: grepProjectSourceOutputSchema,
    ...(uses.length === 0 ? {} : { uses }),
    execute: async (input, ctx) =>
      (await read(ctx, {
        kind: "grep",
        pattern: input.pattern,
        prefix: input.prefix,
        maxResults: input.maxResults
      })) as never
  });

  return { glob, read: readFile, grep };
}

/**
 * The three read tools over `workspace`, for the session's project. An app
 * installs them through the mixin, or, for workers that write a
 * `tools:` line, puts them in its worker flow's catalog and `uses`
 * `projectWorkspaceMixin(lookup)`, whose collections they read.
 *
 * @param lookup The lookup `workspace`'s source was built with.
 */
export function projectSourceTools(lookup: RunProjectLookup, workspace: WorkspaceHost) {
  const tools = sourceReadTools((ctx, request) => readProjectSourceFor(workspace, ctx, request), projectWording(lookup));
  return { globProjectSource: tools.glob, readProjectSource: tools.read, grepProjectSource: tools.grep };
}

/**
 * The mixin a worker flow installs so its workers can read their
 * session's project.
 *
 * Its one preset, `read`, is off until a worker's own file names it:
 *
 * ```yaml
 * mixins:
 *   projectSource: [read]
 * ```
 *
 * It carries `projectWorkspaceMixin(lookup)`, whose collections the run
 * source reads.
 *
 * @param options `workspace`: the host the app's coding runs use; `lookup`: the one its source was built with.
 * @throws When the host has no read view (`readSource`).
 * @example
 *   const workspace = localWorkspaceHost({ root, remotes: { allow: ["github.com"] }, source: projectWorkspace(runProjectLookup) });
 *   defineAgentWorkerFlow({ installation, model, uses: [projectSourceMixin({ workspace, lookup: runProjectLookup })] });
 */
export function projectSourceMixin(options: ProjectSourceMixinOptions) {
  const { workspace, lookup } = options;
  if (typeof workspace.readSource !== "function") {
    throw new Error(
      "projectSourceMixin: the workspace host has no read view (`readSource`), so its workers would have no way to " +
        "read a project. Pass a host that has one, such as `localWorkspaceHost`."
    );
  }
  const tools = projectSourceTools(lookup, workspace);
  return defineMixin({
    name: PROJECT_SOURCE_MIXIN,
    uses: [projectWorkspaceMixin(lookup)],
    presets: {
      read: { tools: [tools.globProjectSource, tools.readProjectSource, tools.grepProjectSource] },
      default: []
    }
  });
}
