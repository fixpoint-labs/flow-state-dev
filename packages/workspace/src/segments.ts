/**
 * The two path encoders: how an identity becomes a directory name. {@link scopeFolder} names
 * a scope's workspace folder; {@link encodeSegment} and {@link tenantSegment} name the
 * principal's part of a harness checkout path. Their formats differ and both are on disk, so
 * merging them would move existing files.
 */
import { createHash } from "node:crypto";
import path from "node:path";
import { scopeComponents, type ScopeName, type ScopePrincipal } from "./scope-identity";

// ---------------------------------------------------------------------------
// The scope folder
// ---------------------------------------------------------------------------

/**
 * Prefix of every encoded scope-folder segment, `enc-<readable>-<12 hex>`.
 *
 * Every id is encoded, with no pass-through for safe-looking ones: request and session ids
 * come from the request body, and `../../` in one would leave the workspaces root. A plain
 * form could also collide with an encoded one, notably on a case-insensitive filesystem. The
 * digest makes the name unique; the readable part is for whoever reads `ls`.
 */
const ENCODED_PREFIX = "enc-";

/**
 * An id with everything but `[A-Za-z0-9_-]` replaced by `-`. Readable but not unique, so use
 * it only beside a digest.
 */
export function readableSegment(id: string): string {
  return id.replace(/[^A-Za-z0-9_-]/g, "-");
}

/** In `u` mode a surrogate pair is one code point, so only a lone half matches. */
const LONE_SURROGATE = /\p{Cs}/u;

/**
 * 12 hex of SHA-256 over `text`, as used in a scope-folder segment and a bash MOAT run name.
 *
 * Valid Unicode hashes as UTF-8. UTF-8 can't carry a lone surrogate (Node writes each as
 * U+FFFD, so distinct ids would share a digest), so such text hashes as `0xFF` then its
 * UTF-16LE code units. `0xFF` never occurs in UTF-8, so the two forms can't collide.
 */
export function segmentDigest(text: string): string {
  const bytes = !LONE_SURROGATE.test(text)
    ? Buffer.from(text, "utf-8")
    : Buffer.concat([Buffer.from([0xff]), Buffer.from(text, "utf16le")]);
  return createHash("sha256").update(bytes).digest("hex").slice(0, 12);
}

function folderSegment(id: string): string {
  const safe = readableSegment(id).slice(0, 40) || "id";
  return `${ENCODED_PREFIX}${safe}-${segmentDigest(id)}`;
}

/** The segment for an absent component. No id encodes to it: `enc-none` becomes `enc-enc-none-<digest>`. */
const ABSENT_SEGMENT = `${ENCODED_PREFIX}none`;

function componentSegment(component: string | undefined): string {
  return component === undefined ? ABSENT_SEGMENT : folderSegment(component);
}

/** Each scope's directory under `workspaces/`. A request's is `run`; renaming it would move existing folders. */
const SCOPE_DIRECTORY: Record<ScopeName, string> = { request: "run", session: "session", user: "user", org: "org" };

/**
 * The folder every scope's folder sits under, `<root>/workspaces`, where `root` is an app's
 * data root. A package that keeps records beside the scope folders puts them under this.
 */
export function workspacesRoot(root: string): string {
  return path.join(root, "workspaces");
}

/**
 * The folder one instance of `scope` keeps its files in: `<root>/workspaces/<scope>/<segments>`,
 * one segment per component of {@link scopeComponents}. So it splits by tenant for a request
 * or session, never for a user or org. Every segment is encoded, so no id names a folder
 * outside `root`.
 *
 * @example
 *   scopeFolder(dataRoot, "session", principalFromContext(ctx))
 */
export function scopeFolder(root: string, scope: ScopeName, principal: ScopePrincipal): string {
  return path.join(
    workspacesRoot(root),
    SCOPE_DIRECTORY[scope],
    ...scopeComponents(scope, principal).map(componentSegment),
  );
}

/**
 * One principal's own folder under `root`: `<root>/<tenant>/<org>/<user>`, each segment encoded
 * as in {@link scopeFolder}. Keyed on all three, where {@link scopeFolder}'s user scope keys on
 * the user alone and two tenants' users with one id would share it. An absent tenant or org
 * never meets one named like the absence marker.
 */
export function principalFolder(root: string, principal: { tenantId?: string; orgId?: string; userId: string }): string {
  return path.join(root, componentSegment(principal.tenantId), componentSegment(principal.orgId), componentSegment(principal.userId));
}

// ---------------------------------------------------------------------------
// The checkout encoder
// ---------------------------------------------------------------------------

/**
 * One tenant as an identity component: `t0` when absent, `t1<encoded>` when present. Absence is
 * tagged, never defaulted: a placeholder would make a tenant of that name indistinguishable
 * from no tenant.
 */
export function tenantSegment(tenantId: string | undefined): string {
  return tenantId === undefined ? "t0" : `t1${encodeSegment(tenantId)}`;
}

/**
 * Encode an identifier into one path segment, `h` plus 64 hex of SHA-256.
 *
 * User and tenant ids are unrestricted strings (`auth0|abc`, `alice@example.com`), so they are
 * encoded rather than validated. Distinct ids give distinct segments, and the output holds
 * nothing a filesystem treats specially. A digest, not a reversible encoding, because its
 * length is fixed: hex of a 128-character id would exceed the 255-character name limit.
 */
export function encodeSegment(value: string): string {
  // UTF-16LE represents every JavaScript string exactly. UTF-8 would turn each lone surrogate
  // into U+FFFD before the hash, giving distinct ids one segment.
  return `h${createHash("sha256").update(Buffer.from(value, "utf16le")).digest("hex")}`;
}
