import { msg } from "../../shared/i18n/use-translate";
import { useInfiniteQuery } from "@tanstack/react-query";
import { api } from "../../shared/api/client";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "../../shared/ui/dialog";

export function roleLabel(value: string) {
  const role = value.toLowerCase();
  if (role === "user" || role === "you") return msg("You");
  if (role === "assistant" || role === "agent") return msg("Agent");
  if (role === "tool") return msg("Tool");
  if (role === "system") return msg("System");
  return msg("Session");
}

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
  const messages = useInfiniteQuery({
    queryKey: ["session-transcript", ws, id, path],
    initialPageParam: 0,
    queryFn: ({ pageParam, signal }) =>
      api<{ role: string; text: string }[]>(
        "sessions/transcript",
        { workspaceId: ws, id, path, offset: pageParam },
        signal,
      ),
    getNextPageParam: (last, _all, offset) => (last.length === 50 ? offset + last.length : undefined),
  });
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) close();
      }}
    >
      <DialogContent className="flex max-h-[85vh] min-w-0 flex-col sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription className="break-all">{folder}</DialogDescription>
        </DialogHeader>
        <div
          className="min-h-0 overflow-y-auto"
          role="log"
          aria-label={msg("Session transcript")}
          aria-busy={messages.isFetching}
        >
          {messages.data?.pages.flat().map((message, index) => (
            <div key={index} className="border-t border-border py-3">
              <strong className="text-xs">{roleLabel(message.role)}</strong>
              <p className="mt-1 whitespace-pre-wrap break-words text-sm select-text">{message.text}</p>
            </div>
          ))}
          {messages.data?.pages[0]?.length === 0 && <p>{msg("No messages recorded yet.")}</p>}
          {messages.error && <p role="alert">{messages.error.message}</p>}
          {messages.hasNextPage && (
            <button
              className="rs-btn"
              disabled={messages.isFetchingNextPage}
              onClick={() => void messages.fetchNextPage()}
            >
              {msg("Show more messages")}
            </button>
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
}
