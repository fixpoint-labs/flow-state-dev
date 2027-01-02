/**
 * Base properties shared by all content types.
 * `ephemeral` content is streamed to the client via SSE but stripped
 * before items are persisted to the store, avoiding storage of large
 * binary payloads like audio.
 */
export type ContentBase = {
  ephemeral?: boolean;
};

export type OutputTextContent = ContentBase & {
  type: "output_text";
  text: string;
  annotations?: Array<Record<string, unknown>>;
};

export type ReasoningTextContent = ContentBase & {
  type: "reasoning_text";
  text: string;
};

export type RefusalContent = ContentBase & {
  type: "refusal";
  text: string;
};

/**
 * The thing in an app a file's content was copied from: the page that shows it,
 * its id there, and its title. Whoever sends the file writes this, so it names
 * a place in the app and grants nothing. The framework carries it and never
 * reads it, and no model is sent it.
 */
export type FileSource = {
  page: string;
  item: string;
  title: string;
};

export type FileContent = ContentBase & {
  type: "file";
  mediaType: string;
  data: string;
  filename?: string;
  source?: FileSource;
};

/**
 * `value` as a file, with the fields a file carries along and nothing else, or
 * `undefined` when it isn't one. Every step that hands a message's file on
 * copies it here, so a field is kept by all of them or by none. `ephemeral`
 * is left behind: a sender's would drop the file from the stored message. So is
 * a `source` that isn't one.
 */
export function fileContentFrom(value: unknown): FileContent | undefined {
  const file = value as Partial<FileContent> | null | undefined;
  if (file?.type !== "file" || typeof file.mediaType !== "string" || typeof file.data !== "string") return undefined;
  const source = file.source as Partial<FileSource> | null | undefined;
  return {
    type: "file",
    mediaType: file.mediaType,
    data: file.data,
    ...(typeof file.filename === "string" ? { filename: file.filename } : {}),
    ...(typeof source?.page === "string" && typeof source.item === "string" && typeof source.title === "string"
      ? { source: { page: source.page, item: source.item, title: source.title } }
      : {})
  };
}

export type OutputAudioContent = ContentBase & {
  type: "output_audio";
  audio: string;
  mediaType: string;
  transcript?: string;
};

export type Content =
  | OutputTextContent
  | ReasoningTextContent
  | RefusalContent
  | FileContent
  | OutputAudioContent;

/**
 * Returns true if a content part should not be persisted to the store.
 */
export function isEphemeralContent(content: Content): boolean {
  return content.ephemeral === true;
}
