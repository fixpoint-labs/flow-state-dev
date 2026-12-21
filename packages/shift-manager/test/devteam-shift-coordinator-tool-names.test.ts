/**
 * The Shift Coordinator's rename-only tools are the Workforce blocks themselves,
 * shown to the model under the names its `tools:` line spells. The model must
 * read the same name and description it always has; what changed is that no
 * wrapper sits between the tool and the write.
 */
import { describe, expect, it } from "vitest";
import { defineProjectBlocks } from "@flow-state-dev/workforce";
import { shiftCoordinatorProjectTools } from "../teams/devteam/host.mts";

/** The project tools over the project blocks. */
function projectTools() {
  return shiftCoordinatorProjectTools(defineProjectBlocks());
}

describe("Shift Coordinator tools presented with .as()", () => {
  it("the project tools are createProject, setRepository, setBrief and listProjects", () => {
    expect(Object.keys(projectTools()).sort()).toEqual(["createProject", "listProjects", "setBrief", "setRepository"]);
  });

  it("the tools that wait for an approval keep their sequencer", () => {
    const project = projectTools();
    expect(project.createProject.kind).toBe("sequencer");
    expect(project.setRepository.kind).toBe("sequencer");
  });
});
