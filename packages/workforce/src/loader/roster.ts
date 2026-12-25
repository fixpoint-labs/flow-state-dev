/**
 * The declared roster, assembled from what the workforce kit's slots read.
 *
 * Each convention is its own slot, filled one file at a time by the shared
 * walk from every folder in scope. What is left is putting the fills back
 * together: each worker gets the skills, packages and team instructions its
 * folder reaches, matched by path in the root its `WORKER.md` came from, and
 * the documents and references are checked against each other. A plugin that
 * hires no worker lends its org skills to every worker (library skills), so a
 * skills-only plugin reaches someone. This walks nothing.
 *
 * Pure: no `node:fs`.
 */

import type { AuthoredEntry } from "@flow-state-dev/core";
import type { InitialSkill, SkillFile } from "@flow-state-dev/core/types";
import { skillFromFiles } from "@flow-state-dev/orchestration/internal";
import { duplicateSkillNameMessage, type ResourceDoc, type TeamManifest, type WorkerManifest } from "../manifest";
import { parseDeclaredWorkerId } from "../worker-references";
import { withInstructionSlots } from "./instruction-slots";
import type { DocumentEntry } from "./read-document";
import type { InstructionFill } from "./read-instruction-fill";
import type { PackageEntry } from "./read-package";
import { teamKey, type TeamEntry } from "./read-team";
import type { SkillFileEntry } from "./read-skill";
import type { WorkerEntry } from "./read-worker";
import { REFERENCES_FOLDER, RESOURCES_FOLDER, WORKERS_LEVEL, siblingFolderPath } from "./resource-convention";
import { pluginOfRoot } from "./tree-path";

/** What the workforce kit's convention slots hold once merged. */
export interface WorkforceFills {
  readonly workers: Readonly<Record<string, WorkerEntry>>;
  readonly teams: Readonly<Record<string, TeamEntry>>;
  readonly skills: readonly SkillFileEntry[];
  readonly packages: readonly PackageEntry[];
  readonly resources: Readonly<Record<string, DocumentEntry>>;
  readonly references: Readonly<Record<string, DocumentEntry>>;
  /** Lines kits and plugins add to workers' instruction slots, with who gave each. Absent from a read that holds none. */
  readonly instructionFills?: readonly AuthoredEntry<InstructionFill>[];
}

/** The whole declared roster. */
export interface WorkforceRoster {
  /** One record per worker, in path order, carrying its skills, packages and team. */
  readonly workers: readonly WorkerManifest[];
  /** One record per `TEAM.md`: a team declared in two roots has two. */
  readonly teams: readonly TeamManifest[];
  /** One record per document under a `resources/` folder. */
  readonly documents: readonly ResourceDoc[];
  /** One record per reference under a `references/` folder, each carrying its file's text. */
  readonly references: readonly ResourceDoc[];
}

/**
 * Assemble the roster from the slots' fills.
 *
 * @throws When the fills do not make one roster, every problem named: a skill
 *   folder that does not parse, one skill name reaching a worker from two
 *   levels (a library skill included), anything under a worker folder that has no `WORKER.md`, and a
 *   `resources/` and a `references/` file at one level claiming one ref.
 */
export function assembleRoster(fills: WorkforceFills): WorkforceRoster {
  const problems: string[] = [];

  // Each skill folder's files, put back together: by root, then level.
  const folders = new Map<string, { root: string; level: string; skill: string; files: SkillFile[]; fromWorkingRoot: boolean }>();
  for (const file of fills.skills) {
    const key = `${file.root}\0${file.level}\0${file.skill}`;
    const folder = folders.get(key) ?? { root: file.root, level: file.level, skill: file.skill, files: [], fromWorkingRoot: false };
    folder.files.push({ path: file.path, content: file.content });
    folder.fromWorkingRoot ||= file.fromWorkingRoot === true;
    folders.set(key, folder);
  }
  // Library skills: the org skills a plugin that hires no worker reads from the working root
  // (its `workingRoot`), lent to every worker. Only those: their enable hash covers the named
  // files, so no plugin enabled before lending existed starts lending unasked. A `workingRoot` is
  // folder scope only, the last scope, so no later scope can override a lending plugin's worker.
  const hiring = new Set(Object.values(fills.workers).map((entry) => entry.root));
  const lends = ({ root, level, fromWorkingRoot }: { root: string; level: string; fromWorkingRoot: boolean }) =>
    fromWorkingRoot && level === "org" && pluginOfRoot(root) !== undefined && !hiring.has(root);
  const libraryRoots = new Set([...folders.values()].filter(lends).map(({ root }) => root));
  const skillsAt = new Map<string, { skill: InitialSkill; at: string; plugin?: string }[]>();
  for (const folder of folders.values()) {
    const { root, level, skill, files } = folder;
    const lent = libraryRoots.has(root) && lends(folder);
    // A library skill is named with its plugin, so a clash with a worker's own names both copies apart.
    const at = `${lent ? `plugin "${pluginOfRoot(root)}"'s ` : ""}${level}/skills/${skill}`;
    try {
      const key = lent ? `${root}\0library` : `${root}\0${level}`;
      skillsAt.set(key, [...(skillsAt.get(key) ?? []), { skill: skillFromFiles(skill, files), at, ...(lent ? { plugin: pluginOfRoot(root) } : {}) }]);
    } catch (err) {
      problems.push(`skill ${at}: ${(err as Error).message}`);
    }
  }

  const workers: WorkerManifest[] = [];
  for (const { root, file: _file, ...worker } of Object.values(fills.workers)) {
    // The reader minted this id, so it always parses.
    const { team, name } = parseDeclaredWorkerId(worker.id)!;
    const own = team === undefined ? `org/${WORKERS_LEVEL}/${name}` : `teams/${team}/${WORKERS_LEVEL}/${name}`;
    const levels = team === undefined ? ["org", own] : ["org", `teams/${team}`, own];
    // Org first, then its team, then its own folder, then the library; a name seen twice is left out, every copy named.
    const byName = new Map<string, { skill: InitialSkill; at: string; plugin?: string }[]>();
    const reached = [...levels.map((level) => `${root}\0${level}`), ...[...libraryRoots].sort().map((library) => `${library}\0library`)];
    for (const key of reached) {
      for (const found of skillsAt.get(key) ?? []) byName.set(found.skill.name, [...(byName.get(found.skill.name) ?? []), found]);
    }
    const skills: InitialSkill[] = [];
    for (const [skillName, found] of byName) {
      if (found.length === 1) skills.push(structuredClone(found[0]!.skill));
      else problems.push(`skill ${found[0]!.at}: ${duplicateSkillNameMessage(skillName, name, found.map((entry) => entry.at), found.map((entry) => entry.plugin))}`);
    }
    // The worker's own root's TEAM.md, never another root's: a team id is not unique across roots.
    const teamRecord = team === undefined ? undefined : fills.teams[teamKey(root, team)];
    // The org's library, the worker's team's, then its own folder's.
    const reach = fills.packages
      .filter((candidate) => candidate.root === root)
      .filter((candidate) => candidate.level === "org" || (candidate.level === "team" && candidate.team === team) || (candidate.level === "worker" && candidate.worker === worker.id))
      .map(({ root: _root, ...found }) => found);
    workers.push({
      ...worker,
      skills,
      // Absent rather than present-and-undefined: the factory imposes the setting from `hasOwn`.
      ...(teamRecord?.instructions === undefined ? {} : { teamInstructions: teamRecord.instructions }),
      ...(teamRecord?.name === undefined ? {} : { teamName: teamRecord.name }),
      ...(reach.length === 0 ? {} : { packages: reach }),
    });
  }

  // Anything in a worker's own folder with no `WORKER.md` beside it reaches nobody: refused, by the folder.
  const hired = new Set(workers.map((worker) => worker.id));
  const underWorkers = [
    ...[...folders.values()].map((folder) => folder.level),
    ...fills.packages.map((found) => found.path.split("/").slice(0, -2).join("/")),
    ...[...Object.values(fills.resources), ...Object.values(fills.references)].map((doc) => doc.at.split("/").slice(0, -2).join("/")),
  ];
  for (const level of new Set(underWorkers)) {
    const segments = level.split("/");
    if (segments[segments.length - 2] !== WORKERS_LEVEL) continue;
    const id = segments[0] === "teams" ? `${segments[1]}.${segments[3]}` : segments[2]!;
    if (hired.has(id)) continue;
    problems.push(
      `worker ${level}: Worker folder "${segments[segments.length - 1]}" has no WORKER.md. A worker folder describes a worker, and every worker is a WORKER.md.`,
    );
  }

  // Both folders mint into one namespace: a basename in both at one level is two spellings of one document.
  for (const reference of Object.values(fills.references)) {
    if (!Object.hasOwn(fills.resources, reference.ref)) continue;
    const sibling = siblingFolderPath(reference.at, REFERENCES_FOLDER, RESOURCES_FOLDER);
    problems.push(
      `reference ${reference.at}: "${reference.at}" and "${sibling}" both claim the ref "${reference.ref}". A references/ file ` +
        `and a resources/ file at one level are two spellings of one document, and they do not behave the same — a reference is ` +
        `read from its file and nothing can write it, while a resource seeds stored state that then becomes the source. Keep one.`,
    );
  }

  // Kits' and plugins' lines, drawn after each worker's own instructions under the slot it declares.
  const slotted = withInstructionSlots(workers, fills.instructionFills ?? [], problems);

  if (problems.length > 0) {
    throw new Error(`the workforce folder did not load:\n${problems.map((problem) => `  - ${problem}`).join("\n")}`);
  }
  const record = ({ root: _root, at: _at, ...doc }: DocumentEntry): ResourceDoc => doc;
  return {
    workers: slotted,
    teams: Object.values(fills.teams).map(({ root: _root, ...team }) => team),
    documents: Object.values(fills.resources).map(record),
    references: Object.values(fills.references).map(record),
  };
}
