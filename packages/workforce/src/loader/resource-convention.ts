/**
 * Where a resource lives, and what names it.
 *
 * The convention covers two folders — `resources/` and `references/` — read by
 * two doors: the Markdown readers in `read-document.ts`, and the module walk
 * in `../codegen` that finds the TypeScript beside it. They are
 * separate readers on purpose — one reader holding two conventions is the
 * mega-loader the shared walk primitives exist to prevent — but they are not
 * allowed to disagree about **which folders the convention covers** or **what a
 * file in one is called**.
 *
 * So the folder names, the document extension and the ref rule live here, once.
 * Two spellings of one ref is how a module and a document silently overwrite
 * each other, and the check that refuses a basename claimed by both can only
 * refuse what both sides minted the same way. Where the folders are — the walk
 * both doors ride, and the list of places `fsdev gen` prints — lives beside
 * this in `resource-walk.ts`.
 *
 * **Both folders mint into ONE namespace.** `references/handbook.md` and
 * `resources/handbook.md` at the same level are two spellings of the ref
 * `handbook`, which is why the collision is refused rather than resolved: the
 * two behave differently — one is read from the file and sealed, the other
 * seeds a row and then evolves — so whichever won would be a coin flip an
 * author never sees.
 *
 * Pure: no `node:fs`. It ships behind `./loader` because that is where its
 * callers are, not because it touches a disk.
 */

import { validateSegment } from "./segments";

/** The folder a resource sits in, at any level of the tree. */
export const RESOURCES_FOLDER = "resources";

/**
 * The folder a REFERENCE sits in, at the same levels {@link RESOURCES_FOLDER} sits
 * at and minted by the same {@link mintResourceRef}.
 *
 * A reference is a read path, not a second kind of resource: its body is read
 * from the file rather than from a stored row, and no write path reaches it.
 * The folder is what carries that — a file does not opt in, and cannot opt out.
 * What "no write path" covers exactly, and the one thing it does not, is in
 * `../references-from-docs`.
 */
export const REFERENCES_FOLDER = "references";

/**
 * Both folders, in the order a collision refusal lists them.
 *
 * Read from here by every walk, never spelled as a literal, for the reason the
 * ref rule lives here: a door that knows one folder and not the other is a folder
 * an author writes into and nothing reads.
 */
export const DOCUMENT_FOLDERS = [RESOURCES_FOLDER, REFERENCES_FOLDER] as const;

/** One of {@link DOCUMENT_FOLDERS}. */
export type DocumentFolder = (typeof DOCUMENT_FOLDERS)[number];

/**
 * The same path with its folder segment swapped for the other folder's.
 *
 * "This path's sibling in the other folder" is a derived fact about the
 * convention, so it belongs here with the folder names rather than being worked
 * out at each call site — which is where it was, twice, in two directions: the
 * module walk sliced a trailing `resources` off and concatenated, and the
 * roster join did a separator-aware replace. The slice was the fragile half. It
 * assumed the path ended in exactly the folder with nothing after it, which held
 * only because of how its callers happened to build the string.
 *
 * Swaps the LAST occurrence, because a path may legitimately contain the folder
 * name higher up — a team called `references` is a legal team.
 *
 * @param at The path, in whatever separator its caller uses.
 * @param from The folder `at` sits in.
 * @param to The folder to address instead.
 * @param sep The separator `at` is written with. Slash for the loader's
 *   root-relative paths, `path.sep` for an absolute one.
 * @returns The sibling path, or `at` unchanged when it holds no `from` segment.
 */
export function siblingFolderPath(
  at: string,
  from: DocumentFolder,
  to: DocumentFolder,
  sep = "/",
): string {
  const segments = at.split(sep);
  // Last, not first: only the trailing one is the folder this path sits in.
  const folderAt = segments.lastIndexOf(from);
  if (folderAt === -1) return at;
  segments[folderAt] = to;
  return segments.join(sep);
}

/** The level a worker's folder sits in, under `org/` and under every team. */
export const WORKERS_LEVEL = "workers";

/** The folder packages sit in, at every level. */
export const PACKAGES_FOLDER = "packages";

/** The extension a document is written in. Anything else is not a document. */
export const DOCUMENT_EXTENSION = ".md";

/**
 * Mint a resource's whole identity from where it sits. Four forms, one per
 * place a `resources/` folder can be:
 *
 * - `"<name>"` — the org level
 * - `"teams/<teamId>/<name>"` — a team's
 * - `"workers/<workerName>/<name>"` — an org worker's, dropping `org/` exactly
 *   as an org document's ref does
 * - `"teams/<teamId>/workers/<workerName>/<name>"` — a team worker's
 *
 * The one place this string is built, for a document and for a module alike.
 * Both optional parameters are read rather than overloaded, because the four
 * combinations ARE the four refs: a call site passes what it has and never
 * picks between shapes.
 *
 * Qualified by the folders above it so two teams — and two workers in one team —
 * can each have a `handbook` without coordinating names, and **path-joined, not
 * dot-joined**: the atlas fixes this key as a path, so a dotted ref would put
 * the same logical document at a different org storage row from anything else
 * following the atlas. The worker id's reason for dot-joining does not carry
 * across — a worker id becomes its flow copy's id and a slashed one fails to
 * route, while a resource ref is a storage-key namespace and never routes.
 *
 * A `workers/` first segment cannot be confused with a `teams/` one or with a
 * single-segment org name: the segment rules admit neither `/` nor `.`, so no
 * legal document, team or worker name is ever the string `teams` followed by a
 * separator.
 *
 * The `Document` label on the final segment is the file's, whichever door read
 * it: a module's basename is a resource ref exactly as a document's is, and a
 * name one door accepted while the other refused would be a thing that can be
 * generated and never addressed, or the reverse.
 *
 * Throws when a segment breaks the rules, naming the rule.
 */
export function mintResourceRef(
  teamId: string | undefined,
  workerName: string | undefined,
  name: string,
): string {
  // Identity first, and validated outermost-in, so the message names the
  // segment highest in the tree when more than one is unusable.
  const prefix: string[] = [];
  if (teamId !== undefined) {
    validateSegment(teamId, "Team");
    prefix.push("teams", teamId);
  }
  if (workerName !== undefined) {
    validateSegment(workerName, "Worker");
    prefix.push(WORKERS_LEVEL, workerName);
  }
  validateSegment(name, "Document");
  return [...prefix, name].join("/");
}
