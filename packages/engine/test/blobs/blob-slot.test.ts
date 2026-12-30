// FIX-824 D1.
/**
 * Attachment bytes live wherever the sessions live. The `blobs`
 * slot resolves to the profile's own adapter when it names one; otherwise to
 * the local disk when the sessions persist (under a filesystem primary's own
 * root, else `blobs/<profile>` in the app's data root), and to memory when
 * they don't.
 */
import { existsSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { flowStateDataPath } from "@flow-state-dev/core/flow-state-dir";
import { createFlowState, filesystemStores, inMemoryStores, localBlobStores, type StoreAdapter } from "../../src";
import { FlowStateConfigError } from "../../src/errors/flow-error";
import { resolveProfileStores } from "../../src/flowstate/resolve-slots";
import { newBlobId } from "../../src/blobs/shared";

const UPLOADER = { userId: "u1", orgId: "o1" };
const bytes = new Uint8Array([1, 2, 3]);

/**
 * A primary whose sessions persist, standing in for SQLite or Postgres: the
 * in-memory registry with its checkpoint and suspension stores marked as
 * keeping their data, which is how the engine tells a durable primary.
 */
function persistentPrimary(): StoreAdapter {
  return {
    capabilities: ["primary"],
    async resolve(slots) {
      const full = await inMemoryStores().resolve(slots);
      const keep = <T extends object>(store: T): T => Object.assign(Object.create(store) as T, { persists: true });
      return { ...full, checkpoints: keep(full.checkpoints!), suspensions: keep(full.suspensions!) };
    }
  };
}

const scratch = (): string => mkdtempSync(path.join(tmpdir(), "fsd-blob-slot-"));

afterEach(() => vi.restoreAllMocks());

describe("the blobs slot", () => {
  it("keeps an in-memory profile's files in memory", async () => {
    const { stores } = await resolveProfileStores({ profileName: "default", profile: { primary: inMemoryStores() }, dataRoot: scratch() });
    expect(stores.blobs).toMatchObject({ local: true, persists: false });
  });

  it("puts a durable primary's files on disk under blobs/<profile> in the app's data root", async () => {
    const dataRoot = scratch();
    const { stores } = await resolveProfileStores({ profileName: "default", profile: { primary: persistentPrimary() }, dataRoot });
    expect(stores.blobs).toMatchObject({ local: true, persists: true });
    const id = newBlobId();
    await stores.blobs!.put({ id, bytes, mediaType: "image/png", uploader: UPLOADER });
    expect(existsSync(path.join(dataRoot, "blobs", "default", `${id}.bin`))).toBe(true);
  });

  // Two durable profiles with their own databases can run from one working
  // directory and share session ids; deleting a session in one must not take
  // the other's files.
  it("keeps each durable profile's files apart, so one profile's session cleanup can't reach another's", async () => {
    const dataRoot = scratch();
    const staging = (await resolveProfileStores({ profileName: "staging", profile: { primary: persistentPrimary() }, dataRoot })).stores.blobs!;
    const production = (await resolveProfileStores({ profileName: "production", profile: { primary: persistentPrimary() }, dataRoot })).stores.blobs!;
    const id = newBlobId();
    await production.put({ id, bytes, mediaType: "image/png", uploader: UPLOADER });
    const send = { uploader: UPLOADER, owner: "session:s1", send: "send-a" };
    await production.claim(id, send);
    await production.confirm(id, send.owner, send.send);
    await staging.deleteOwner("session:s1");
    expect((await production.head(id))?.owner).toBe("session:s1");
  });

  it("puts a filesystem primary's files under its own root", async () => {
    const root = scratch();
    const { stores } = await resolveProfileStores({
      profileName: "default",
      profile: { primary: filesystemStores({ rootDir: root, developmentOnly: true }) },
      dataRoot: scratch(),
    });
    const id = newBlobId();
    await stores.blobs!.put({ id, bytes, mediaType: "image/png", uploader: UPLOADER });
    expect(existsSync(path.join(root, "blobs", `${id}.bin`))).toBe(true);
  });

  it("uses the folder a profile names with localBlobStores, over the default", async () => {
    const dataRoot = scratch();
    const chosen = scratch();
    const { stores } = await resolveProfileStores({
      profileName: "default",
      profile: { primary: persistentPrimary(), blobs: localBlobStores({ rootDir: chosen }) },
      dataRoot,
    });
    const id = newBlobId();
    await stores.blobs!.put({ id, bytes, mediaType: "image/png", uploader: UPLOADER });
    expect(existsSync(path.join(chosen, `${id}.bin`))).toBe(true);
    expect(existsSync(path.join(dataRoot, "blobs"))).toBe(false);
  });

  it("refuses an adapter that declares blobs but resolves no blob store", async () => {
    const empty: StoreAdapter = { capabilities: ["blobs"], resolve: async () => ({}) };
    await expect(
      resolveProfileStores({ profileName: "default", profile: { primary: inMemoryStores(), blobs: empty }, dataRoot: scratch() })
    ).rejects.toBeInstanceOf(FlowStateConfigError);
  });

  // The host names one folder per app (FIX-3177 D1): `createAppCli` and fsdev pass it, so
  // their attachments sit beside the app's store, never in the process's working directory.
  it("keeps a createFlowState's attachments under the data root its host names", async () => {
    const dataRoot = scratch();
    const cwd = scratch();
    vi.spyOn(process, "cwd").mockReturnValue(cwd);
    const state = createFlowState({ flows: [], stores: { default: { primary: persistentPrimary() } }, dataRoot });
    const { stores } = await state.getRuntime();
    const id = newBlobId();
    await stores.blobs!.put({ id, bytes, mediaType: "image/png", uploader: UPLOADER });
    expect(existsSync(path.join(dataRoot, "blobs", "default", `${id}.bin`))).toBe(true);
    expect(existsSync(path.join(cwd, "blobs"))).toBe(false);
    await state.dispose();
  });

  it("falls back to the app folder of the working directory for an embedder that names no data root", async () => {
    const cwd = scratch();
    vi.spyOn(process, "cwd").mockReturnValue(cwd);
    const state = createFlowState({ flows: [], stores: { default: { primary: persistentPrimary() } } });
    const { stores } = await state.getRuntime();
    const id = newBlobId();
    await stores.blobs!.put({ id, bytes, mediaType: "image/png", uploader: UPLOADER });
    expect(existsSync(path.join(flowStateDataPath(cwd, "app"), "blobs", "default", `${id}.bin`))).toBe(true);
    await state.dispose();
  });
});
