/**
 * `@flow-state-dev/projects/browser` — the names a browser component needs
 * from this package, and nothing that runs on the server.
 *
 * The package root is not safe to bundle for a browser: the connector keys
 * route reaches the engine's host contract. Import from here in a client
 * component instead.
 */

export { parseProjectRef, projectRef, type ProjectAddressRef } from "./project-ref";
export { CONNECTOR_KEYS_PATH, PROJECTS_FLOW, PROJECTS_PATTERN } from "./project-keys";
export { checkRepositoryView } from "./check-repository-view-ref";
export type { ConnectorKeyStatus } from "./mcp-credentials";
// The collections an app reads whole, typed by their client data.
export { privateProjectsResource, projectResourceStateSchema, projectsResource } from "./collections";
