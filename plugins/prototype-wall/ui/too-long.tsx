/** Says by how much a text is too long, while it is typed. Nothing is cut. */
export const TooLong = ({ what, text, most }: { what?: string; text: string; most: number }) =>
  text.trim().length > most ? (
    <small role="status" className="pw-long">
      {what === undefined ? "" : `${what}: `}
      {text.trim().length.toLocaleString("en")} characters. There is space for {most.toLocaleString("en")}.
    </small>
  ) : null;
