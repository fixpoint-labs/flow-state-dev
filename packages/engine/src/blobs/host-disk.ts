/**
 * Whether the host a router is served on keeps its disk.
 *
 * A host adapter whose disk does not last between requests (a serverless
 * function) says so once, with {@link declareEphemeralDisk}, on the router it
 * serves. Every way to keep a file (an upload, a resource's file, a file a
 * block keeps for a user) then asks {@link fileKeepingRefusal} and refuses, by
 * name, a blob store that keeps bytes on this host, instead of storing the file
 * where the next request can't read it. The engine names no host: the adapter
 * makes the declaration.
 */
import { FlowError } from "../errors/flow-error";
import type { FlowApiRouter } from "../routes/createFlowApiRouter";
import type { BlobStore } from "./types";

/** Where a router keeps its host-disk state, read across engine copies. */
const HOST_DISK = Symbol.for("@flow-state-dev/engine/hostDisk");

/** A router's host-disk state: the disk lasts until a host adapter says it doesn't. */
export type HostDiskState = { persists: boolean };

/** Create a router's host-disk state. */
export function createHostDiskState(): HostDiskState {
  return { persists: true };
}

/** Attach `state` to `router`, for {@link declareEphemeralDisk} to find. */
export function attachHostDiskState(router: FlowApiRouter, state: HostDiskState): void {
  Object.defineProperty(router, HOST_DISK, { value: state, enumerable: false, configurable: true });
}

/**
 * Declare that the host serving `router` does not keep its disk between
 * requests. Called by a host adapter, never by an app: a file kept in a blob
 * store that keeps bytes on this host is then refused with
 * `attachments_unavailable`, uploaded or saved by a block.
 *
 * Returns `false`, and changes nothing, for a router `createFlowApiRouter`
 * did not build: such a router serves no upload route, so there is nothing
 * to refuse. A host adapter can call it on whatever router it is handed.
 */
export function declareEphemeralDisk(router: FlowApiRouter): boolean {
  const state = (router as Record<symbol, unknown>)[HOST_DISK] as HostDiskState | undefined;
  if (state === undefined) return false;
  state.persists = false;
  return true;
}

/**
 * Why `blobs` can't keep a file on this host, or `undefined` when it can: the
 * one check every way to keep a file makes. A process with no router (a queue
 * worker) has no `hostDisk` to read, and refuses nothing.
 */
export function fileKeepingRefusal(
  blobs: Pick<BlobStore, "local">,
  hostDisk: HostDiskState | undefined
): { code: "attachments_unavailable"; message: string } | undefined {
  if (hostDisk === undefined || hostDisk.persists || !blobs.local) return undefined;
  return {
    code: "attachments_unavailable",
    message:
      "This host does not keep its disk between requests, so files stored on it would be lost. " +
      "Name a hosted blob store in the profile's `blobs` slot."
  };
}

/**
 * The blob store a block's file goes to.
 *
 * @throws `FlowError` `attachments_not_configured` with no blob store, or `attachments_unavailable` ({@link fileKeepingRefusal}).
 */
export function requireKeptFiles(blobs: BlobStore | undefined, hostDisk: HostDiskState | undefined): BlobStore {
  if (blobs === undefined) {
    throw new FlowError("This server has no blob store, so it keeps no files.", { code: "attachments_not_configured", retryable: false });
  }
  const refusal = fileKeepingRefusal(blobs, hostDisk);
  if (refusal !== undefined) throw new FlowError(refusal.message, { code: refusal.code, retryable: false });
  return blobs;
}
