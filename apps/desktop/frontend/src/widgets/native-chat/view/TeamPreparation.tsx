import { trackTranscriptWidth } from "../../../shared/lib/pane-size";
import { useState } from "react";
import { Pencil, RotateCw } from "lucide-react";
import type { TeamStart } from "../../../entities/session/model/team-selection-store";
import type { Attachment } from "../../../entities/session/model/types";
import { msg } from "../../../shared/i18n/use-translate";
import { Button } from "../../../shared/ui/button";
import { Icon } from "../../../shared/ui/Icon";
import { NativeChatNoticeRow } from "../transcript/NativeChatNoticeRow";
import { NativeChatTranscriptColumn } from "../transcript/NativeChatTranscriptColumn";
import { NativeChatLoadingSpinner } from "../transcript/NativeChatTurnActivityLine";
import { NativeChatUserBubble } from "../transcript/NativeChatUserBubble";
import { NativeChatUserMessageBody } from "../transcript/NativeChatUserMessageBody";

export function TeamPreparation({
  start,
  attachments,
  canRetry,
  onRetry,
  onEdit,
}: {
  start: TeamStart;
  attachments: Attachment[];
  canRetry: boolean;
  onRetry: () => void;
  onEdit: () => void;
}) {
  const [expanded, setExpanded] = useState(false);
  return (
    <div
      data-team-preparation={start.error ? "failed" : "pending"}
      ref={trackTranscriptWidth}
      data-native-chat-scroll
      className="scrollbar-sleek min-h-0 flex-1 overflow-y-auto [scrollbar-gutter:stable_both-edges]"
    >
      <div className="native-chat-transcript-inset overflow-x-clip px-3 pt-10 pb-8 sm:px-4">
        <NativeChatTranscriptColumn className="gap-6">
          <div
            data-native-chat-message-author="user"
            className="flex flex-col items-end"
          >
            <NativeChatUserBubble className="select-text">
              {attachments.length > 0 && (
                <div className="mb-1.5 flex flex-wrap gap-1.5">
                  {attachments.map((file, index) => (
                    <span className="attach-chip max-w-full" key={index}>
                      <Icon
                        name={file.kind === "diff" ? "diff" : "file"}
                        size={12}
                      />
                      <span className="truncate">
                        {file.label || file.path || file.kind}
                      </span>
                    </span>
                  ))}
                </div>
              )}
              <NativeChatUserMessageBody
                text={start.prompt}
                open={expanded}
                searching={false}
                onToggle={() => setExpanded(!expanded)}
                onRefold={() => setExpanded(false)}
              />
            </NativeChatUserBubble>
          </div>
          {start.error ? (
            <NativeChatNoticeRow
              tone="error"
              text={msg("Could not start the team.")}
              detail={start.error}
              footer={
                <div className="flex flex-wrap gap-2">
                  <Button size="xs" onClick={onRetry} disabled={!canRetry}>
                    <RotateCw /> {msg("Retry")}
                  </Button>
                  <Button size="xs" variant="outline" onClick={onEdit}>
                    <Pencil /> {msg("Edit message")}
                  </Button>
                </div>
              }
            />
          ) : (
            <div
              className="flex min-h-6 items-center gap-1.5 text-sm text-chat-foreground"
              role="status"
            >
              <NativeChatLoadingSpinner className="size-3.5 text-chat-foreground-faint" />
              {msg("Preparing team…")}
            </div>
          )}
        </NativeChatTranscriptColumn>
      </div>
    </div>
  );
}
