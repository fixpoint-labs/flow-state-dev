# @flow-state-dev/projects

Shared and private projects: a title, a brief, members, an optional git repository and files, with the tools that run a project's work.

```bash
pnpm add @flow-state-dev/projects
```

```ts
import { defineFlow } from "@flow-state-dev/core";
import { defineProjectBlocks, PROJECTS_FLOW } from "@flow-state-dev/projects";

const projects = defineProjectBlocks();

// createProject, setBrief, listProjects and the rest, as actions on one flow.
export const projectsFlow = defineFlow({
  kind: PROJECTS_FLOW,
  actions: projects.actions,
  views: projects.views,
})();
```

A browser component imports from `@flow-state-dev/projects/browser`.

Reference: [the `projects` section of the Flow State API reference](https://flow-state.dev/docs/reference/api/projects/).
