import { msg } from "../../../shared/i18n/use-translate";
import { useEffect, useState } from "react";
import { Icon } from "../../../shared/ui/Icon";

export function NativeChatWorkingStatus({
  startedAt,
  liveLabel,
}: {
  startedAt?: string;
  liveLabel?: string;
}) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const id = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, []);
  const startMs = startedAt ? Date.parse(startedAt) : NaN;
  const elapsedSec = Number.isFinite(startMs) ? Math.max(0, Math.floor((now - startMs) / 1000)) : 0;
  const mins = Math.floor(elapsedSec / 60);
  const secs = elapsedSec % 60;
  const elapsed = elapsedSec > 0 ? (mins ? msg("{{minutes}}m {{seconds}}s", { minutes: mins, seconds: secs }) : msg("{{value}}s", { value: secs })) : "";
  return (
    <div className="mt-2" data-native-chat-turn-activity="true">
      <div
        data-native-chat-disclosure
        className="group flex min-h-7 min-w-0 items-center gap-1.5 rounded-md py-0.5 text-left text-xs leading-relaxed text-chat-foreground-faint tabular-nums"
      >
        <Icon name="bulb" size={14} />
        <span className="shimmer font-medium">
          {elapsed ? msg("Working for {{v0}}", { v0: elapsed }) : msg("Working…")}
        </span>
        {liveLabel && (
          <span className="min-w-0 truncate text-chat-foreground-faint/80">
            · {liveLabel}
          </span>
        )}
      </div>
    </div>
  );
}
