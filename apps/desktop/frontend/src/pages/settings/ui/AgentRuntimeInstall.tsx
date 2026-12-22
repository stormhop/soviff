import { msg } from "../../../shared/i18n/use-translate";
import { useMutation, useQuery } from "@tanstack/react-query";
import { Loader2, MoreHorizontal } from "lucide-react";
import { api } from "../../../shared/api/client";
import { queryClient } from "../../../shared/api/query-client";
import { Button } from "../../../shared/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "../../../shared/ui/dropdown-menu";
import { Progress } from "../../../shared/ui/progress";

export type RuntimeStatus = {
  phase?: "checking" | "downloading" | "extracting" | "verifying" | "cancelling" | "cancelled" | "failed";
  external?: boolean;
  version?: string;
  latest?: string;
  updateAvailable?: boolean;
  operation?: string;
  downloaded?: number;
  total?: number;
  error?: string;
};

const statusKey = ["agent-runtime-status"];

export function isRuntimeRunning(status?: RuntimeStatus) {
  return Boolean(status?.phase && status.phase !== "failed" && status.phase !== "cancelled");
}

export function useAgentRuntimeStatus() {
  return useQuery({
    queryKey: statusKey,
    queryFn: ({ signal }) => api<Record<string, RuntimeStatus>>("agent/runtime-status", {}, signal),
    refetchInterval: (query) => Object.values(query.state.data ?? {}).some(isRuntimeRunning) ? 400 : false,
  });
}

export type RuntimeActionInput = "install" | "update" | "remove" | { cancel: string };

export function useAgentRuntimeAction(
  kind: string,
  callbacks?: { onRemoved?: () => void; onError?: (error: unknown) => void },
) {
  return useMutation({
    mutationFn: (action: RuntimeActionInput) => {
      if (action === "remove") {
        return api("agent/runtime-remove", { provider: kind });
      }
      if (typeof action === "string") {
        return api("agent/runtime-install", { provider: kind, action });
      }
      return api("agent/runtime-cancel", { provider: kind, id: action.cancel });
    },
    onSuccess: (_data, action) => {
      void queryClient.invalidateQueries({ queryKey: statusKey });
      if (action === "remove") {
        callbacks?.onRemoved?.();
      }
    },
    onError: (error) => {
      callbacks?.onError?.(error);
    },
  });
}

function megabytes(bytes: number) {
  return (bytes / 1_000_000).toFixed(1);
}

export function runtimeDownload(status: RuntimeStatus) {
  const loaded = status.downloaded ?? 0;
  const total = status.total ?? 0;
  return status.phase === "downloading" && total > 0 ? Math.min(100, (loaded / total) * 100) : undefined;
}

export function runtimePhase(status: RuntimeStatus) {
  const loaded = megabytes(status.downloaded ?? 0);
  switch (status.phase) {
    case "checking": return msg("Checking for the latest release…");
    case "downloading": return status.total
      ? msg("Downloading {{loaded}} MB of {{total}} MB", { loaded, total: megabytes(status.total) })
      : msg("Downloading {{loaded}} MB", { loaded });
    case "extracting": return msg("Unpacking…");
    case "verifying": return msg("Verifying…");
    case "cancelling": return msg("Cancelling…");
    case "cancelled": return msg("Installation cancelled.");
    default: return "";
  }
}

export function AgentRuntimeInstall({
  name,
  status,
  commandOverride,
  action,
}: {
  name: string;
  status: RuntimeStatus;
  commandOverride: boolean;
  action: ReturnType<typeof useAgentRuntimeAction>;
}) {
  const active = isRuntimeRunning(status);
  const busy = action.isPending || active;
  const progress = runtimeDownload(status);
  const error = status.error || (action.error instanceof Error ? action.error.message : "");
  const externalOnly = commandOverride || Boolean(status.external);
  const settled = status.version
    ? msg("Installed by Soviff · {{version}}", { version: status.version }) + (commandOverride ? msg(" · Uses your own command") : "")
    : externalOnly
      ? msg("Uses your own copy")
      : msg("Not installed by Soviff.");
  const retry = status.phase === "failed" || status.phase === "cancelled";

  return (
    <div className="space-y-1.5">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0 space-y-0.5">
          <div className="text-xs font-medium text-foreground">{msg("Chat runtime")}</div>
          <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted-foreground tabular-nums">
            <span className="flex items-center gap-1.5" role="status">
              {((active && progress === undefined) || action.isPending) && (
                <Loader2 className="size-3 animate-spin motion-reduce:animate-none" aria-hidden />
              )}
              {runtimePhase(status) || settled}
            </span>
            {progress !== undefined && (
              <Progress
                className="h-1 w-32"
                aria-label={name + msg(" download")}
                value={progress}
              />
            )}
            {active ? (
              <Button
                className="h-auto px-0 py-0 text-xs"
                size="xs"
                variant="link"
                disabled={action.isPending || status.phase === "cancelling"}
                onClick={() => status.operation && action.mutate({ cancel: status.operation })}
              >
                {msg("Cancel")}
              </Button>
            ) : (
              (retry || (!status.version && !externalOnly)) && (
                <Button
                  size="xs"
                  variant="outline"
                  disabled={action.isPending}
                  onClick={() => action.mutate("install")}
                >
                  {retry ? msg("Try again") : msg("Install")}
                </Button>
              )
            )}
          </div>
        </div>
        <DropdownMenu modal={false}>
          <DropdownMenuTrigger asChild>
            <Button
              variant="ghost"
              size="icon-xs"
              aria-label={name + msg(" runtime actions")}
              className="shrink-0"
            >
              <MoreHorizontal className="size-3.5" />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            {status.version ? (
              <>
                {status.updateAvailable && (
                  <DropdownMenuItem
                    disabled={busy}
                    onSelect={() => action.mutate("update")}
                  >{msg("Update to ")}{status.latest}
                  </DropdownMenuItem>
                )}
                <DropdownMenuItem
                  disabled={busy}
                  onSelect={() => action.mutate("install")}
                >{msg("Reinstall ")}{name}
                </DropdownMenuItem>
                <DropdownMenuItem
                  variant="destructive"
                  disabled={busy}
                  onSelect={() => action.mutate("remove")}
                >
                  {msg("Remove downloaded runtime")}
                </DropdownMenuItem>
              </>
            ) : (
              <DropdownMenuItem
                disabled={busy}
                onSelect={() => action.mutate("install")}
              >{msg("Install ")}{name}
              </DropdownMenuItem>
            )}
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
      {error && (
        <div className="break-words text-xs text-destructive" role="alert">
          {error}
        </div>
      )}
    </div>
  );
}
