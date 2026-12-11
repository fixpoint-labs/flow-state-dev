/**
 * The app's page, built by the goal's run into `dist/`: a `FlowProvider`
 * naming the user, and the app's panels drawn where it wants plugins' fills.
 * It knows no fill.
 */
import { createRoot } from "react-dom/client";
import { FlowProvider } from "@flow-state-dev/react";
import { UiSlot } from "@flow-state-dev/app/react";

createRoot(document.getElementById("root")!).render(
  <FlowProvider userId="goal-user">
    <main>
      <h1>Notes</h1>
      <UiSlot kit="note-app" slot="panels" />
    </main>
  </FlowProvider>,
);
