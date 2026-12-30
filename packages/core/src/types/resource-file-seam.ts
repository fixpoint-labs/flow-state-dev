// FIX-367.
/**
 * The resource file seam: how a framework package that shows a resource's
 * content (the content tools, the workspace projection) tells a file from text,
 * and names its kind, without loading its bytes. Framework-facing, on
 * `core/internal` only: `readContent()` answers `null` for a file, and a block
 * that wants the bytes calls `readFile()`.
 */

/** The slot under which the engine's resource refs answer what file their content is. */
export const RESOURCE_FILE_SEAM: unique symbol = Symbol.for("@flow-state-dev/resource-file-seam");

/** A file's kind, name and size in bytes, without its bytes. */
export type ResourceFileInfo = { mediaType: string; filename?: string; size: number };

/** The file `ref`'s content is, or `undefined` when it is text, there is none, or the ref can't hold a file. */
export function resourceFileInfo(ref: object): ResourceFileInfo | undefined {
  return (ref as { readonly [RESOURCE_FILE_SEAM]?: () => ResourceFileInfo | undefined })[RESOURCE_FILE_SEAM]?.();
}
