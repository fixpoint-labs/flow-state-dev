/**
 * The DevTool's own page, which its tab frames (`devtool-fills/page.ts`): the panel over the server
 * Workstation is served from, as the user the page was served for, on the session `?session=` names.
 * It opens in the theme Workstation is drawn in, until the viewer picks one in the panel.
 */
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { DevToolPanel, readBasePath, readBearerToken, readSessionAddress, readUserId } from "@flow-state-dev/devtool/react";
import "@flow-state-dev/devtool/react/styles.css";
import { shareKeysWith } from "./lib/keys";
import { initialTheme } from "./lib/theme";

if (window.parent !== window) shareKeysWith(window.parent);

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <DevToolPanel
      userId={readUserId()}
      bearerToken={readBearerToken()}
      baseUrl={readBasePath()}
      userIdControl="host"
      openSessionId={readSessionAddress()}
      defaultTheme={initialTheme()}
      className="h-screen"
    />
  </StrictMode>,
);
