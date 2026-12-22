import { useEffect, useState } from "react";
import { msg } from "../../../shared/i18n/use-translate";

export const quietAfterMs = 5 * 60_000;

export function SubagentQuiet({ since }: { since?: string }) {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    if (!since) return;
    setNow(Date.now());
    const timer = window.setInterval(() => setNow(Date.now()), 30_000);
    return () => window.clearInterval(timer);
  }, [since]);
  const quiet = since ? now - Date.parse(since) : 0;
  if (!(quiet >= quietAfterMs)) return null;
  const minutes = Math.floor(quiet / 60_000);
  return (
    <span data-subagent-quiet="" className="shrink-0 rounded bg-status-warning/15 px-1.5 py-0.5 text-3xs font-medium leading-none text-status-warning-text">
      {minutes < 60
        ? msg("No activity for {{count}} min", { count: minutes })
        : msg("No activity for {{count}} h", { count: Math.floor(minutes / 60) })}
    </span>
  );
}
