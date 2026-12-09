/** The section a change goes in, by the word it starts with. */
const SECTION: Record<string, "Added" | "Changed" | "Fixed"> = { add: "Added", adds: "Added", added: "Added", new: "Added", fix: "Fixed", fixes: "Fixed", fixed: "Fixed" };

/** The notes for `version`: each change under the section its first word names, Changed when none does. */
export function notesOf(version: string, changes: readonly string[]): string {
  const sections = new Map<string, string[]>([["Added", []], ["Changed", []], ["Fixed", []]]);
  for (const change of changes.map((c) => c.trim()).filter((c) => c !== "")) {
    const first = change.split(/\s+/)[0]!.toLowerCase().replace(/[^a-z]/g, "");
    sections.get(SECTION[first] ?? "Changed")!.push(change);
  }
  const body = [...sections].filter(([, lines]) => lines.length > 0).map(([title, lines]) => `### ${title}\n\n${lines.map((l) => `- ${l}`).join("\n")}`);
  return [`## ${version}`, ...body].join("\n\n");
}
