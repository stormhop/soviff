import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { api } from "../../shared/api/client";
import { confirmAction } from "../../shared/ui/confirm-dialog";
type Session = { id: string; title: string; cwd: string; exited: boolean };
export function SessionSettings() {
  const [expanded, show] = useState(false),
    [error, setError] = useState("");
  const list = useQuery({
    queryKey: ["terminal-sessions"],
    queryFn: () => api<Session[]>("pty/list"),
    enabled: expanded,
    refetchInterval: expanded ? 3000 : false,
  });
  return (
    <div>
      <button onClick={() => show(!expanded)} aria-expanded={expanded}>
        Manage sessions
      </button>
      {expanded && (
        <>
          <ul>
            {list.data?.map((s) => (
              <li key={s.id}>
                {s.title || "Terminal"} · {s.cwd} ·{" "}
                {s.exited ? "Exited" : "Running"}
              </li>
            ))}
          </ul>
          {list.data?.length === 0 ? (
            <span>No sessions</span>
          ) : (
            <button
              onClick={async () => {
                if (!(await confirmAction({ title: "Kill all terminal sessions?", confirmLabel: "Kill all", destructive: true }))) return;
                try {
                  await api("pty/kill-all");
                  await list.refetch();
                } catch (e) {
                  setError(String(e));
                }
              }}
            >
              Kill all sessions
            </button>
          )}
        </>
      )}
      {(error || list.error) && (
        <span role="alert">{error || String(list.error)}</span>
      )}
    </div>
  );
}
