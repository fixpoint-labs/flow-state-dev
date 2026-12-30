/**
 * The app's Settings screen, built by the goal's run into `dist/`: the kit's
 * status line over the admin flow's settings view, nothing of its own.
 */
import { createRoot } from "react-dom/client";
import { FlowProvider } from "@flow-state-dev/react";
import { SettingsStatus, useAppSettings } from "@flow-state-dev/app/react";

function Settings() {
  const { changed, lastFailure, failure, refresh } = useAppSettings();
  if (failure !== undefined) return <p role="alert">Settings didn't load: {failure}</p>;
  return <SettingsStatus changed={changed} lastFailure={lastFailure} onCleared={refresh} />;
}

createRoot(document.getElementById("root")!).render(
  <FlowProvider userId="goal">
    <main>
      <h1>Settings</h1>
      <Settings />
    </main>
  </FlowProvider>,
);
