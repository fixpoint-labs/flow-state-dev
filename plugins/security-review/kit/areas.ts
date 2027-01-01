/** The project as areas with familiar names: `packages/engine`, `src/app`. Worked out from the paths each time, so nothing has to be set up. */
import type { Area } from "../ui/rules";

/** A package that is there to show or to check the others. */
const SHOWS = /(?:^|[-_.])(?:examples?|demos?|samples?|playgrounds?|sandbox|kitchen-sink|test-?bed|storybook)$/i;
const CHECKS = /(?:^|[-_.])(?:tests?|testing|benchmarks?|bench|evals?|evaluations?|test-(?:support|utils|helpers))$/i;
const GOALS = /^goals$/i;
const DOCS = /^(?:docs?|documentation)$/i;

/** What an area is called that holds the files lying in `folder` itself, beside areas of their own. */
const loose = (folder: string) => (folder === "" ? "." : `${folder}/.`);
export interface Areas {
  /** In the order of their paths. */
  readonly areas: readonly Area[];
  /** The area of a path, also of one that is gone. */
  readonly of: (path: string) => Area | undefined;
}
export function areasOf({ paths, homes }: { readonly paths: readonly string[]; readonly homes: readonly string[] }): Areas {
  const count = new Map<string, number>();
  const inside = new Map<string, Set<string>>();
  for (const path of paths) {
    const parts = path.split("/").slice(0, -1);
    count.set("", (count.get("") ?? 0) + 1);
    for (let at = 1; at <= parts.length; at += 1) {
      const folder = parts.slice(0, at).join("/");
      const above = parts.slice(0, at - 1).join("/");
      count.set(folder, (count.get(folder) ?? 0) + 1);
      inside.set(above, (inside.get(above) ?? new Set()).add(folder));
    }
  }
  const own = new Set(homes);
  const found = new Map<string, number>();
  const add = (folder: string, deep: number) => {
    const all = count.get(folder)!;
    const folders = [...(inside.get(folder) ?? [])];
    const beside = all - folders.reduce((sum, one) => sum + count.get(one)!, 0);
    // A folder of packages, or one that holds much of the project, says too little by its own name.
    const packages = folders.filter((one) => own.has(one)).length >= 2;
    const most = all >= 30 && all > paths.length * 0.4 && folders.length > 0 && deep < 4;
    if (folder !== "" && !packages && !most) return void found.set(folder, all);
    if (beside > 0) found.set(loose(folder), beside);
    // A folder with nothing but one folder in it is only a step on the way.
    for (const one of folders) add(one, folders.length === 1 && beside === 0 ? deep : deep + 1);
  };
  if (paths.length > 0) add("", 0);
  const areas = [...found].map(([path, files]) => ({ path, files, why: whyNot(path, own) })).sort((a, b) => (a.path < b.path ? -1 : 1));
  // A project that is all examples is there to be tested as one.
  const kept = areas.every((area) => area.why !== "") ? areas.map((area) => ({ ...area, why: "" })) : areas;
  const byPath = new Map(kept.map((area) => [area.path, area]));
  return {
    areas: kept,
    of: (path) => {
      const parts = path.split("/").slice(0, -1);
      for (let at = parts.length; at >= 0; at -= 1) {
        const folder = parts.slice(0, at).join("/");
        const area = byPath.get(folder) ?? (at === parts.length ? byPath.get(loose(folder)) : undefined);
        if (area !== undefined) return area;
      }
      return undefined;
    },
  };
}
/** Why an area is left out unless the user wants it, or empty. Only the name of a package or a top folder counts: `src/app/demo` may be a page customers use. */
function whyNot(path: string, own: ReadonlySet<string>): string {
  const parts = path.split("/").filter((part) => part !== ".");
  for (let at = 1; at <= parts.length; at += 1) {
    const [name, folder] = [parts[at - 1]!, parts.slice(0, at).join("/")];
    if (at > 1 && !own.has(folder)) continue;
    if (SHOWS.test(name)) return "By its name, an example or a demo";
    if (CHECKS.test(name) || (GOALS.test(name) && own.has(folder))) return "By its name, tests or evaluations";
    if (DOCS.test(name)) return "By its name, documentation";
  }
  return "";
}
