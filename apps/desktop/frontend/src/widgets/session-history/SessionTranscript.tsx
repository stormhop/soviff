import { SkeletonRows } from "../../shared/ui/skeleton";
import { msg } from "../../shared/i18n/use-translate";
import { useInfiniteQuery } from "@tanstack/react-query";
import { memo, useLayoutEffect, useRef } from "react";
import { Button } from "../../shared/ui/button";
import { api } from "../../shared/api/client";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "../../shared/ui/dialog";
import { DetachedTranscript } from "../native-chat/images/ChatGallery";
import { MarkdownContent } from "../native-chat/transcript/MarkdownContent";
import "../native-chat/transcript/transcript.css";
import "./transcript.css";

function roleLabel(value: string) {
  const role = value.toLowerCase();
  if (role === "user" || role === "you") return msg("You");
  if (role === "assistant" || role === "agent") return msg("Agent");
  if (role === "tool") return msg("Tool");
  if (role === "system") return msg("System");
  return msg("Session");
}

type LogMessage = { role: string; text: string };

const TranscriptPage = memo(function TranscriptPage({
  messages,
}: {
  messages: LogMessage[];
}) {
  return (
    <DetachedTranscript.Provider value>
      {messages.map((message, index) => (
        <div
          key={index}
          className="session-transcript-message"
          data-role={message.role.toLowerCase()}
        >
          <strong>{roleLabel(message.role)}</strong>
          <div className="session-transcript-text">
            {message.role.toLowerCase() === "assistant" ? <MarkdownContent text={message.text} /> : <p>{message.text}</p>}
          </div>
        </div>
      ))}
    </DetachedTranscript.Provider>
  );
});

export function SessionTranscript({
  ws,
  id,
  path,
  title,
  folder,
  close,
}: {
  ws: string;
  id?: string;
  path?: string;
  title: string;
  folder: string;
  close: () => void;
}) {
  const scrollRef = useRef<HTMLDivElement>(null);
  const messages = useInfiniteQuery({
    queryKey: ["session-transcript", ws, id, path],
    initialPageParam: 0,
    gcTime: 0,
    refetchOnWindowFocus: false,
    queryFn: ({ pageParam, signal }) =>
      api<LogMessage[]>(
        "sessions/transcript",
        { workspaceId: ws, id, path, offset: pageParam, action: "latest" },
        signal,
      ),
    getNextPageParam: (last, _all, offset) =>
      last.length === 50 ? offset + 50 : undefined,
  });
  const pages = messages.data?.pages;
  const hasMessages = !!pages?.[0]?.length;
  const anchor = useRef<number | null>(null);
  useLayoutEffect(() => {
    const el = scrollRef.current;
    if (!el || !pages) return;
    if (pages.length === 1) el.scrollTop = el.scrollHeight;
    else if (anchor.current !== null)
      el.scrollTop += el.scrollHeight - anchor.current;
    anchor.current = null;
  }, [pages]);
  async function loadEarlier() {
    const el = scrollRef.current;
    if (
      !el ||
      !messages.hasNextPage ||
      messages.isFetching ||
      anchor.current !== null
    )
      return;
    anchor.current = el.scrollHeight;
    const result = await messages.fetchNextPage();
    if (result.isError) anchor.current = null;
  }
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) close();
      }}
    >
      <DialogContent className="session-transcript-dialog">
        <DialogHeader>
          <DialogTitle className="line-clamp-2 pr-6 [overflow-wrap:anywhere]">
            {title}
          </DialogTitle>
          <DialogDescription className="line-clamp-2 break-all">{folder}</DialogDescription>
        </DialogHeader>
        <div className="session-transcript-toolbar">
          {messages.hasNextPage && (
            <Button
              size="xs"
              variant="outline"
              disabled={messages.isFetchingNextPage}
              onClick={() => void loadEarlier()}
            >
              {messages.isFetchingNextPage
                ? msg("Loading transcript…")
                : msg("Load earlier messages")}
            </Button>
          )}
          {hasMessages && (
            <Button
              size="xs"
              variant="outline"
              onClick={() => {
                const el = scrollRef.current;
                if (el)
                  el.scrollTo({ top: el.scrollHeight, behavior: "smooth" });
              }}
            >
              {msg("Jump to latest")}
            </Button>
          )}
        </div>
        <div
          ref={scrollRef}
          className="session-transcript-log native-chat-appearance"
          role="log"
          aria-label={msg("Session transcript")}
          aria-busy={messages.isFetching}
          onScroll={(event) => {
            if (event.currentTarget.scrollTop < 80) void loadEarlier();
          }}
        >
          {pages?.map((_, index) => {
            const i = pages.length - index - 1;
            return <TranscriptPage key={i} messages={pages[i]} />;
          })}
          {messages.isLoading && (
            <SkeletonRows label={msg("Loading transcript…")} rows={6} detail className="px-4" />
          )}
          {messages.data && !hasMessages && (
            <p className="session-transcript-state">
              {msg("No messages recorded yet.")}
            </p>
          )}
          {messages.error && (
            <div className="session-transcript-error" role="alert">
              <span>{msg("Could not load transcript")}</span>
              <Button
                size="xs"
                variant="outline"
                onClick={() =>
                  messages.isFetchNextPageError
                    ? void loadEarlier()
                    : void messages.refetch()
                }
              >
                {msg("Retry")}
              </Button>
            </div>
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
}
