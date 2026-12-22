import { ArrowDown } from "lucide-react";
import { msg } from "../../../shared/i18n/use-translate";
import { Hint } from "../../../shared/ui/Hint";

export function NativeChatJumpToLatest({ visible, onJump, label = msg("Jump to latest") }: { visible: boolean; onJump: () => void; label?: string }) {
  return (
    <Hint label={label} side="top">
      <button
        type="button"
        aria-label={label}
        inert={!visible}
        data-shown={visible}
        data-native-chat-jump-latest=""
        className="native-chat-jump"
        onMouseDown={(event) => event.preventDefault()}
        onClick={onJump}
      >
        <ArrowDown className="size-4" />
      </button>
    </Hint>
  );
}
