import type { UserListOptions, UserRecord, UserStore } from "../types";
import { createFilesystemScopeRecordStore } from "./shared";

export type FilesystemUserStoreOptions = {
  rootDir: string;
};

export function createFilesystemUserStore(
  options: FilesystemUserStoreOptions
): UserStore {
  return createFilesystemScopeRecordStore<UserRecord, UserListOptions>({
    rootDir: options.rootDir
  });
}
