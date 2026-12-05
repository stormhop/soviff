import { msg } from "../../shared/i18n/use-translate";
import { openSidebarTab } from "../../widgets/right-sidebar/tabs";
import { useWorkspacesStore } from "../../entities/workspace/model/workspaces-store";
import { saveReviewPreferences, useReviewPreferences } from "./preferences";
import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "../../shared/api/client";
import { source } from "./data";
import { Button } from "../../shared/ui/button";
import { SettingRow } from "../settings/ui/SettingRow";
import { Dialog, DialogContent, DialogTitle } from "../../shared/ui/dialog";
export function TrackerSettings({ name }: { name: string }) {
  const client = useQueryClient(),
    q = useQuery({
      queryKey: ["hosted-source", name],
      queryFn: () => source(name),
    }),
    [open, show] = useState(false),
    [site, setSite] = useState(""),
    [email, setEmail] = useState(""),
    [token, setToken] = useState(""),
    [error, fail] = useState(""),
    [busy, wait] = useState(false);
  const scope = useQuery({
    queryKey: ["tracker-scope", name],
    enabled: open && !!q.data,
    queryFn: () => api<string>("hosted/scope", { projectId: name }),
  });
  const close = () => {
    show(false);
    setToken("");
    fail("");
  };
  async function save(action: string) {
    wait(true);
    try {
      await api("hosted/account", {
        provider: name,
        action,
        account: { site, email, token },
      });
      await client.invalidateQueries({ queryKey: ["hosted-source", name] });
      close();
    } catch (e) {
      fail(String(e));
    } finally {
      wait(false);
    }
  }
  return (
    <SettingRow
      name={name}
      detail={q.data ? msg("Connected") : msg("Access token in macOS Keychain")}
    >
      <Button size="sm" variant="outline" onClick={() => show(true)}>
        {q.data ? msg("Manage access") : msg("Add ") + name + msg(" access")}
      </Button>
      <Dialog
        open={open}
        onOpenChange={(v) => {
          if (!v && !busy) close();
        }}
      >
        <DialogContent className="task-dialog">
          <DialogTitle>{name}{msg(" access")}</DialogTitle>
          {q.data && (
            <p>{msg("Account scope ·")}{" "}
              {scope.error ? String(scope.error) : scope.data || msg("Loading…")}
            </p>
          )}
          {name === "Jira" && (
            <>
              <label>{msg("Site")}<input value={site} onChange={(e) => setSite(e.target.value)} />
              </label>
              <label>{msg("Email")}<input
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                />
              </label>
            </>
          )}
          <label>{msg("API token")}<input
              type="password"
              autoComplete="off"
              value={token}
              onChange={(e) => setToken(e.target.value)}
            />
          </label>
          {error && <p role="alert">{error}</p>}
          <footer>
            {q.data && (
              <button disabled={busy} onClick={() => void save("disconnect")}>{msg("Disconnect")}</button>
            )}
            <button
              disabled={!token || busy}
              onClick={() => void save("connect")}
            >
              {msg("Connect")}
            </button>
          </footer>
        </DialogContent>
      </Dialog>
    </SettingRow>
  );
}
export function ReviewSettings() {
  const prefs = useReviewPreferences();
  const q = useQuery({
    queryKey: ["github-budget"],
    queryFn: () =>
      api<{ resources: Record<string, { remaining: number; limit: number }> }>(
        "hosted/budget",
      ),
    staleTime: 60000,
  });
  return (
    <>
      <SettingRow
        name="GitHub API budget"
        detail={
          q.error
            ? String(q.error)
            : ["core", "graphql", "search"]
                .map(
                  (k) =>
                    k +
                    " " +
                    (q.data?.resources?.[k]?.remaining ?? "—") +
                    "/" +
                    (q.data?.resources?.[k]?.limit ?? "—"),
                )
                .join(" · ")
        }
      />
      {(
        [
          ["draft", "Draft by default"],
          ["open", "Open review after creation"],
          ["template", "Use pull request template"],
        ] as const
      ).map(([key, name]) => (
        <SettingRow
          key={key}
          name={name}
          value={prefs[key]}
          onSave={(v) => saveReviewPreferences({ [key]: v === "true" })}
        />
      ))}
      <SettingRow
        name="Jira key casing"
        value={prefs.jiraCasing}
        options={[
          ["uppercase", "Uppercase"],
          ["lowercase", "Lowercase"],
        ]}
        onSave={(jiraCasing) => saveReviewPreferences({ jiraCasing })}
      />
    </>
  );
}
export function TaskSourceSettings() {
  const sources = useReviewPreferences().sources;
  return (
    <>
      {["GitHub", "GitLab", "Linear", "Jira"].map((name) => (
        <SettingRow
          key={name}
          name={name}
          value={sources[name] !== false}
          onSave={(v) =>
            saveReviewPreferences({
              sources: { ...sources, [name]: v === "true" },
            })
          }
        />
      ))}
    </>
  );
}

export function HostedLogin({ name,onLogin }: { name: "GitHub" | "GitLab";onLogin?:()=>void }) {
  const workspace = useWorkspacesStore(
      (s) => Object.values(s.byId).find((w) => !w.isArchived)?.id,
    ),
    [error, fail] = useState("");
  const status = useQuery({
    queryKey: ["hosted-login", name],
    queryFn: () =>
      name === "GitHub"
        ? api<string>("settings/github")
        : api<boolean>("hosted/gitlab-status").then((ok) =>
            ok ? "Authenticated" : "Sign in with glab auth login",
          ),
  });
  async function login() {
    if (!workspace) return;
    const id = crypto.randomUUID();
    try {
      await api("pty/open", {
        id,
        workspaceId: workspace,
        title: name + msg(" login"),
      });
      await openSidebarTab(workspace, "terminal", id, name + " login");
      await api("pty/input", {
        id,
        data:
          name === "GitHub"
            ? "gh auth login --hostname github.com\r"
            : "glab auth login --hostname gitlab.com\r",
      });
    } catch (e) {
      fail(String(e));
    }
  }
  return (
    <SettingRow
      name={name + " CLI"}
      detail={
        error ||
        (status.data && msg(status.data)) ||
        String(status.error ?? msg("Checking authentication…"))
      }
    >
      <Button size="sm" variant="outline" onClick={() => void status.refetch()}>{msg("Check again")}</Button>
      {(workspace||onLogin) && status.data?.startsWith("Sign in") && (
        <Button size="sm" variant="outline" onClick={onLogin??(()=>void login())}>{msg("Sign in")}</Button>
      )}
    </SettingRow>
  );
}
