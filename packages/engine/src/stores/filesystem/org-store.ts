import type { OrgListOptions, OrgRecord, OrgStore } from "../types";
import { createFilesystemScopeRecordStore } from "./shared";

export type FilesystemOrgStoreOptions = {
  rootDir: string;
};

export function createFilesystemOrgStore(
  options: FilesystemOrgStoreOptions
): OrgStore {
  return createFilesystemScopeRecordStore<OrgRecord, OrgListOptions>({
    rootDir: options.rootDir,
    filter: (record, listOptions): boolean => {
      if (
        listOptions?.userId !== undefined &&
        record.userId !== listOptions.userId
      ) {
        return false;
      }

      return true;
    }
  });
}
