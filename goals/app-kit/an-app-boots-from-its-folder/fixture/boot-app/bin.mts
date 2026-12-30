/** The app's command: `init`, `start` and `doctor`, from the kit's `createAppCli` alone. */
import { createAppCli } from "@flow-state-dev/app/host";
import { bootHost, bootKit } from "./app.mts";

createAppCli({
  app: "boot-app",
  kit: bootKit,
  defaultFolder: process.env.BOOT_APP_DEFAULT_FOLDER ?? "~/BootApp",
  start: (opened) => bootHost(opened),
}).run(process.argv);
