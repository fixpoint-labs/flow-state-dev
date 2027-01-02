"use client";

import type { ComponentProps, HTMLAttributes, ReactElement } from "react";
import type { FileSource } from "@flow-state-dev/core/attachments";
import type { FileContent, MessageItem } from "@flow-state-dev/core/items";

import { Button } from "@/components/ui/button";
import {
  ButtonGroup,
  ButtonGroupText,
} from "@/components/ui/button-group";
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import { cn } from "@/lib/utils";
import { ChevronLeftIcon, ChevronRightIcon } from "lucide-react";
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { AttachmentPreview, attachmentReadUrl, sourcePreview } from "./attachments";
import { MessageResponse } from "./message-response";

export { MessageResponse, type MessageResponseProps } from "./message-response";

/** Neutral message role type — replaces UIMessage from "ai". */
export type MessageRole = "user" | "assistant" | "system" | "data" | "tool";

export type MessageProps = HTMLAttributes<HTMLDivElement> & {
  from: MessageRole;
};

export const MessageShell = ({ className, from, ...props }: MessageProps) => (
  <div
    data-testid="message"
    data-message-role={from}
    className={cn(
      "group flex w-full max-w-[95%] flex-col gap-2",
      from === "user" ? "is-user ml-auto justify-end mt-4 mb-6" : "is-assistant",
      className
    )}
    {...props}
  />
);

export type MessageContentProps = HTMLAttributes<HTMLDivElement>;

export const MessageContent = ({
  children,
  className,
  ...props
}: MessageContentProps) => (
  <div
    className={cn(
      "is-user:dark flex w-fit min-w-0 max-w-full flex-col gap-2 overflow-hidden text-base",
      "group-[.is-user]:ml-auto group-[.is-user]:rounded-lg group-[.is-user]:bg-secondary group-[.is-user]:px-4 group-[.is-user]:py-3 group-[.is-user]:text-foreground",
      "group-[.is-assistant]:text-foreground",
      className
    )}
    {...props}
  >
    {children}
  </div>
);

export type MessageActionsProps = ComponentProps<"div">;

export const MessageActions = ({
  className,
  children,
  ...props
}: MessageActionsProps) => (
  <div className={cn("flex items-center gap-1", className)} {...props}>
    {children}
  </div>
);

export type MessageActionProps = ComponentProps<typeof Button> & {
  tooltip?: string;
  label?: string;
};

export const MessageAction = ({
  tooltip,
  children,
  label,
  variant = "ghost",
  size = "icon-sm",
  ...props
}: MessageActionProps) => {
  const button = (
    <Button size={size} type="button" variant={variant} {...props}>
      {children}
      <span className="sr-only">{label || tooltip}</span>
    </Button>
  );

  if (tooltip) {
    return (
      <TooltipProvider>
        <Tooltip>
          <TooltipTrigger asChild>{button}</TooltipTrigger>
          <TooltipContent>
            <p>{tooltip}</p>
          </TooltipContent>
        </Tooltip>
      </TooltipProvider>
    );
  }

  return button;
};

interface MessageBranchContextType {
  currentBranch: number;
  totalBranches: number;
  goToPrevious: () => void;
  goToNext: () => void;
  branches: ReactElement[];
  setBranches: (branches: ReactElement[]) => void;
}

const MessageBranchContext = createContext<MessageBranchContextType | null>(
  null
);

const useMessageBranch = () => {
  const context = useContext(MessageBranchContext);

  if (!context) {
    throw new Error(
      "MessageBranch components must be used within MessageBranch"
    );
  }

  return context;
};

export type MessageBranchProps = HTMLAttributes<HTMLDivElement> & {
  defaultBranch?: number;
  onBranchChange?: (branchIndex: number) => void;
};

export const MessageBranch = ({
  defaultBranch = 0,
  onBranchChange,
  className,
  ...props
}: MessageBranchProps) => {
  const [currentBranch, setCurrentBranch] = useState(defaultBranch);
  const [branches, setBranches] = useState<ReactElement[]>([]);

  const handleBranchChange = useCallback(
    (newBranch: number) => {
      setCurrentBranch(newBranch);
      onBranchChange?.(newBranch);
    },
    [onBranchChange]
  );

  const goToPrevious = useCallback(() => {
    const newBranch =
      currentBranch > 0 ? currentBranch - 1 : branches.length - 1;
    handleBranchChange(newBranch);
  }, [currentBranch, branches.length, handleBranchChange]);

  const goToNext = useCallback(() => {
    const newBranch =
      currentBranch < branches.length - 1 ? currentBranch + 1 : 0;
    handleBranchChange(newBranch);
  }, [currentBranch, branches.length, handleBranchChange]);

  const contextValue = useMemo<MessageBranchContextType>(
    () => ({
      branches,
      currentBranch,
      goToNext,
      goToPrevious,
      setBranches,
      totalBranches: branches.length,
    }),
    [branches, currentBranch, goToNext, goToPrevious]
  );

  return (
    <MessageBranchContext.Provider value={contextValue}>
      <div
        className={cn("grid w-full gap-2 [&>div]:pb-0", className)}
        {...props}
      />
    </MessageBranchContext.Provider>
  );
};

export type MessageBranchContentProps = HTMLAttributes<HTMLDivElement>;

export const MessageBranchContent = ({
  children,
  ...props
}: MessageBranchContentProps) => {
  const { currentBranch, setBranches, branches } = useMessageBranch();
  const childrenArray = useMemo(
    () => (Array.isArray(children) ? children : [children]),
    [children]
  );

  // Use useEffect to update branches when they change
  useEffect(() => {
    if (branches.length !== childrenArray.length) {
      setBranches(childrenArray);
    }
  }, [childrenArray, branches, setBranches]);

  return childrenArray.map((branch, index) => (
    <div
      className={cn(
        "grid gap-2 overflow-hidden [&>div]:pb-0",
        index === currentBranch ? "block" : "hidden"
      )}
      key={branch.key}
      {...props}
    >
      {branch}
    </div>
  ));
};

export type MessageBranchSelectorProps = ComponentProps<typeof ButtonGroup>;

export const MessageBranchSelector = ({
  className,
  ...props
}: MessageBranchSelectorProps) => {
  const { totalBranches } = useMessageBranch();

  // Don't render if there's only one branch
  if (totalBranches <= 1) {
    return null;
  }

  return (
    <ButtonGroup
      className={cn(
        "[&>*:not(:first-child)]:rounded-l-md [&>*:not(:last-child)]:rounded-r-md",
        className
      )}
      orientation="horizontal"
      {...props}
    />
  );
};

export type MessageBranchPreviousProps = ComponentProps<typeof Button>;

export const MessageBranchPrevious = ({
  children,
  ...props
}: MessageBranchPreviousProps) => {
  const { goToPrevious, totalBranches } = useMessageBranch();

  return (
    <Button
      aria-label="Previous branch"
      disabled={totalBranches <= 1}
      onClick={goToPrevious}
      size="icon-sm"
      type="button"
      variant="ghost"
      {...props}
    >
      {children ?? <ChevronLeftIcon size={14} />}
    </Button>
  );
};

export type MessageBranchNextProps = ComponentProps<typeof Button>;

export const MessageBranchNext = ({
  children,
  ...props
}: MessageBranchNextProps) => {
  const { goToNext, totalBranches } = useMessageBranch();

  return (
    <Button
      aria-label="Next branch"
      disabled={totalBranches <= 1}
      onClick={goToNext}
      size="icon-sm"
      type="button"
      variant="ghost"
      {...props}
    >
      {children ?? <ChevronRightIcon size={14} />}
    </Button>
  );
};

export type MessageBranchPageProps = HTMLAttributes<HTMLSpanElement>;

export const MessageBranchPage = ({
  className,
  ...props
}: MessageBranchPageProps) => {
  const { currentBranch, totalBranches } = useMessageBranch();

  return (
    <ButtonGroupText
      className={cn(
        "border-none bg-transparent text-muted-foreground shadow-none",
        className
      )}
      {...props}
    >
      {currentBranch + 1} of {totalBranches}
    </ButtonGroupText>
  );
};

export type MessageToolbarProps = ComponentProps<"div">;

export const MessageToolbar = ({
  className,
  children,
  ...props
}: MessageToolbarProps) => (
  <div
    className={cn(
      "mt-4 flex w-full items-center justify-between gap-4",
      className
    )}
    {...props}
  >
    {children}
  </div>
);

function extractMessageText(item: MessageItem): string {
  return (item.content ?? [])
    .filter((c) => c.type === "output_text")
    .map((c) => c.text)
    .join("\n\n");
}

/**
 * Reads one file's bytes for a thumbnail. Give it when the server authenticates
 * by headers a plain `<img>` request can't carry, for example through the
 * client's own `fetcher`.
 */
export type ReadMessageFile = (file: FileContent, url: string) => Promise<Blob>;

/** An image read through `readFile`, shown from a local object URL. */
function ReadThumbnail({ file, url, readFile }: { file: FileContent; url: string; readFile: ReadMessageFile }) {
  const [state, setState] = useState<{ src?: string; failed: boolean }>({ failed: false });
  // The latest read and file, so an inline `readFile` or a rebuilt item doesn't read the bytes again.
  const latest = useRef({ file, readFile });
  latest.current = { file, readFile };
  useEffect(() => {
    let live = true;
    let objectUrl: string | undefined;
    latest.current.readFile(latest.current.file, url).then(
      (blob) => {
        if (!live) return;
        objectUrl = URL.createObjectURL(blob);
        setState({ src: objectUrl, failed: false });
      },
      () => live && setState({ failed: true }),
    );
    return () => {
      live = false;
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [url]);
  return <AttachmentPreview filename={file.filename ?? "file"} mediaType={file.mediaType} src={state.src} unavailable={state.failed} />;
}

/**
 * The files a person's line carries: a thumbnail for each image, read through
 * the server's read route, and a chip for anything else. `readBase` is where
 * the server's API is mounted when it isn't this page's origin. `readFile`
 * reads a thumbnail's bytes when a plain `<img>` request can't authenticate.
 * A file made from one of the app's own items shows that item's title, and
 * `onOpenSource` opens it.
 */
export function MessageFiles({ files, readBase, readFile, onOpenSource }: { files: FileContent[]; readBase?: string; readFile?: ReadMessageFile; onOpenSource?: (source: FileSource) => void }) {
  if (files.length === 0) return null;
  return (
    <ul aria-label="Attached files" className="flex flex-wrap justify-end gap-2">
      {files.map((file, i) => {
        const url = attachmentReadUrl(file.data, readBase);
        return (
          <li key={`${i}-${file.data}`}>
            {readFile !== undefined && url !== undefined && file.mediaType.startsWith("image/") ? (
              <ReadThumbnail file={file} url={url} readFile={readFile} />
            ) : (
              <AttachmentPreview filename={file.filename ?? "file"} mediaType={file.mediaType} src={url} {...sourcePreview(file.source, onOpenSource)} />
            )}
          </li>
        );
      })}
    </ul>
  );
}

export function Message({ item, readBase, readFile }: { item: MessageItem; readBase?: string; readFile?: ReadMessageFile }) {
  if (item.role !== "user" && item.role !== "assistant") return null;
  const text = extractMessageText(item);
  const files =
    item.role === "user"
      ? (item.content ?? []).filter((c): c is FileContent => c.type === "file")
      : [];
  if (!text && files.length === 0) return null;
  return (
    <MessageShell from={item.role as "user" | "assistant"}>
      <MessageFiles files={files} readBase={readBase} readFile={readFile} />
      {text && (
        <MessageContent>
          {item.role === "user" ? (
            <p className="whitespace-pre-wrap text-base">{text}</p>
          ) : (
            <MessageResponse>{text}</MessageResponse>
          )}
        </MessageContent>
      )}
    </MessageShell>
  );
}
