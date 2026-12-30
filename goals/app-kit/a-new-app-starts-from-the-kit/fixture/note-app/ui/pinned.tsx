/** The plugin's fill: what it draws in the app's panels, with the user the page names. */
import { useFlowContext } from "@flow-state-dev/react";

export default function Pinned() {
  const { userId } = useFlowContext();
  return <p>pinned notes for {userId}</p>;
}
