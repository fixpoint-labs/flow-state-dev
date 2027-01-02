/**
 * The on-disk records (a worker, a team, a package, a document), the setting
 * names the convention derives, and the wordings that refuse a file. Node-free,
 * so the loaders and the install half share one spelling of each.
 */

import type { InitialSkill } from "@flow-state-dev/core/types";

/** One worker, as declared on disk or hand-built. */
export interface WorkerManifest {
  /**
   * The worker's identity and flow address. On a file-declared record:
   * - a team worker (`teams/<teamId>/workers/<name>/`) is "<teamId>.<name>", e.g. "engineering.lead";
   * - an org worker (`org/workers/<name>/`) has no team and is the bare "<name>", e.g. "shift-coordinator".
   *
   * On a worker a user hired it is the row's id. To read a worker's team use
   * `parseDeclaredWorkerId`, never a split of your own. Dot-joined because a "/"
   * is unroutable.
   */
  id: string;
  /** Frontmatter exactly as written — keys as the file spelled them, values uninterpreted. */
  declared: Record<string, unknown>;
  /**
   * The worker's instructions: Markdown body verbatim, frontmatter removed.
   * Empty for a thin worker; reaches a hired flow as `config.instructions`.
   */
  body: string;
  /**
   * The skills this worker can see: org, then team (team workers only), then its
   * own folder. Filled by `readWorkforce`, and absent on a hand-built record, so
   * "has no skills" and "nobody read any folders" stay distinct. A non-empty set
   * reaches a hired flow as `config.workerSkills` ({@link WORKER_SKILLS_KEY}).
   */
  skills?: InitialSkill[];
  /**
   * The instructions this worker's team wrote, from its {@link TEAM_MD}. Filled by
   * `readWorkforce`; absent, never empty, when the team wrote none, on an org
   * worker and on a hand-built record. Reaches a hired flow as
   * `config.teamInstructions` ({@link TEAM_INSTRUCTIONS_KEY}), never merged with
   * {@link WorkerManifest.body}, so a worker flow can use either alone.
   */
  teamInstructions?: string;
  /**
   * Its team's display name, from the team's {@link TEAM_MD} `name:`. Absent
   * when the file names none, on an org worker, and on a hand-built record.
   */
  teamName?: string;
  /**
   * The packages this worker can reach: the org's library, its team's library,
   * then its own folder. Filled by `readWorkforce`; absent when none are in reach.
   * Reach is not holding: the hire gives the worker every package at the `worker`
   * level, and from the two libraries only the ones its `packages:` names.
   */
  packages?: PackageManifest[];
}

/**
 * One team, as read off disk from its {@link TEAM_MD}. It declares no flow and
 * no address: a team is not a worker.
 */
export interface TeamManifest {
  /** The team's id, which is its folder's name. Derived, never declared. */
  id: string;
  /** What this team is, in one line: its file's required `description`. Nothing reads it yet. */
  description: string;
  /** Display name from the file's optional `name:` (e.g. "Engineering" for `eng`). Absent when the file names none. */
  name?: string;
  /** Frontmatter exactly as written — keys as the file spelled them, values uninterpreted. */
  declared: Record<string, unknown>;
  /**
   * What every worker on this team is told: the file's Markdown body, verbatim.
   * Absent when the body is empty or whitespace, never `""`.
   */
  instructions?: string;
}

/** Where a worker's body arrives in its flow's settings bag. */
export const INSTRUCTIONS_KEY = "instructions";

/**
 * A key a worker may not declare. It is not an alias for {@link INSTRUCTIONS_KEY}:
 * a flow whose `configSchema` declares `persona` would accept it, and the worker
 * would run with no `instructions` and no error.
 */
export const REFUSED_PERSONA_KEY = "persona";

/**
 * Where a worker's resolved skill set arrives in its flow's settings bag. Imposed
 * by the worker factory and refused when authored. Not `skills`, which the
 * built-in worker flow's bag already uses for an author-written object.
 */
export const WORKER_SKILLS_KEY = "workerSkills";

/**
 * Where the instructions of a worker's team arrive in its flow's settings bag.
 * Imposed by the worker factory from the team's {@link TEAM_MD} body and refused
 * when authored. Absent, never `""`, for a worker whose team wrote none.
 */
export const TEAM_INSTRUCTIONS_KEY = "teamInstructions";

/** The file that describes a team. Optional: a team folder without one hires the same. */
export const TEAM_MD = "TEAM.md";

/**
 * The file that makes a folder under `packages/` a package. Required, unlike
 * {@link TEAM_MD}: a folder there without one is refused.
 */
export const PACKAGE_MD = "PACKAGE.md";

/**
 * One package, as read off disk: a `packages/<name>/` folder's `PACKAGE.md`. Its
 * blocks are not here: `fsdev gen` finds them, and they reach the hire on the
 * generated `packageBlocks` map, keyed by {@link PackageManifest.path}.
 */
export interface PackageManifest {
  /** The folder's name, which a worker's `packages:` line takes it by. */
  name: string;
  /** The folder's slash-separated path under the workforce root, e.g. `teams/support/packages/escalation`. */
  path: string;
  /** Where the folder sits: the org's library, a team's library, or one worker's own folder. */
  level: "org" | "team" | "worker";
  /** The team whose folder holds it. Set at the `team` level, and at the `worker` level for a team worker. */
  team?: string;
  /** The worker id (`<team>.<worker>`, or `<worker>` for an org worker) whose folder holds it. Set at the `worker` level only. */
  worker?: string;
  /** The file's required `description` — a label for people, never handed to a model. */
  description: string;
  /** The file's body, verbatim. Absent when it is empty or whitespace, never `""`. */
  instructions?: string;
}

/**
 * The refusal of an authored {@link TEAM_INSTRUCTIONS_KEY}. A flow that composes
 * the contract would accept one, and the worker would run on instructions its
 * team never wrote. The caller names the subject.
 */
export const REFUSED_TEAM_INSTRUCTIONS_KEY_MESSAGE =
  `declares \`${TEAM_INSTRUCTIONS_KEY}:\`, which is not a setting any file declares. ` +
  `A team's instructions are the body of its ${TEAM_MD}, and reading them is the loader's job.`;

/**
 * The keys a {@link TEAM_MD} may not declare, each with why.
 * {@link TEAM_INSTRUCTIONS_KEY} is refused too, with the shared
 * {@link REFUSED_TEAM_INSTRUCTIONS_KEY_MESSAGE}.
 */
const REFUSED_TEAM_KEYS: ReadonlyArray<{ key: string; because: string }> = [
  {
    key: "id",
    because: `A team's id is its folder's name.`,
  },
  {
    key: "flow",
    because:
      `A ${TEAM_MD} describes a team, not a worker — every worker is a WORKER.md in ` +
      `this team's \`workers/\` folder.`,
  },
  {
    key: INSTRUCTIONS_KEY,
    because:
      `A team's instructions are this file's body, and there is no precedence rule ` +
      `between the two. Write them below the frontmatter.`,
  },
];

/**
 * Say why a `TEAM.md`'s declaration is refused, or `undefined` when nothing is.
 * Names no subject: the caller supplies the path it read.
 */
export function refusedTeamDeclarationMessage(
  declared: Record<string, unknown>,
): string | undefined {
  if (Object.hasOwn(declared, TEAM_INSTRUCTIONS_KEY)) {
    return REFUSED_TEAM_INSTRUCTIONS_KEY_MESSAGE;
  }

  for (const { key, because } of REFUSED_TEAM_KEYS) {
    if (Object.hasOwn(declared, key)) {
      return `declares \`${key}:\`, which is not a setting a team declares. ${because}`;
    }
  }

  return undefined;
}

/**
 * The refusal of an authored {@link WORKER_SKILLS_KEY}. A flow whose
 * `configSchema` declares the key would accept one, and the worker would run
 * with skills no folder backs. The caller names the subject.
 */
export const REFUSED_WORKER_SKILLS_KEY_MESSAGE =
  `declares \`${WORKER_SKILLS_KEY}:\`, which is not a setting a worker declares. ` +
  `A worker's skills are the folders it can see — the org's, its team's, and its own — ` +
  `and reading them is the loader's job.`;

/** The refusal of {@link REFUSED_PERSONA_KEY}, shared by the loader and the worker factory. The caller names the subject. */
export const REFUSED_PERSONA_KEY_MESSAGE =
  `declares \`${REFUSED_PERSONA_KEY}:\`, which is not a setting a worker declares. ` +
  `A worker's instructions are spelled \`${INSTRUCTIONS_KEY}:\`, and the flow's ` +
  `\`configSchema\` must declare that key too.`;

/**
 * A key a `SKILL.md` may not declare in a worker's set: where the folder sits
 * decides the scope. The `SKILL.md` parser keeps `scope` verbatim and never
 * reads it, so an author would not learn it does nothing. Refused only here:
 * `skillsFromFiles` also serves folders with no level to derive a scope from.
 */
export const REFUSED_SKILL_SCOPE_KEY = "scope";

/** The refusal of {@link REFUSED_SKILL_SCOPE_KEY}. The caller names the file. */
export const REFUSED_SKILL_SCOPE_KEY_MESSAGE =
  `declares \`${REFUSED_SKILL_SCOPE_KEY}:\`, which is not a setting a skill declares. ` +
  `Where a skill folder sits is what decides who can see it.`;

/**
 * The refusal of a skill name that reaches one worker from more than one level.
 * It names the paths, since the fix is a rename or a deletion. When each copy is
 * lent by a different plugin (`plugins`, one per path), the fix it gives is to
 * turn one off.
 */
export const duplicateSkillNameMessage = (
  name: string,
  worker: string,
  paths: string[],
  plugins: readonly (string | undefined)[] = [],
): string =>
  `Skill "${name}" reaches worker "${worker}" from ${paths.length} levels — ` +
  `${paths.join(" and ")}. ` +
  (plugins.length === paths.length && plugins.every((plugin) => plugin !== undefined) && new Set(plugins).size === plugins.length
    ? `Turn one of the plugins off: there is no precedence rule.`
    : `Remove one: there is no precedence rule.`);

/**
 * Where the blocks a worker's `tools:` resolved to from its own levels arrive in
 * its flow's settings bag. Imposed by the worker factory, refused when authored.
 *
 * A tool name resolves worker folder, then team folder, then the app's catalog,
 * first match wins. Names that fall through to the catalog stay in `tools:`. Not
 * `workerBlocks`, the generated map of what a worker's folders register: this is
 * the subset its file declared. Registering a block does not grant its use.
 */
export const WORKER_TOOLS_KEY = "workerTools";

/**
 * The refusal of an authored {@link WORKER_TOOLS_KEY}. A flow composing the
 * contract would accept one, and the worker would carry tools no folder backs.
 * The caller names the subject.
 */
export const REFUSED_WORKER_TOOLS_KEY_MESSAGE =
  `declares \`${WORKER_TOOLS_KEY}:\`, which is not a setting a worker declares. ` +
  `A worker names its tools in \`tools:\`, and resolving each name against the blocks its ` +
  `folders register is the loader's job.`;

/**
 * The `WORKER.md` key that takes packages from the team's or the org's library by
 * name: `packages: [escalation]`. Read by the hire step, never handed to a worker
 * flow. A package in the worker's own folder needs no line here.
 */
export const PACKAGES_KEY = "packages";

/**
 * Where the packages a worker holds arrive in its flow's settings bag: each one's
 * name, address, instructions and blocks.
 *
 * Imposed only on a worker that holds at least one. A flow that has not declared
 * the key is refused the first time a worker of it holds a package, rather than
 * dropping the package. What a flow does with one is its own: the built-in `agent`
 * flow adds the instructions to the prompt after the team's and the worker's own,
 * and offers the blocks when the worker wrote no `tools:` line.
 */
export const WORKER_PACKAGES_KEY = "workerPackages";

/** The refusal of an authored {@link WORKER_PACKAGES_KEY}. The caller names the subject. */
export const REFUSED_WORKER_PACKAGES_KEY_MESSAGE =
  `declares \`${WORKER_PACKAGES_KEY}:\`, which is not a setting a worker declares. ` +
  `A worker holds the packages in its own \`${PACKAGES_KEY}/\` folder and the ones its ` +
  `\`${PACKAGES_KEY}:\` line names, and reading them is the loader's job.`;

/**
 * Where the worker's own id, the one a team's `members:` lists, arrives in its
 * flow's settings bag. Core keeps the flow's id off the block context, so this is
 * how a block signs what it files or posts (`ctx.flow.config.workerId`).
 *
 * Imposed on every record and refused when authored: every composed worker flow
 * declares it, so an authored one would let a worker sign as any other.
 */
export const WORKER_ID_KEY = "workerId";

/** The refusal of an authored {@link WORKER_ID_KEY}. The caller names the subject. */
export const REFUSED_WORKER_ID_KEY_MESSAGE =
  `declares \`${WORKER_ID_KEY}:\`, which is not a setting a worker declares. ` +
  `A worker's id is its record's id, and the hire step hands it to every worker.`;

/** The refusal of a package block that declares its own resources, for {@link colocatedResourceMessage}'s reason. */
export const packageResourceMessage = (packagePath: string, key: string, accessors: string[]): string =>
  `holds package "${packagePath}", whose block "${key}" declares ` +
  `${accessors.map((a) => `"${a}"`).join(", ")}. A package is held by one worker at a time and a ` +
  `store is the worker flow's, so there is nowhere to install it that would not also install it for ` +
  `every other worker on this flow. Declare the store on the worker flow ` +
  `(\`defineAgentWorkerFlow({ uses })\`) and let the block use it.`;

/**
 * The refusal of a block registered under a name its own `name` does not match. A
 * worker authorizes by the map's key and the generator advertises the block's
 * `name`, so a mismatch authorizes one tool while the model calls another.
 */
export const oneNameMessage = (key: string, blockName: string, whichMap: string): string =>
  `${whichMap} registers "${key}", and the block under that key calls itself "${blockName}". ` +
  `One tool has one name: the file's, the map key's and the block's own must agree. ` +
  `The model would be advertised "${blockName}", so a worker authorizing "${key}" would never ` +
  `reach it. Rename the block to "${key}", or rename the file to "${blockName}".`;

/**
 * The refusal of a block on a worker's own map that declares its own resources.
 * The folder is one worker's and a store is the worker flow's, so installing it
 * would install it for every other worker on that flow. Accepted, the tool would
 * be offered and called with its resource handle missing.
 */
export const colocatedResourceMessage = (key: string, accessors: string[]): string =>
  `registers block "${key}" in its own folder, and that block declares ` +
  `${accessors.map((a) => `"${a}"`).join(", ")}. A worker's own folder is one worker's and a store ` +
  `is the worker flow's, so there is nowhere to install it that would not also install it for every ` +
  `other worker on this flow. Either declare the store on the worker flow ` +
  `(\`defineAgentWorkerFlow({ uses })\`), or move the block to \`workforce/blocks/\` and name ` +
  `it in this worker's \`tools:\`.`;



/**
 * One file-declared document, as read off disk or hand-built. Not called a
 * manifest: `ResourceManifest` is already the framework's name for the
 * client-facing list of a session's public resources.
 */
export interface ResourceDoc {
  /**
   * Storage-key namespace and accessor key: the document's path under the workforce
   * root, without the `resources/` segment and without a leading `org/`:
   *
   * - `org/resources/<name>.md` → `<name>`
   * - `teams/<teamId>/resources/<name>.md` → `teams/<teamId>/<name>`
   * - `org/workers/<worker>/resources/<name>.md` → `workers/<worker>/<name>`
   * - `teams/<teamId>/workers/<worker>/resources/<name>.md` →
   *   `teams/<teamId>/workers/<worker>/<name>`
   */
  ref: string;
  /** Frontmatter exactly as written — keys as the file spelled them, values uninterpreted. */
  declared: Record<string, unknown>;
  /** The document itself: Markdown body verbatim, frontmatter removed. */
  body: string;
  /**
   * The whole file, frontmatter included, as the walk read it at start. Set on a
   * `references/` document, which is served from it, so no later read reaches past
   * the walk's checks. Absent on a `resources/` document.
   */
  text?: string;
}

/**
 * The settings the resources convention derives, and so refuses in a document.
 * Carried verbatim they would take effect: `ref:` redirects the storage row,
 * `content:` replaces the body, and a YAML `stateSchema:` string constructs and
 * then fails when the engine calls `safeParse` on it.
 */
export const DERIVED_RESOURCE_KEYS = [
  "scope",
  "ref",
  "stateSchema",
  "default",
  "content",
  "contentFile",
  "contentTemplate",
  "contentTemplateRef",
] as const;

/**
 * Refused because every file-declared document is installed at flow level, and
 * `defineFlow` refuses a lazy single there: nothing would trigger its load.
 */
const REFUSED_PREFETCH_MODE = "lazy";

/** Say why a document's `prefetchMode` is refused, or `undefined` when it is not. */
function refusedPrefetchModeMessage(
  declared: Record<string, unknown>,
): string | undefined {
  if (declared["prefetchMode"] !== REFUSED_PREFETCH_MODE) return undefined;
  return (
    `declares \`prefetchMode: "${REFUSED_PREFETCH_MODE}"\`, which a file-declared ` +
    `resource cannot be: it is installed at flow level, and a flow-level declaration ` +
    `has no per-block load trigger to load it on. Drop the key.`
  );
}

/**
 * Say why a document's declaration is refused, or `undefined` when nothing is.
 * Checked by the loader and again when resources are built from records, because
 * a `ResourceDoc[]` can be hand-built. Names no subject: the caller does.
 */
export function refusedDeclarationMessage(
  declared: Record<string, unknown>,
): string | undefined {
  for (const key of DERIVED_RESOURCE_KEYS) {
    if (Object.hasOwn(declared, key)) {
      return (
        `declares \`${key}:\`, which is a setting the convention derives from where the ` +
        `file sits, not one a resource declares. Drop it, or declare this resource in ` +
        `code with defineResource() instead.`
      );
    }
  }

  return refusedPrefetchModeMessage(declared);
}

/**
 * The settings a reference derives, and so refuses in a file: the
 * {@link DERIVED_RESOURCE_KEYS}, plus these, kept separate because a `resources/`
 * document may declare `writable:` or `flowIsolation:`.
 *
 * - `writable` and `llmWritable` gate code and the model's write tool. Refused at
 *   either value, so the folder alone decides.
 * - `render` strips the frontmatter on each read; a file's own would serve its
 *   YAML or throw when a scalar is called as a function.
 * - `flowIsolation` would store the content in a flow-qualified bucket, where
 *   `./clear-shadowed-references` could not find it.
 */
export const DERIVED_REFERENCE_KEYS = [
  ...DERIVED_RESOURCE_KEYS,
  "writable",
  "llmWritable",
  "render",
  "flowIsolation",
] as const;

/**
 * {@link refusedDeclarationMessage} for a reference, over {@link DERIVED_REFERENCE_KEYS}.
 *
 * @param declared The file's frontmatter, uninterpreted.
 * @returns The reason, ready to be prefixed with what the caller can name.
 */
export function refusedReferenceDeclarationMessage(
  declared: Record<string, unknown>,
): string | undefined {
  for (const key of DERIVED_REFERENCE_KEYS) {
    if (!Object.hasOwn(declared, key)) continue;
    return (
      `declares \`${key}:\`, which is a setting the \`references/\` convention derives from ` +
      `where the file sits, not one a reference declares. A reference is read from its file ` +
      `and nothing can write it — the folder carries that, so no file has to ask for it and ` +
      `no file can turn it off. Drop the key, or move this document to \`resources/\`, where ` +
      `it seeds a resource and can be written.`
    );
  }

  return refusedPrefetchModeMessage(declared);
}
