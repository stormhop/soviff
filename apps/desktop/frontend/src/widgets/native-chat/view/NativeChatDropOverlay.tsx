import { Paperclip } from "lucide-react";
import { useLanguage } from "../../../shared/i18n/language";
import { msg } from "../../../shared/i18n/use-translate";

export function NativeChatDropOverlay() {
  useLanguage();
  return (
    <div
      data-native-chat-drop-overlay="true"
      className="pointer-events-none absolute inset-0 z-30 flex items-center justify-center bg-chat-canvas/80"
    >
      <div className="flex flex-col items-center gap-1 rounded-xl border border-dashed border-foreground/30 bg-card px-8 py-5 text-center shadow-floating">
        <span className="mb-1 flex size-9 items-center justify-center rounded-full bg-foreground/10">
          <Paperclip className="size-4.5" />
        </span>
        <span className="text-sm font-medium">
          {msg("Drop to attach to this chat")}
        </span>
        <span className="text-xs text-muted-foreground">
          {msg("Files are added to your message as paths the agent can read.")}
        </span>
      </div>
    </div>
  );
}
