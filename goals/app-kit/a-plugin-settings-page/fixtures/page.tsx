/**
 * The app's Settings screen, built once by the run: one plugin settings page
 * per plugin the admin flow lists. It knows no plugin and imports none.
 */
import { createRoot } from "react-dom/client";
import { FlowProvider } from "@flow-state-dev/react";
import { PluginSettingsPage, SettingsStatus, useAppSettings } from "@flow-state-dev/app/react";

function Settings() {
  // One read at the screen's root; each piece is handed what it shows.
  const { plugins, changed, lastFailure, failure, refresh } = useAppSettings();
  if (failure !== undefined) return <p role="alert">Settings didn't load: {failure}</p>;
  if (plugins === undefined) return <p>Loading…</p>;
  return (
    <>
      <SettingsStatus changed={changed} lastFailure={lastFailure} onCleared={refresh} />
      {plugins.map((p) => (
        <PluginSettingsPage key={`${p.scope}:${p.name}`} listed={p} onSaved={refresh} />
      ))}
    </>
  );
}

const who = /(?:^|;\s*)goal-session=([^;]+)/.exec(document.cookie)?.[1] ?? "nobody";
createRoot(document.getElementById("root")!).render(
  <FlowProvider userId={who}>
    <main>
      <h1>Plugins</h1>
      <Settings />
    </main>
  </FlowProvider>,
);
