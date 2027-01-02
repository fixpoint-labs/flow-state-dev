/** Follow-ups in the main area (`workstation.pages`). The open promise is in the address, so a reload, Back and a link land on it. */
import { FollowUps } from "./desk";

export default function MainPage({ item, openPage }: { item?: string; openPage: (key: string, item?: string) => void }) {
  return (
    <div className="fu-page">
      <FollowUps item={item} onItem={(next) => openPage("follow-ups", next)} />
    </div>
  );
}
