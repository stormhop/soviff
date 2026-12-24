import { msg } from "../../../shared/i18n/use-translate";
import { Bone } from "../../../shared/ui/skeleton";

export function NativeChatLoadingCue({ label = msg("Loading chat") }: { label?: string }) {
  return (
    <div
      role="status"
      aria-label={label}
      data-native-chat-loading-cue="true"
      className="flex h-full min-h-0 w-full flex-1 justify-center overflow-hidden bg-chat-pane px-6 pt-16 animate-in fade-in delay-250 [--tw-animation-fill-mode:backwards]"
    >
      <div className="grid w-full max-w-3xl content-start gap-8" aria-hidden="true">
        {[0, 1].map((turn) => (
          <div key={turn} className="grid gap-8">
            <Bone className="h-11 w-2/5 justify-self-end rounded-xl" />
            <div className="grid gap-2.5"><Bone className="h-3 w-full" /><Bone className="h-3 w-11/12" /><Bone className="h-3 w-3/5" /></div>
          </div>
        ))}
      </div>
    </div>
  );
}
