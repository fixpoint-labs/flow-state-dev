import type { OrgListOptions, OrgRecord, OrgStore } from "../types";
import { createInMemoryScopeRecordStore } from "./shared";

export function createInMemoryOrgStore(): OrgStore {
  return createInMemoryScopeRecordStore<OrgRecord, OrgListOptions>(
    (record, options) => options?.userId === undefined || record.userId === options.userId
  );
}
