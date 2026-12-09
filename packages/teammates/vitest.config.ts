import { fileURLToPath } from "node:url";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vitest/config";

/** The lab's tests: the screen on fixtures in a DOM. */
export default defineConfig({
  plugins: [react()],
  resolve: { alias: { "@": fileURLToPath(new URL("./src", import.meta.url)) } },
  test: {
    include: ["test/**/*.test.{ts,tsx}"],
    environment: "node",
    // A kit's code loads through Node's own loader, as it does in the command.
    server: { deps: { external: [/server\/kits\/native-import\.ts$/] } },
  },
});
