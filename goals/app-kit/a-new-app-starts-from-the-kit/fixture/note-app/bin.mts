/** The app's command: `init`, `start` and `doctor`, from the kit's `createAppCli` alone. */
import { createAppCli } from "@flow-state-dev/app/host";
import { harnessReadiness } from "@flow-state-dev/harness-manager";
import { noteHost, noteKit } from "./app.mts";

const readiness = harnessReadiness({
  goal: { label: "Goal harness", check: async () => ({ ready: false, reason: "the goal's stand-in harness never signs in", remedy: "nothing to do" }) },
});

createAppCli({
  app: "note-app",
  kit: noteKit,
  defaultFolder: process.env.NOTE_APP_DEFAULT_FOLDER ?? "~/NoteApp",
  readiness: () => readiness.read(),
  start: (opened) => noteHost(opened),
}).run(process.argv);
