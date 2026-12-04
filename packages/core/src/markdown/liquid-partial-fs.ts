/**
 * In-memory Liquid filesystem over a partials map, shared by the prompt-file
 * and resource-template renderers so `{% render %}` / `{% include %}` resolve
 * against registered partials instead of disk.
 */

/** In-memory Liquid filesystem backing `{% render %}` / `{% include %}` against
 * a partials map. Keys are partial names (filename without `.md`). */
export function liquidPartialFs(partials: Record<string, string>) {
  const lookup = (filepath: string): string | undefined => {
    const key = filepath.replace(/\.md$/, "");
    return partials[key];
  };
  return {
    sep: "/",
    dirname: (_p: string) => "",
    resolve: (_root: string, file: string, _ext: string) => file.replace(/\.md$/, ""),
    contains: async () => true,
    containsSync: () => true,
    exists: async (p: string) => lookup(p) !== undefined,
    existsSync: (p: string) => lookup(p) !== undefined,
    readFile: async (p: string) => lookup(p) ?? "",
    readFileSync: (p: string) => lookup(p) ?? "",
  };
}
