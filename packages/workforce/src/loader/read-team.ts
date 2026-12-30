/**
 * The team convention's reader: one `teams/<team>/TEAM.md` into a neutral
 * record, holding what a team is (`description`, required) and what every
 * worker on it is told (the Markdown body). It builds no flow, declares no
 * worker and mints no address: a team is not a worker.
 *
 * A reader that throws fails the install, naming the file. A team with no
 * file is simply absent: having no team file is the common case.
 */

import type { SlotFile } from "@flow-state-dev/core";
import { parseFrontmatterYaml, splitFrontmatter } from "@flow-state-dev/orchestration/internal";
import { TEAM_MD, refusedTeamDeclarationMessage, type TeamManifest } from "../manifest";
import { placeOf } from "./tree-path";

/** A team as the slot holds it: its manifest, and the root its `TEAM.md` was found in. */
export type TeamEntry = TeamManifest & { readonly root: string };

/**
 * The slot key of `team`'s `TEAM.md` in `root`. Keyed by both, so a `TEAM.md`
 * in one root never stands in for another root's: a worker is told only what
 * its own root's file says.
 */
export const teamKey = (root: string, team: string): string => `${root}\0${team}`;

/**
 * Read one `TEAM.md` into its team, keyed by its root and the team's folder name.
 *
 * @throws When the file has no frontmatter or `description`, or declares a
 *   key the framework derives or imposes.
 */
export function readTeam(file: SlotFile): Record<string, TeamEntry> {
  const { root, team: teamId } = placeOf(file) as { root: string; team: string };
  const loaded = parseTeamMd(file.text, teamId);
  const refused = refusedTeamDeclarationMessage(loaded.declared);
  if (refused !== undefined) throw new Error(`${TEAM_MD} in "${teamId}/" ${refused}`);
  return {
    [teamKey(root, teamId)]: {
      id: teamId,
      description: loaded.declared["description"] as string,
      ...(typeof loaded.declared["name"] === "string" ? { name: loaded.declared["name"] } : {}),
      declared: loaded.declared,
      // ABSENT, not `""`, when the body is whitespace: an empty layer would be
      // a value every worker flow's schema could see.
      ...(loaded.body.trim().length > 0 ? { instructions: loaded.body } : {}),
      root,
    },
  };
}

/**
 * Parse a `TEAM.md` into its declared settings and its body. Shares the
 * `WORKER.md`/`SKILL.md` frontmatter dialect deliberately: these are the
 * convention files an author writes by hand, and a second dialect would mean
 * learning one teaches the wrong thing about the other.
 *
 * `description` is required — the dialect's rule, not a consumer's — and
 * everything else is carried verbatim. The keys the framework derives or
 * imposes are refused by the caller, which reports that as its own condition.
 *
 * Throws when the file cannot produce a record; the caller turns that into an
 * `errors` entry keyed by the file's path.
 */
function parseTeamMd(
  text: string,
  teamId: string,
): { declared: Record<string, unknown>; body: string } {
  const { yaml, body } = splitFrontmatter(text);
  if (yaml.trim().length === 0) {
    throw new Error(
      `${TEAM_MD} in "${teamId}/" has no frontmatter — a team file needs at least a \`description\``,
    );
  }

  const declared = parseFrontmatterYaml(yaml);
  const description = declared["description"];
  if (typeof description !== "string" || description.trim().length === 0) {
    throw new Error(`${TEAM_MD} in "${teamId}/" must declare a non-empty \`description\``);
  }
  const name = declared["name"];
  if (name !== undefined && (typeof name !== "string" || name.trim().length === 0)) {
    throw new Error(`${TEAM_MD} in "${teamId}/" declares a \`name\` that is not a non-empty string`);
  }

  return { declared, body };
}
