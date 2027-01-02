import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { createClient } from "@flow-state-dev/client";
import { readBasePath, readBearerToken, readUserId, withBearerToken } from "@flow-state-dev/devtool/react";
import { provideHostLibraries, withStartSecret } from "@flow-state-dev/app/react";
import * as workforce from "@flow-state-dev/workforce/browser";
import { AppProvider } from "./app";
import * as coderSettings from "./components/coder-settings";
import * as sidebarBodies from "./components/sidebar-bodies";
import * as pluginUi from "../plugin-ui";
import { App } from "./components/App";
import { PluginCards } from "./components/lines";
import { onCaughtError } from "./components/ReplyButtons";
import * as work from "./components/work";
import { DesktopPacks } from "./components/DesktopPacks";
import { renameFormerKeys } from "./lib/former-keys";
import { applyTheme, initialTheme } from "./lib/theme";
import "./styles.css";

// The served lab, as the user the page was served for: one client, which every package hook shares,
// and the connection it was served with, for a line's files and react's own hooks. Every admin request
// carries the start secret `flow-state start` opened the page with (FIX-3227).
const connection = { basePath: readBasePath(), fetcher: withStartSecret(withBearerToken(readBearerToken())) };
const client = createClient({ userId: readUserId(), baseUrl: connection.basePath, fetcher: connection.fetcher });

provideHostLibraries({
  // What a plugin's screen reads the team, its tasks and its conversations with.
  "@flow-state-dev/workforce/browser": workforce,
  // The parts a plugin's screen draws with, and its reads and actions.
  "@flow-state-dev/workstation/plugin-ui": pluginUi,
  // The sidebar's built-in tabs and the coding part of the teammate forms are fills that read the page's own bodies: the same module, not a copy (`kit.mts`).
  "@flow-state-dev/workstation/sidebar": sidebarBodies,
  "@flow-state-dev/workstation/coder": coderSettings,
  "@flow-state-dev/workstation/work": work,
});

renameFormerKeys();
// The theme is set before the first paint, so the page never flashes the other one.
applyTheme(initialTheme());

createRoot(document.getElementById("root")!, { onCaughtError }).render(
  <StrictMode>
    <AppProvider client={client} connection={connection}>
      {/* Plugins' cards join Workstation's own lines, for everything that decides or draws one. */}
      <PluginCards>
        <App />
        {/* A pack opened or dropped on the desktop app; nothing outside it. */}
        <DesktopPacks />
      </PluginCards>
    </AppProvider>
  </StrictMode>,
);
