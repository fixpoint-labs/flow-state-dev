/**
 * The app's Settings screen, built once by the run: one plugin settings page
 * per plugin the admin flow lists. It knows no plugin and imports none.
 */
import { createRoot } from "react-dom/client";
import { FlowProvider } from "@flow-state-dev/react";
import { PluginSettingsPage, SettingsStatus, useAppSettings } from "@flow-state-dev/app/react";

function Settings() {
  const { plugins, failure } = useAppSettings();
  if (failure !== undefined) return <p role="alert">Settings didn't load: {failure}</p>;
  return (
    <>
      <SettingsStatus />
      {(plugins ?? []).map((p) => (
        <PluginSettingsPage key={`${p.scope}:${p.name}`} plugin={p.name} scope={p.scope} />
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
