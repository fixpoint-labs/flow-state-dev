/**
 * The package convention's reader: one `packages/<name>/PACKAGE.md` into a
 * neutral record.
 *
 * A `packages/` folder may sit at three levels: the org's (`org/packages/`), a
 * team's (`teams/<team>/packages/`), and one worker's own
 * (`teams/<team>/workers/<worker>/packages/`, or `org/workers/<worker>/packages/`
 * for an org worker). Where it sits is who it is for, and the record says so;
 * which worker HOLDS which package is decided at the hire, from the record's
 * level and the worker's `packages:` line.
 *
 * Reads the text and nothing else. A package's blocks are code, found by
 * `fsdev gen`; the text itself is parsed by `readPackage`. A reader that
 * throws fails the install, naming the file.
 */

import type { SlotFile } from "@flow-state-dev/core";
import { PACKAGE_MD, type PackageManifest } from "../manifest";
import { readPackage } from "../package-text";
import { PACKAGES_FOLDER } from "./resource-convention";
import { validateSegment } from "./segments";
import { placeOf } from "./tree-path";

/** A package as the slot holds it: its record, and the root its file was found in. */
export type PackageEntry = PackageManifest & { readonly root: string };

/**
 * Read one `PACKAGE.md` into its package.
 *
 * @throws When a folder name breaks the segment rules, or the file does not
 *   parse as a package.
 */
export function readPackageFile(file: SlotFile): PackageEntry {
  const place = placeOf(file);
  const name = place.rest[1]!;
  const at = `${place.level}/${PACKAGES_FOLDER}/${name}`;
  if (place.team !== undefined) validateSegment(place.team, "Team");
  if (place.worker !== undefined) validateSegment(place.worker, "Worker");
  validateSegment(name, "Package");
  const read = readPackage(file.text);
  if ("refusal" in read) throw new Error(`${PACKAGE_MD} in "${at}/" ${read.refusal}`);
  const owner: Pick<PackageManifest, "level" | "team" | "worker"> =
    place.worker !== undefined
      ? { level: "worker", ...(place.team !== undefined ? { team: place.team } : {}), worker: place.team === undefined ? place.worker : `${place.team}.${place.worker}` }
      : place.team !== undefined
        ? { level: "team", team: place.team }
        : { level: "org" };
  return {
    name,
    path: at,
    ...owner,
    description: read.description,
    ...(read.body.trim().length > 0 ? { instructions: read.body } : {}),
    root: place.root,
  };
}
