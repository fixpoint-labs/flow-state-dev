/** The page that opens one paper: its title, its text, and *Use in a conversation*. */
import { Component, type ReactNode } from "react";
import { Screen, UseInConversation, useLive, type WorkstationLinks } from "@flow-state-dev/workstation/plugin-ui";

/** On a Workstation from before the button, the rest of the page still draws. */
class Apart extends Component<{ children: ReactNode }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError = () => ({ failed: true });
  render() {
    return this.state.failed ? null : this.props.children;
  }
}

export default function Page({ item }: WorkstationLinks & { readonly item?: string }) {
  const one = useLive<{ title: string; text: string }>("cabinet-papers", "open", { id: item ?? "" }, { enabled: item !== undefined }).value;
  if (item === undefined || one === undefined) return <Screen>Nothing open.</Screen>;
  return (
    <Screen>
      <h2>{one.title}</h2>
      <Apart>
        <UseInConversation mention="papers" item={item} title={one.title} />
      </Apart>
      <pre data-text="">{one.text}</pre>
    </Screen>
  );
}
