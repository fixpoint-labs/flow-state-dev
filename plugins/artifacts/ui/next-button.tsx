/** The button that saves a reply as the next version (`workstation.replyButtons`). */
import KeepButton, { type ReplyProps } from "./keep-button";

export default function NextButton(props: ReplyProps) {
  return <KeepButton {...props} next />;
}
