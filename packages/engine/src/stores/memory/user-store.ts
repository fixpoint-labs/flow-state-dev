import type { UserListOptions, UserRecord, UserStore } from "../types";
import { createInMemoryScopeRecordStore } from "./shared";

export function createInMemoryUserStore(): UserStore {
  return createInMemoryScopeRecordStore<UserRecord, UserListOptions>();
}
