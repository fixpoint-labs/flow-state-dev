/**
 * What a Lab that works on this repository opens with: two
 * projects, and the MCP servers it offers them. A
 * leaf a check opens its Lab with.
 */
import type { ProjectMcpServers } from "@flow-state-dev/projects";
import type { CreateProjectInput } from "@flow-state-dev/projects";
import { REPOSITORY } from "./fsd-checkouts.mts";
import { LAB_CROWD, LAB_USERS } from "./host.mts";

/** Who else is a member of each project: the Lab's other users, as in DevTeam's. */
const OTHER_USERS = [LAB_USERS.member.userId, ...LAB_CROWD.map((u) => u.userId)];

/**
 * The MCP servers a Lab offers these projects: Linear's hosted server.
 * Each user sets their own Linear key on Settings; `LINEAR_MCP_API_KEY` stands
 * in for the Lab's own user only, while that user has none stored.
 */
export const FSD_MCP_SERVERS: ProjectMcpServers = {
  linear: { url: "https://mcp.linear.app/mcp", seedEnv: "LINEAR_MCP_API_KEY" },
};

/** The two projects a fresh open shows. Both name Linear, so their coding runs can read an issue. */
export const FSD_PROJECTS: readonly CreateProjectInput[] = [
  {
    id: "fsd",
    title: "FSD",
    brief: "The framework: the packages under packages/ other than the sample team's, the apps under apps/, their docs and their goal checks.",
    members: OTHER_USERS,
    repository: REPOSITORY,
    mcpServers: ["linear"],
  },
  {
    id: "shift-manager",
    title: "Shift Manager",
    brief: "The sample team these checks run on: its workers, its host and its checks under goals/devforce-lab/.",
    members: OTHER_USERS,
    repository: REPOSITORY,
    mcpServers: ["linear"],
  },
];
