/** Voice Print as a page (`teammates.pages`). What is open is in the address, as `item`. */
import { useCallback, useRef } from "react";
import { VoicePrint } from "./voice-print";

export default function MainPage({ item, openPage }: { item?: string; openPage: (key: string, item?: string) => void }) {
  const latest = useRef(openPage);
  latest.current = openPage;
  const go = useCallback((at: string) => latest.current("voice-print", at), []);
  return (
    <div className="vp-page">
      <VoicePrint at={item} go={go} wide />
    </div>
  );
}
