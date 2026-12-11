// FIX-3176 (epic FIX-3165).
/**
 * Who and where a read of the `.flow-state/` folder is for: the types every
 * reader of the folder takes, and the one rule for a kit's confirmed trust.
 */

/** Where a setting or key is read from: the user's own scope, or the working root's folder. Not a state scope. */
export type SettingsScope = "user" | "folder";

// BP-031.
/** Who a read is for, from the verified identity, never the request body. Omitted only on a single-user install. */
export interface SettingsPrincipal {
  tenantId?: string;
  orgId?: string;
  userId: string;
}

/**
 * Whether this folder is in the trust record, bound to the folder's path (A1), and, by settings
 * key, which kits' `trustedOnly` values are as the operator confirmed them (A1 (b)). A folder's
 * `trustedOnly` field applies only for a kit `confirmed` `true`; a missing entry, a hand-made
 * `{ trusted: true }` included, confirms nothing.
 */
export type FolderTrust = {
  trusted: boolean;
  /** The folder the grant covers (the working root's real path): `readKeys` reads discovered env files only inside it. */
  root?: string;
  /** By settings key: whether that kit's `trustedOnly` values still hash to what the grant recorded. */
  confirmed?: Readonly<Record<string, boolean>>;
};

/** The working root, and who the read is for. */
export interface Where {
  /** The directory the app is opened on; its `.flow-state/` is the folder scope. */
  workingRoot: string;
  /**
   * Who the read is for. Omitted on a single-user install: the user scope is `~/.flow-state/`.
   * `null` reads no user scope at all: an anonymous request, or a multi-principal host's own start-up.
   */
  principal?: SettingsPrincipal | null;
  /**
   * `"multi"` on a host that serves more than one principal: a read that omits `principal` then
   * throws rather than fall back to the process's `~/.flow-state/` (D8, ER-11). Default `"single"`.
   */
  principals?: "single" | "multi";
}

/** A read of folder files: {@link Where}, plus the folder's trust, from `resolveTrust`. */
export interface ReadFrom extends Where {
  trust: FolderTrust;
}

/**
 * Whether `kit`'s `trustedOnly` values in this folder were confirmed by the
 * operator: the folder is trusted and the grant's hash for the kit's settings
 * key (`key`, else `kitName`) still matches. The one rule `init`, `doctor` and
 * the settings read share.
 */
export function isKitConfirmed(trust: FolderTrust, kit: { readonly kitName: string; readonly key?: string }): boolean {
  return trust.trusted && trust.confirmed?.[kit.key ?? kit.kitName] === true;
}
