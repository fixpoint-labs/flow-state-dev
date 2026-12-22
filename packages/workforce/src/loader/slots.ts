/**
 * The workforce kit's convention slots: one per file convention, each with the
 * pattern its files match and the reader each file is handed to, plus the
 * `code` slot for the files `fsdev gen` registers.
 *
 * Patterns are relative to every root the shared walk reads: the user's
 * `.flow-state/`, the repo's, each enabled plugin in them, and an app's own
 * folder. A file under `workforce/` none of them reads is a line in the
 * install report.
 */

import { slot, type SlotFile } from "@flow-state-dev/core";
import { z } from "zod";
import { readReference, readResource, type DocumentEntry } from "./read-document";
import { instructionFillSchema, readInstructionFill } from "./read-instruction-fill";
import { readPackageFile, type PackageEntry } from "./read-package";
import { readSkillFile, type SkillFileEntry } from "./read-skill";
import { readTeam, type TeamEntry } from "./read-team";
import { readWorker, type WorkerEntry } from "./read-worker";
import { LEVELS, WORKFORCE_FOLDER } from "./tree-path";

/** Accepts any object: what a reader returned is already checked. */
const record = <T>() => z.custom<T>((value) => typeof value === "object" && value !== null);

/** A TypeScript module, as `fsdev gen` registers one. */
const CODE = "{ts,tsx,mts}";

/** Where code `fsdev gen` registers sits: worker flows, blocks, a team's or worker's blocks, resource modules, package blocks. */
const CODE_FOLDERS = `{flows/workers,blocks,teams/*/blocks,teams/*/workers/*/blocks,${LEVELS}/resources,${LEVELS}/packages/*/blocks}`;

/**
 * A code file `fsdev gen` registers, by its path in the workforce folder.
 * Read only from a folder scope's own root: a plugin's code is bundled with
 * its `kit/`, and the user's folder holds no app code.
 *
 * @throws For a code file anywhere else, naming it.
 */
function readCodeFile(file: SlotFile): string {
  if (file.scope !== "folder" || file.plugin !== undefined) {
    throw new Error(
      `"${file.path}" is code, and code under workforce/ is read only from the app's own folder, where \`fsdev gen\` registers it. ` +
        `A plugin bundles its code in kit/.`,
    );
  }
  return file.path.slice(WORKFORCE_FOLDER.length + 1);
}

const under = (pattern: string): string => `${WORKFORCE_FOLDER}/${pattern}`;

/** The workforce kit's file slots, by slot name. */
export const workforceFileSlots = {
  /** Each `WORKER.md`, by worker id. */
  workers: slot.keyed(record<WorkerEntry>(), { files: under("{org,teams/*}/workers/*/WORKER.md"), read: readWorker }),
  /** Each `TEAM.md`, by its root and team: a worker is told only its own root's. */
  teams: slot.keyed(record<TeamEntry>(), { files: under("teams/*/TEAM.md"), read: readTeam }),
  /** Every file of every skill folder, at every level. */
  skills: slot.list(record<SkillFileEntry>(), { files: under(`${LEVELS}/skills/*/**`), read: readSkillFile }),
  /** Each `PACKAGE.md`, at every level. */
  packages: slot.list(record<PackageEntry>(), { files: under(`${LEVELS}/packages/*/PACKAGE.md`), read: readPackageFile }),
  /** Each document in a `resources/` folder, by ref. */
  resources: slot.keyed(record<DocumentEntry>(), { files: under(`${LEVELS}/resources/*.md`), read: readResource }),
  /** Each document in a `references/` folder, by ref. */
  references: slot.keyed(record<DocumentEntry>(), { files: under(`${LEVELS}/references/*.md`), read: readReference }),
  /**
   * Lines kits and plugins add to a worker's instruction slots, each handed on
   * with who gave it: a file at `<worker folder>/slots/<slot>.md`, or a kit's
   * `{ worker, slot, text }`.
   */
  instructionFills: slot.list(instructionFillSchema, { files: under("{org,teams/*}/workers/*/slots/*.md"), read: readInstructionFill, authored: true }),
  /** The code `fsdev gen` registers, and `workforce.gen.ts` itself: checked against the generated module the app hands the kit. */
  code: slot.list(z.string(), { files: under(`{workforce.gen.ts,${CODE_FOLDERS}/*.${CODE}}`), read: readCodeFile }),
} as const;

/** The maps of the generated module the code check reads. */
export interface GeneratedMaps {
  readonly workerFlows?: Readonly<Record<string, unknown>>;
  readonly blocks?: Readonly<Record<string, unknown>>;
  readonly resourceModules?: Readonly<Record<string, unknown>>;
  readonly workerBlocks?: Readonly<Record<string, Readonly<Record<string, unknown>>>>;
  readonly packageBlocks?: Readonly<Record<string, Readonly<Record<string, unknown>>>>;
}

/**
 * Each code file the generated module does not hold, as a problem naming it
 * with "run `fsdev gen`": a file added since the module was generated would
 * otherwise load as nothing. The kit asks only when the app hands it a
 * generated module.
 */
export function ungeneratedCode(paths: readonly string[], generated: GeneratedMaps): string[] {
  const holds = (rel: string): boolean => {
    if (rel === "workforce.gen.ts") return true;
    const segments = rel.split("/");
    const name = segments.pop()!.replace(/\.(ts|tsx|mts)$/, "");
    const folder = segments.join("/");
    if (folder === "flows/workers") return Object.hasOwn(generated.workerFlows ?? {}, name);
    if (folder === "blocks") return Object.hasOwn(generated.blocks ?? {}, name);
    if (segments[segments.length - 1] === "resources") {
      const ref = [...segments.slice(0, -1).filter((segment, index) => !(index === 0 && segment === "org")), name].join("/");
      return Object.hasOwn(generated.resourceModules ?? {}, ref);
    }
    if (segments[segments.length - 3] === "packages") return Object.hasOwn(generated.packageBlocks?.[segments.slice(0, -1).join("/")] ?? {}, name);
    // A team's blocks reach each of its workers; a worker's, that worker.
    const prefix = segments.length === 3 ? `${segments[1]}.` : `${segments[1]}.${segments[3]}`;
    const owners = Object.entries(generated.workerBlocks ?? {}).filter(([id]) => (segments.length === 3 ? id.startsWith(prefix) : id === prefix));
    // A team with no worker in the module reaches nobody yet.
    return owners.length === 0 ? segments.length === 3 : owners.some(([, blocks]) => Object.hasOwn(blocks, name));
  };
  return paths
    .filter((rel) => !holds(rel))
    .map((rel) => `"workforce/${rel}" is code the generated module given to the kit (\`generated\`) does not hold: run \`fsdev gen\`, and pass its module.`);
}
