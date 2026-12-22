/**
 * A project's address as one string: what the session fields that name the
 * project a conversation works in carry.
 *
 * A leaf with no imports, so the browser client and the server share one
 * spelling.
 */

/** A project's address: where it lives, and its id. */
export type ProjectAddressRef = { visibility: "shared" | "private"; id: string };

/**
 * `<visibility>/<projectId>`: a project's address as one string, as a
 * session field carries it.
 */
export function projectRef(project: ProjectAddressRef): string {
  return `${project.visibility}/${project.id}`;
}

/** The address a {@link projectRef} names, or `undefined` when it names none. */
export function parseProjectRef(ref: string): ProjectAddressRef | undefined {
  const [visibility, id, ...rest] = ref.split("/");
  if (rest.length > 0 || id === undefined || id.length === 0) return undefined;
  if (visibility !== "shared" && visibility !== "private") return undefined;
  return { visibility, id };
}
