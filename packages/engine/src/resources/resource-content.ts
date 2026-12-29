// FIX-367.
/**
 * A resource's content, text or a file: its one writer and its one reader.
 *
 * Text is stored in the `ContentStore` as it always was. A file's bytes go to
 * the blob store, owned by the resource's exact storage address, and a one-line
 * marked reference goes where the text would be, so listing a hundred pictures
 * loads none of them. Every write, delete and read of resource content passes
 * through here: the writer alone adds and removes files, and the reader never
 * shows a reference as text.
 *
 * A session id can be used again after a delete. The file's owner and its
 * reference both carry the session's incarnation token. A run of the deleted
 * session is refused a write or a delete, and a save already under way when the
 * session went is never read in the next one. Content shared with
 * child sessions lives at the lineage address and carries none.
 */
import type { ResourceFileInfo } from "@flow-state-dev/core/internal";
import type { ResourceFile } from "@flow-state-dev/core/types";
import { ATTACHMENT_LIMITS, isBlobId, normalizeMediaType } from "@flow-state-dev/core/attachments";
import { putOwned } from "../blobs/attachments";
import { requireKeptFiles, type HostDiskState } from "../blobs/host-disk";
import { cleanFilename, newBlobId } from "../blobs/shared";
import type { BlobUploader } from "../blobs/types";
import { FlowError } from "../errors/flow-error";
import type { ContentStore, StorageScopeType, StoreRegistry } from "../stores/types";
import { isJsonObject } from "../utils/json-helpers";
import { ownKeyRecord } from "./own-key-record";

/** Where one resource's content is stored, as the content path resolved it. */
export type ContentAddress = {
  scopeType: StorageScopeType;
  scopeId: string;
  key: string;
  /** The session's `incarnationToken`, for content at a session's own address. Ignored at every other scope. */
  incarnation?: string;
};

/** A stored reference: the file, its blob, and the session incarnation that saved it. */
type FileReference = ResourceFileInfo & { blob: string; incarnation?: string };

type ContentStores = Pick<StoreRegistry, "content" | "blobs">;

/** What the writer needs too: the session's record, to refuse a run of a deleted one. */
type WriterStores = ContentStores & Pick<StoreRegistry, "session">;

/** What a stored reference starts with. Text in this form is refused ({@link resourceContentWriter}). */
const REFERENCE_MARK = "fsd-file:";

function parseReference(raw: string | undefined): FileReference | undefined {
  if (raw === undefined || !raw.startsWith(REFERENCE_MARK)) return undefined;
  let value: unknown;
  try {
    value = JSON.parse(raw.slice(REFERENCE_MARK.length));
  } catch {
    return undefined;
  }
  if (!isJsonObject(value)) return undefined;
  const { blob, mediaType, filename, size, incarnation } = value;
  if (typeof blob !== "string" || !isBlobId(blob) || typeof mediaType !== "string" || typeof size !== "number") return undefined;
  return {
    blob,
    mediaType,
    size,
    ...(typeof filename === "string" ? { filename } : {}),
    ...(typeof incarnation === "string" ? { incarnation } : {})
  };
}

/** The file a stored content row names, or `undefined` for text and for no row. */
export function contentFileOf(raw: string | undefined): ResourceFileInfo | undefined {
  const reference = parseReference(raw);
  if (reference === undefined) return undefined;
  const { mediaType, filename, size } = reference;
  return { mediaType, ...(filename !== undefined ? { filename } : {}), size };
}

/** The text a stored content row holds, or `undefined` for a file and for no row. */
export function contentTextOf(raw: string | undefined): string | undefined {
  return parseReference(raw) === undefined ? raw : undefined;
}

/** Stored content rows, as the text each holds and the file each names. */
export function splitStoredContent(stored: Record<string, string>): { content: Record<string, string>; files: Record<string, ResourceFileInfo> } {
  const content = ownKeyRecord<string>();
  const files = ownKeyRecord<ResourceFileInfo>();
  for (const [key, raw] of Object.entries(stored)) {
    const file = contentFileOf(raw);
    if (file === undefined) content[key] = raw;
    else files[key] = file;
  }
  return { content, files };
}

/** {@link contentFileOf} as one line of text, for a debug view or a log that shows content as text. */
export function describeContentFile(file: ResourceFileInfo): string {
  return `[file${file.filename !== undefined ? ` ${file.filename}` : ""}, ${file.mediaType}, ${file.size} bytes]`;
}

/** The owner of an address's files, whichever incarnation of the session saved them. */
function addressOwner({ scopeType, scopeId, key }: ContentAddress): string {
  return `resource:${scopeType}|${encodeURIComponent(scopeId)}|${encodeURIComponent(key)}`;
}

function ownerOf(address: ContentAddress): string {
  const incarnation = address.scopeType === "session" ? address.incarnation : undefined;
  return incarnation === undefined ? addressOwner(address) : `${addressOwner(address)}|${incarnation}`;
}

/**
 * The content store as one session reads it: rows as stored, less a reference
 * another incarnation of the session saved. Those read as no content. Rows
 * at other scopes pass through.
 */
export function contentForIncarnation(
  content: ContentStore,
  incarnation: () => string | undefined
): Pick<ContentStore, "get" | "getAll" | "getByPrefix"> {
  const current = (scopeType: StorageScopeType, raw: string): boolean => {
    const reference = scopeType === "session" ? parseReference(raw) : undefined;
    return reference === undefined || reference.incarnation === incarnation();
  };
  const kept = (scopeType: StorageScopeType, stored: Record<string, string>) => {
    const out = ownKeyRecord<string>();
    for (const [key, raw] of Object.entries(stored)) if (current(scopeType, raw)) out[key] = raw;
    return out;
  };
  return {
    get: async (scopeType, scopeId, key) => {
      const raw = await content.get(scopeType, scopeId, key);
      return raw !== undefined && current(scopeType, raw) ? raw : undefined;
    },
    getAll: async (scopeType, scopeId) => kept(scopeType, await content.getAll(scopeType, scopeId)),
    getByPrefix: async (scopeType, scopeId, prefix) => kept(scopeType, await content.getByPrefix(scopeType, scopeId, prefix))
  };
}

/** How often a read starts over when a new save replaces the file under it. */
const READ_ATTEMPTS = 3;

/**
 * The file saved at `address` now, read from the stores, or `undefined` when
 * the content is text, or there is none, or its file is not this address's own.
 */
export async function readContentFile(stores: ContentStores, address: ContentAddress): Promise<ResourceFile | undefined> {
  const stored = contentForIncarnation(stores.content, () => address.incarnation);
  for (let attempt = 0; attempt < READ_ATTEMPTS; attempt += 1) {
    const reference = parseReference(await stored.get(address.scopeType, address.scopeId, address.key));
    if (reference === undefined) return undefined;
    const found = await stores.blobs?.read(reference.blob);
    // Gone: a save that landed since the reference was read dropped it. Read again.
    if (found === undefined) continue;
    if (found.record.owner !== ownerOf(address)) return undefined;
    return {
      bytes: found.bytes,
      mediaType: reference.mediaType,
      ...(reference.filename !== undefined ? { filename: reference.filename } : {})
    };
  }
  return undefined;
}

/** A media type an HTTP answer can carry: `type/subtype`, already normalized. */
const MEDIA_TYPE = /^[a-z0-9!#$&^_.+-]+\/[a-z0-9!#$&^_.+-]+$/;

/** The one writer of resource content. */
export type ResourceContentWriter = {
  /**
   * Replace the content with text. Resolves to the stored row.
   *
   * @throws `FlowError` `resource_content_reserved` when the text has the form of a stored file's reference.
   */
  writeText(address: ContentAddress, text: string): Promise<string>;
  /**
   * Replace the content with a file. Resolves to the stored row.
   *
   * @throws `FlowError` `attachments_not_configured` with no blob store, `attachments_unavailable` on a host
   *   that loses its disk, `resource_file_too_large`, or `resource_file_type_invalid`.
   */
  writeFile(address: ContentAddress, file: ResourceFile, uploader: BlobUploader): Promise<string>;
  /** Delete the content, and every file saved at this address. */
  delete(address: ContentAddress): Promise<void>;
  /** Delete all content of a session, and its files. `keys` names its other entries, whose files may have no reference. */
  deleteSession(sessionKey: string, incarnation: string | undefined, keys: Iterable<string>): Promise<void>;
  /**
   * Drop the files a session born as `incarnation` finds from the ones before
   * it. Run after its record is written: a reference that carries another
   * token is then certainly a dead session's, saved after its delete.
   */
  dropEarlierSessionFiles(sessionKey: string, incarnation: string): Promise<void>;
};

/** Files dropped at once when a whole session goes. */
const DROP_BATCH = 16;

/** The writer over `stores`. `hostDisk` is the host's disk state, where a host declares one. */
export function resourceContentWriter(stores: WriterStores, hostDisk?: HostDiskState): ResourceContentWriter {
  const { content, blobs } = stores;
  /** Delete the file a replaced or deleted row named, when it is this address's own. */
  const dropFile = async (address: ContentAddress, raw: string | undefined): Promise<void> => {
    const reference = parseReference(raw);
    if (reference === undefined || blobs === undefined) return;
    const owner = (await blobs.head(reference.blob))?.owner;
    const own = addressOwner(address);
    if (owner === own || owner?.startsWith(`${own}|`) === true) await blobs.delete(reference.blob);
  };
  /**
   * The content stored at `address` now, read before it is replaced or deleted.
   * Refuses a session that is deleted, or deleted and born again: what is
   * stored there is then another session's.
   */
  const readPrior = async ({ scopeType, scopeId, key, incarnation }: ContentAddress): Promise<string | undefined> => {
    if (scopeType === "session") {
      const session = await stores.session.get(scopeId);
      if (session === undefined || session.incarnationToken !== incarnation) {
        throw new FlowError(`The session that held "${key}" was deleted, so its content can't be changed.`, { code: "session_not_found", retryable: false });
      }
    }
    return blobs === undefined ? undefined : content.get(scopeType, scopeId, key);
  };
  /**
   * Store `raw`, then drop the file it replaces. With no blob store there is
   * none. The save stands when that drop fails: `delete` takes the file later.
   */
  const replace = async (address: ContentAddress, raw: string, prior: string | undefined): Promise<string> => {
    await content.set(address.scopeType, address.scopeId, address.key, raw);
    await dropFile(address, prior).catch(() => undefined);
    return raw;
  };

  return {
    writeText: async (address, text) => {
      if (parseReference(text) !== undefined) {
        throw new FlowError(`Content for "${address.key}" has the form of a stored file's reference. Save the file with writeFile.`, {
          code: "resource_content_reserved",
          retryable: false
        });
      }
      return replace(address, text, await readPrior(address));
    },
    writeFile: async (address, file, uploader) => {
      const store = requireKeptFiles(blobs, hostDisk);
      const size = file.bytes.byteLength;
      if (size > ATTACHMENT_LIMITS.maxFileBytes) {
        throw new FlowError(`The file for "${address.key}" is ${size} bytes, over the ${ATTACHMENT_LIMITS.maxFileBytes}-byte limit.`, {
          code: "resource_file_too_large",
          retryable: false
        });
      }
      const mediaType = normalizeMediaType(file.mediaType);
      if (!MEDIA_TYPE.test(mediaType)) {
        throw new FlowError(`"${file.mediaType}" is not a media type, so the file for "${address.key}" can't be saved.`, {
          code: "resource_file_type_invalid",
          retryable: false
        });
      }
      const filename = cleanFilename(file.filename);
      const name = filename !== undefined ? { filename } : {};
      const incarnation = address.scopeType === "session" ? address.incarnation : undefined;
      // The bytes, then the reference, then the old file: a crash between two
      // leaves a file no reference names, never a reference to no file.
      const [blob] = await putOwned(store, [{ bytes: file.bytes, mediaType, ...name, uploader }], {
        owner: ownerOf(address),
        send: newBlobId()
      });
      const reference: FileReference = { blob: blob!, mediaType, ...name, size, ...(incarnation !== undefined ? { incarnation } : {}) };
      // After the bytes, which can take long. A save refused here keeps none of them.
      const prior = await readPrior(address).catch(async (error: unknown) => {
        await store.delete(reference.blob).catch(() => undefined);
        throw error;
      });
      return replace(address, REFERENCE_MARK + JSON.stringify(reference), prior);
    },
    delete: async (address) => {
      const { scopeType, scopeId, key } = address;
      const prior = await readPrior(address);
      // The file the content names, and any a crash or two saves at once left
      // unnamed. The content last: while it names the file, a later delete finds it.
      await dropFile(address, prior);
      await blobs?.deleteOwner(ownerOf(address));
      await content.delete(scopeType, scopeId, key);
    },
    deleteSession: async (sessionKey, incarnation, keys) => {
      if (blobs !== undefined) {
        const stored = await content.getAll("session", sessionKey);
        const all = [...new Set([...Object.keys(stored), ...keys])];
        for (let start = 0; start < all.length; start += DROP_BATCH) {
          await Promise.all(
            all.slice(start, start + DROP_BATCH).map(async (key) => {
              const address: ContentAddress = { scopeType: "session", scopeId: sessionKey, key, incarnation };
              await dropFile(address, stored[key]);
              await blobs.deleteOwner(ownerOf(address));
            })
          );
        }
      }
      // The rows last: they name the files, so a delete that failed above can run again.
      await content.deleteAll("session", sessionKey);
    },
    dropEarlierSessionFiles: async (sessionKey, incarnation) => {
      if (blobs === undefined) return;
      for (const [key, raw] of Object.entries(await content.getAll("session", sessionKey))) {
        if (parseReference(raw)?.incarnation === incarnation) continue;
        await dropFile({ scopeType: "session", scopeId: sessionKey, key }, raw);
      }
    }
  };
}

/**
 * A user's or an org's stored content outside a run, for a migration or a clean-up script: read
 * one, or delete one with the files saved at it. `get` answers a file as one
 * line that names it, such as `[file shot.png, image/png, 2048 bytes]`. Use it
 * in place of `stores.content`, whose `delete` leaves a file's bytes stored. A session's
 * content goes with its session, through the session's own delete.
 *
 * ```ts
 * await clearShadowedReferences({ references, orgId, content: resourceContentOf(stores), installedOn });
 * ```
 */
export function resourceContentOf(stores: WriterStores): {
  get(scopeType: "user" | "org", scopeId: string, resourceKey: string): Promise<string | undefined>;
  delete(scopeType: "user" | "org", scopeId: string, resourceKey: string): Promise<void>;
} {
  const writer = resourceContentWriter(stores);
  return {
    get: async (scopeType, scopeId, key) => {
      const raw = await stores.content.get(scopeType, scopeId, key);
      const file = contentFileOf(raw);
      return file === undefined ? raw : describeContentFile(file);
    },
    delete: (scopeType, scopeId, key) => writer.delete({ scopeType, scopeId, key })
  };
}
