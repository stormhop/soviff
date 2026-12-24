import { SkeletonRows } from "../../shared/ui/skeleton";
import { msg } from "../../shared/i18n/use-translate";
import { useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { api } from "../../shared/api/client";
import { Button } from "../../shared/ui/button";
import { confirmAction } from "../../shared/ui/confirm-dialog";

type Session = { id: string; title: string; cwd: string; exited: boolean };

export function SessionSettings() {
  const [expanded, show] = useState(false);
  const list = useQuery({
    queryKey: ["terminal-sessions"],
    queryFn: () => api<Session[]>("pty/list"),
    enabled: expanded,
    refetchInterval: expanded ? 3000 : false,
  });
  const kill = useMutation({
    mutationFn: (id?: string) =>
      id ? api("pty/close", { id }) : api("pty/kill-all"),
    onSuccess: () => list.refetch(),
  });

  async function stop(session?: Session) {
    if (
      await confirmAction({
        title: session
          ? msg("Kill {{v0}}?", { v0: session.title || "terminal" })
          : msg("Kill all terminal sessions?"),
        confirmLabel: session ? msg("Kill session") : msg("Kill all"),
        destructive: true,
      })
    )
      kill.mutate(session?.id);
  }

  return (
    <div className="space-y-3 py-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-xs text-muted-foreground">{msg("Review terminal sessions running on this computer.")}</p>
        <Button
          size="sm"
          variant="outline"
          onClick={() => show(!expanded)}
          aria-expanded={expanded}
        >
          {expanded ? msg("Hide sessions") : msg("Manage sessions")}
        </Button>
      </div>
      {expanded && (
        <>
          {list.isPending && (
            <SkeletonRows label={msg("Loading sessions…")} rows={3} detail />
          )}
          {list.data?.length === 0 && (
            <p className="text-sm text-muted-foreground">{msg("No sessions")}</p>
          )}
          {!!list.data?.length && (
            <>
              <ul className="max-h-64 divide-y divide-border overflow-y-auto scrollbar-sleek">
                {list.data.map((s) => (
                  <li
                    key={s.id}
                    className="flex items-center justify-between gap-2 py-2 text-sm"
                  >
                    <div className="min-w-0">
                      <div>
                        {s.title || msg("Terminal")}{" "}
                        <span className="text-xs text-muted-foreground">
                          · {s.exited ? msg("Exited") : msg("Running")}
                        </span>
                      </div>
                      <p className="truncate text-xs text-muted-foreground">
                        {s.cwd}
                      </p>
                    </div>
                    {!s.exited && (
                      <Button
                        size="sm"
                        variant="outline"
                        disabled={kill.isPending}
                        onClick={() => void stop(s)}
                      >
                        {msg("Kill session")}
                      </Button>
                    )}
                  </li>
                ))}
              </ul>
              {list.data.some((s) => !s.exited) && (
                <Button
                  size="sm"
                  variant="outline"
                  className="text-destructive hover:text-destructive"
                  disabled={kill.isPending}
                  onClick={() => void stop()}
                >
                  {msg("Kill all sessions")}
                </Button>
              )}
            </>
          )}
        </>
      )}
      {(kill.error || list.error) && (
        <p role="alert" className="text-sm text-destructive">
          {String(kill.error || list.error)}
        </p>
      )}
    </div>
  );
}
