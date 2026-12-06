import { Hourglass, Loader2 } from "lucide-react";
import { msg } from "../../../shared/i18n/use-translate";

export function NativeChatLoadingCue() {
  return (
    <div
      role="status"
      aria-label={msg("Loading chat")}
      data-native-chat-loading-cue="true"
      className="flex h-full min-h-0 w-full flex-1 items-center justify-center bg-chat-pane animate-in fade-in delay-250 [--tw-animation-fill-mode:backwards]"
    >
      <Loader2 aria-hidden="true" className="size-5 animate-spin text-chat-foreground-faint motion-reduce:hidden" />
      <Hourglass aria-hidden="true" className="size-5 text-chat-foreground-faint motion-safe:hidden" />
    </div>
  );
}
