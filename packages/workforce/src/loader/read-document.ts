/**
 * The documents convention's readers: one `<name>.md` in a `resources/` or a
 * `references/` folder into a neutral record.
 *
 * Either folder may sit at the org level, a team's, or a worker's own folder
 * under either. Frontmatter is settings and the Markdown body is the document,
 * the same bargain `WORKER.md` makes. Everything the convention does not derive
 * is carried verbatim; everything it *does* derive is refused by name, because
 * a derived field a file can overwrite was never derived.
 *
 * What differs between the two folders: a `resources/` document's body becomes
 * a stored row that then evolves; a `references/` document's file stays the
 * source, so its record carries the file's text as the walk read it
 * ({@link ResourceDoc.text}) and refuses a wider set of declarations. A
 * reference a plugin reads through its `workingRoot` (a file kept for other
 * tools, an `AGENTS.md`) with no frontmatter is read under a default
 * description, "The <name> reference"; any other document still needs one,
 * so a hand-written file that lost its frontmatter fails, naming the file.
 *
 * A `.ts` beside the Markdown in `resources/` is a resource module, `fsdev
 * gen`'s. A reader that throws fails the install, naming the file.
 */

import type { SlotFile } from "@flow-state-dev/core";
import { parseFrontmatterYaml, splitFrontmatter } from "@flow-state-dev/orchestration/internal";
import { refusedDeclarationMessage, refusedReferenceDeclarationMessage, type ResourceDoc } from "../manifest";
import { DOCUMENT_EXTENSION, mintResourceRef } from "./resource-convention";
import { placeOf } from "./tree-path";

/** A document as the slot holds it: its record, the root its file was found in, and its path in the tree. */
export type DocumentEntry = ResourceDoc & { readonly root: string; readonly at: string };

/** Read one `resources/<name>.md` into its document, keyed by its ref. */
export const readResource = (file: SlotFile): Record<string, DocumentEntry> => readDocument(file, refusedDeclarationMessage, false);

/** Read one `references/<name>.md` into its reference, keyed by its ref, carrying the file's text. */
export const readReference = (file: SlotFile): Record<string, DocumentEntry> =>
  readDocument(file, refusedReferenceDeclarationMessage, true, file.workingRoot !== undefined);

/**
 * The reader both folders are, parameterized by the declaration refusal the
 * folder imposes, whether the record carries its file's text, and whether a
 * file with no frontmatter is read under the default description.
 *
 * @throws When a name breaks the segment rules, the file has no frontmatter or
 *   `description`, or it declares what the convention derives.
 */
function readDocument(
  file: SlotFile,
  refuseDeclaration: (declared: Record<string, unknown>) => string | undefined,
  carriesText: boolean,
  defaultDescription = false,
): Record<string, DocumentEntry> {
  const place = placeOf(file);
  const fileName = place.rest[place.rest.length - 1]!;
  // Identity first: a document whose segments break the rules has no ref.
  const ref = mintResourceRef(place.team, place.worker, fileName.slice(0, -DOCUMENT_EXTENSION.length));
  const { declared, body } = parseResourceMd(file.text, fileName, defaultDescription);
  const refused = refuseDeclaration(declared);
  if (refused !== undefined) throw new Error(`"${fileName}" ${refused}`);
  return { [ref]: { ref, declared, body, ...(carriesText ? { text: file.text } : {}), root: place.root, at: place.at } };
}

/**
 * Parse a document file into its declared settings and its body. Shares the
 * `WORKER.md`/`SKILL.md` frontmatter dialect deliberately: these are the
 * convention files an author writes by hand, and a second dialect would mean
 * learning one teaches the wrong thing about the others.
 *
 * `description` is required and everything else is carried verbatim. The
 * settings the convention derives are refused by the caller, which reports them
 * as their own condition. With `defaultDescription`, a file with no frontmatter
 * is its body under the description "The <name> reference".
 */
function parseResourceMd(
  text: string,
  fileName: string,
  defaultDescription: boolean,
): { declared: Record<string, unknown>; body: string } {
  const { yaml, body } = splitFrontmatter(text);
  if (yaml.trim().length === 0 && defaultDescription) {
    return { declared: { description: `The ${fileName.slice(0, -DOCUMENT_EXTENSION.length)} reference` }, body };
  }
  if (yaml.trim().length === 0) {
    throw new Error(
      `"${fileName}" has no frontmatter — a resource file needs at least a \`description\``,
    );
  }

  const declared = parseFrontmatterYaml(yaml);
  const description = declared["description"];
  if (typeof description !== "string" || description.trim().length === 0) {
    throw new Error(`"${fileName}" must declare a non-empty \`description\``);
  }

  return { declared, body };
}
