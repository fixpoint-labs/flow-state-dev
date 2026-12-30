/**
 * The engine's attachment operations over a blob store: who owns a file,
 * claiming the files a message names, and the one resolver that turns a
 * reference into bytes.
 *
 * **The resolver is the only reader of an attachment's bytes.** Every
 * model-message build and every harness given a file calls
 * {@link resolveAttachment}; nothing else decodes `FileContent.data` or parses
 * the reference by hand (`test/blobs/one-resolver.test.ts` holds that). A file
 * that is a resource's content has its own owner and its own one reader
 * (`resources/resource-content.ts`).
 */
import type { FileContent } from "@flow-state-dev/core/items";
import { ATTACHMENT_LIMITS, normalizeMediaType, parseBlobRef, toBlobRef } from "@flow-state-dev/core/attachments";
import { uint8ArrayToBase64 } from "../streaming/binary";
import { isPdfTextBlobId, pdfTextBlobId } from "./pdf-text";
import { newBlobId, uploadedBy } from "./shared";
import type { BlobRecord, BlobStore, BlobUploader } from "./types";

/** The owner key for a session's files: its namespaced storage key, so the tenant is part of it. */
export function sessionBlobOwner(sessionStorageKey: string): string {
  return `session:${sessionStorageKey}`;
}

// FIX-2522; epic FIX-2516 ER-7.
/**
 * The owner key for a user's own scope's files, kept by the flow instance
 * `flowId`: what a board kept at their user scope (a conversation's task
 * board) holds as a task's brief. Keyed by the tenant, the user and their
 * organization, so no other user, org or tenant reads it. Any of the user's
 * runs reads it, in any flow, as the board itself crosses flows; the keeping
 * flow is named only so the read route checks the caller under that flow's
 * sign-in ({@link userBlobKeeper}).
 */
export function userBlobOwner(tenantId: string | undefined, user: BlobUploader, flowId: string): string {
  return `user:${encodeURIComponent(flowId)}|${userScopeKey(tenantId, user)}`;
}

/**
 * The flow instance that kept a file in `user`'s own scope, in `tenantId`'s
 * namespace, when `owner` is such a key ({@link userBlobOwner}); `undefined`
 * for any other owner, another user's, or another tenant's.
 */
export function userBlobKeeper(owner: string, tenantId: string | undefined, user: BlobUploader): string | undefined {
  if (!owner.startsWith("user:")) return undefined;
  const bar = owner.indexOf("|");
  if (bar < 0 || owner.slice(bar + 1) !== userScopeKey(tenantId, user)) return undefined;
  return decodeURIComponent(owner.slice("user:".length, bar));
}

/** The tenant, organization and user, each encoded, so no segment can pass for another. */
function userScopeKey(tenantId: string | undefined, user: BlobUploader): string {
  const tenant = tenantId !== undefined && tenantId.length > 0 ? `${encodeURIComponent(tenantId)}:` : "";
  return `${tenant}${encodeURIComponent(user.orgId)}:${encodeURIComponent(user.userId)}`;
}

/** The session storage key a session owner names, or `undefined` for any other owner. */
export function sessionKeyOfBlobOwner(owner: string): string | undefined {
  return owner.startsWith("session:") ? owner.slice("session:".length) : undefined;
}

/** Why a message's attachments were refused. Nothing was claimed. */
export type AttachmentRefusal = {
  /** `invalid`: not a stored file's reference, or named as another type than the one it was uploaded as · `not-found`: no such upload of the caller's · `owned-elsewhere`: the caller's upload, already sent with another conversation. */
  reason: "invalid" | "not-found" | "owned-elsewhere";
  /** The attachment, by its position in the list. */
  index: number;
};

/**
 * Claim every attachment a message names into `owner`, for the uploader who
 * holds them, on behalf of one `send`. All or nothing: on a refusal, this
 * send's claims are released and the refusal names the first file refused.
 *
 * Returns the ids this send now relies on, those `owner` already held
 * included, so the caller can {@link confirmAttachments} them once the send is
 * admitted or {@link releaseAttachments} them if it is refused. A refusal
 * hands back only what no other send relies on.
 */
export async function claimAttachments(
  blobs: BlobStore,
  attachments: ReadonlyArray<FileContent>,
  claim: { uploader: BlobUploader; owner: string; send: string }
): Promise<{ held: string[] } | { refused: AttachmentRefusal }> {
  const ids: string[] = [];
  for (const [index, attachment] of attachments.entries()) {
    const id = parseBlobRef(attachment.data);
    // A PDF's stored text is no upload: named on its own it would skip the text cap.
    if (id === undefined || isPdfTextBlobId(id)) return { refused: { reason: "invalid", index } };
    ids.push(id);
  }
  // A file names the type it was uploaded as, so the limits counted on the
  // message's types are the limits on the stored files. Only the uploader's
  // own file is compared; anyone else's is refused by the claim as not found.
  // A PDF's extracted text (FIX-2520 D1) is claimed with it, into the same
  // owner, so it is read where the PDF is and deleted with it. A PDF stored
  // before texts were kept has none; its text is extracted at the send.
  const claims: Array<{ id: string; index: number }> = [];
  for (const [index, id] of ids.entries()) {
    const record = await blobs.head(id);
    if (
      record !== undefined &&
      uploadedBy(record, claim.uploader) &&
      normalizeMediaType(record.mediaType) !== normalizeMediaType(attachments[index]!.mediaType)
    ) {
      return { refused: { reason: "invalid", index } };
    }
    claims.push({ id, index });
    if (record !== undefined && normalizeMediaType(record.mediaType) === "application/pdf") {
      const text = await blobs.head(pdfTextBlobId(id));
      if (text !== undefined && uploadedBy(text, claim.uploader)) claims.push({ id: text.id, index });
    }
  }
  const held: string[] = [];
  for (const { id, index } of claims) {
    let result: Awaited<ReturnType<BlobStore["claim"]>>;
    try {
      result = await blobs.claim(id, claim);
    } catch (error) {
      // The store failed: hand back this send's claims, the one in flight
      // included (releasing a file this send never claimed changes nothing).
      await releaseAttachments(blobs, [...held, id], claim.owner, claim.send).catch(() => undefined);
      throw error;
    }
    if (result === "claimed" || result === "already-owned") held.push(id);
    else {
      await releaseAttachments(blobs, held, claim.owner, claim.send);
      return { refused: { reason: result, index } };
    }
  }
  return { held };
}

/** `send` was refused before it ran: each file goes back to its uploader unless another send relies on it. */
export async function releaseAttachments(
  blobs: BlobStore,
  ids: ReadonlyArray<string>,
  owner: string,
  send: string
): Promise<void> {
  for (const id of ids) await blobs.release(id, owner, send);
}

/** `send` was admitted: its files stay with `owner` whatever later sends do. */
export async function confirmAttachments(
  blobs: BlobStore,
  ids: ReadonlyArray<string>,
  owner: string,
  send: string
): Promise<void> {
  for (const id of ids) await blobs.confirm(id, owner, send);
}

/** A file's bytes, for a model part or a harness. */
export type ResolvedAttachment = {
  record: BlobRecord;
  bytes: Uint8Array;
  /** The bytes as base64, for a provider part that takes a string. */
  base64(): string;
};

/** Thrown when a reference can't be read for its owner. Named so a caller can say so in the conversation. */
export class AttachmentUnavailableError extends Error {
  constructor(readonly attachment: FileContent) {
    super(`Attachment "${attachment.filename ?? attachment.data}" is not available to this conversation`);
    this.name = "AttachmentUnavailableError";
  }
}

/**
 * Where a reader works: the owners it reads (a session's key), the user it
 * reads for, and, for a run, `userKept`: that user's own scope too, whichever
 * flow kept the file there.
 */
export type BlobReadScope = {
  owner: string | ReadonlyArray<string>;
  user: BlobUploader;
  userKept?: { tenantId: string | undefined };
};

/**
 * True when `record` may be read in `scope`: the scope holds it, and its user
 * uploaded it. A file is only ever claimed by its uploader into a scope they
 * own, so a file whose uploader is not the scope's user landed there by a
 * race with the scope's rebirth under someone else, and is no file of theirs.
 */
export function readableIn(record: BlobRecord, scope: BlobReadScope): boolean {
  if (record.owner === undefined || !uploadedBy(record, scope.user)) return false;
  const owners = typeof scope.owner === "string" ? [scope.owner] : scope.owner;
  if (owners.includes(record.owner)) return true;
  return scope.userKept !== undefined && userBlobKeeper(record.owner, scope.userKept.tenantId, scope.user) !== undefined;
}

/**
 * The one resolver: a stored file's reference to its bytes, for the scope (or
 * scopes) the caller is working in. A reference that another scope holds, or that another
 * person uploaded, is unavailable, so a crafted reference in one conversation
 * can't read another's file.
 *
 * @throws {AttachmentUnavailableError} When `data` is no reference, or the file is gone or not readable in `scope` ({@link readableIn}).
 */
export async function resolveAttachment(
  blobs: BlobStore,
  attachment: FileContent,
  scope: BlobReadScope
): Promise<ResolvedAttachment> {
  const id = parseBlobRef(attachment.data);
  const found = id === undefined ? undefined : await blobs.read(id);
  if (found === undefined || !readableIn(found.record, scope)) {
    throw new AttachmentUnavailableError(attachment);
  }
  const { record, bytes } = found;
  return { record, bytes, base64: () => uint8ArrayToBase64(bytes) };
}

// FIX-2522.
/**
 * Delete each file `owner` holds for `user`, by its reference: copies kept for
 * a record that was never written. A reference to a file `owner` doesn't
 * hold, or that `user` didn't upload, is left alone, so a reference handed in
 * can delete only what the caller's own scope kept.
 */
export async function discardAttachments(
  blobs: BlobStore,
  attachments: ReadonlyArray<FileContent>,
  scope: { owner: string; user: BlobUploader }
): Promise<void> {
  for (const attachment of attachments) {
    const id = parseBlobRef(attachment.data);
    const record = id === undefined ? undefined : await blobs.head(id);
    if (record !== undefined && record.owner === scope.owner && uploadedBy(record, scope.user)) await blobs.delete(record.id);
  }
}

// FIX-2522; epic FIX-2516 ER-7 and the seam "a reference's owner".
/**
 * A copy of each file, owned by `owner`: the bytes `read` resolves, stored
 * under a new id for the same uploader and claimed into `owner`, so the copy
 * and the file it came from live and die apart (one owner per file). Each
 * file is read through `read`, the one resolver bound to the caller's scope,
 * so only a file the caller can read is copied. All or nothing: a copy made
 * before a later one fails is deleted.
 *
 * @returns The copies' references, in order, under each file's name and type.
 * @throws {AttachmentUnavailableError} From `read`, for a file the caller can't read.
 */
export async function copyAttachments(
  blobs: BlobStore,
  attachments: ReadonlyArray<FileContent>,
  copy: { owner: string; send: string; read: (file: FileContent) => Promise<ResolvedAttachment> }
): Promise<FileContent[]> {
  // Every file is read before any is stored, so a file the caller can't read leaves nothing behind.
  const read = [];
  for (const attachment of attachments) read.push({ attachment, ...(await copy.read(attachment)) });
  const ids = await putOwned(
    blobs,
    read.map(({ record, bytes }) => ({
      bytes,
      mediaType: record.mediaType,
      ...(record.filename !== undefined ? { filename: record.filename } : {}),
      uploader: record.uploader
    })),
    copy
  );
  return read.map(({ attachment, record }, i) => ({
    type: "file",
    mediaType: record.mediaType,
    ...(attachment.filename !== undefined ? { filename: attachment.filename } : {}),
    data: toBlobRef(ids[i]!)
  }));
}

/**
 * Store each file under a new id for its uploader, claimed into `owner` and
 * confirmed for `send`: the one ownership protocol {@link copyAttachments},
 * {@link storeAttachments} and a resource's file (`resources/resource-content.ts`) share. All or nothing: a file stored before a
 * later one fails is deleted.
 *
 * @returns The new ids, in order.
 * @throws {AttachmentUnavailableError} When a new file can't be claimed into `owner`.
 */
export async function putOwned(
  blobs: BlobStore,
  files: ReadonlyArray<{ bytes: Uint8Array; mediaType: string; filename?: string; uploader: BlobUploader }>,
  to: { owner: string; send: string }
): Promise<string[]> {
  const made: string[] = [];
  try {
    for (const file of files) {
      const id = newBlobId();
      await blobs.put({ id, ...file });
      made.push(id);
      const claim = await blobs.claim(id, { uploader: file.uploader, owner: to.owner, send: to.send });
      if (claim !== "claimed" && claim !== "already-owned") {
        throw new AttachmentUnavailableError({ type: "file", mediaType: file.mediaType, ...(file.filename !== undefined ? { filename: file.filename } : {}), data: toBlobRef(id) });
      }
      await blobs.confirm(id, to.owner, to.send);
    }
    return made;
  } catch (error) {
    for (const id of made) await blobs.delete(id).catch(() => undefined);
    throw error;
  }
}

/**
 * New files holding `files`' bytes, stored for `uploader` and owned by
 * `owner`, as {@link copyAttachments}' copies are: the bytes a block made
 * itself (a capture it ran), with no reference to copy from. All or nothing:
 * a file over the size limit refuses the whole call before anything is
 * stored, and a store failure deletes the files made before it.
 *
 * @returns Their references, in order, under each file's name and type.
 * @throws When a file is over `ATTACHMENT_LIMITS.maxFileBytes`.
 * @throws {AttachmentUnavailableError} When a new file can't be claimed into `owner`.
 */
export async function storeAttachments(
  blobs: BlobStore,
  files: ReadonlyArray<{ bytes: Uint8Array; mediaType: string; filename?: string }>,
  store: { owner: string; send: string; uploader: BlobUploader }
): Promise<FileContent[]> {
  const big = files.find((file) => file.bytes.byteLength > ATTACHMENT_LIMITS.maxFileBytes);
  if (big !== undefined) {
    throw new Error(`${big.filename ?? "A file"} is ${big.bytes.byteLength} bytes, over the ${ATTACHMENT_LIMITS.maxFileBytes}-byte limit, so nothing was kept.`);
  }
  const owned = files.map((file) => ({
    bytes: file.bytes,
    mediaType: normalizeMediaType(file.mediaType),
    ...(file.filename !== undefined ? { filename: file.filename } : {}),
    uploader: store.uploader
  }));
  const ids = await putOwned(blobs, owned, store);
  return owned.map(({ mediaType, filename }, i) => ({ type: "file", mediaType, ...(filename !== undefined ? { filename } : {}), data: toBlobRef(ids[i]!) }));
}
