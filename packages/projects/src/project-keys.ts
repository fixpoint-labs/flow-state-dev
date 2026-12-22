// FIX-2624.
/**
 * The names a project is reached by from a client: the collection's pattern,
 * the flow that writes it, and the session field that links a session to one
 * project. Import-free, so a browser bundle can name them.
 */

/** The projects' key pattern, at org scope for a shared project and the owner's user scope for a private one. */
export const PROJECTS_PATTERN = "projects/*" as const;

/**
 * The flow a host registers its project writes on (`defineProjectBlocks().actions`),
 * and the projects collections' `runBy`: a client's `createProject` or
 * `setBrief` runs here. **Pinned**: a host that serves projects to a client
 * registers its projects flow under this name.
 */
export const PROJECTS_FLOW = "projects" as const;

/** The repository check's view name on the projects flow (`defineProjectBlocks({ checkRepository }).views`). */
export const CHECK_REPOSITORY_VIEW = "checkRepository" as const;

// FIX-2775 D3.
/**
 * The project setup's view name on the projects flow (`defineProjectBlocks().views`):
 * which worker each user's project coordinator runs as.
 */
export const PROJECT_SETUP_VIEW = "projectSetup" as const;

// FIX-2775 D3.
/**
 * Where the connector keys route (`defineProjectBlocks().connectorKeys`) is
 * served: `GET` reads which keys the caller has set, `POST` and `DELETE`
 * `<path>/<server>` set and clear one. The path keeps the keys' wire name,
 * as their stored prefix does.
 */
export const CONNECTOR_KEYS_PATH = "/api/flows/mcp-credentials" as const;

// FIX-1793.
/**
 * The session-state field that links a worker session to one project: the
 * project's address, as `projectRef` writes it (`<visibility>/<projectId>`).
 * Set when the session is created, only on a session of the standard
 * coordinator the installation names as every project's coordinator, and
 * checked at create: the creator must be able to read the project. Readonly.
 * **Pinned**: the criteria key `findWorkerSession` and `ensureWorkerSession`
 * take.
 */
export const PROJECT_STATE_KEY = "projectId";
