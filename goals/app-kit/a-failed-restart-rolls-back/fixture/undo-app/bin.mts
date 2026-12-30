/** The app's command: `init` and `start`, from the kit's `createAppCli` alone. */
import { createAppCli } from "@flow-state-dev/app/host";
import { undoHost, undoKit } from "./app.mts";

createAppCli({
  app: "undo-app",
  kit: undoKit,
  defaultFolder: process.env.UNDO_APP_DEFAULT_FOLDER ?? "~/UndoApp",
  start: (opened) => undoHost(opened),
}).run(process.argv);
