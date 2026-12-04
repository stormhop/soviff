import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useProvidersQuery } from "../../../shared/api/query-client";
import { isAntigravity } from "../../../entities/provider/model/types";
import { api } from "../../../shared/api/client";
import { useRouterStore } from "../../../shared/router/hash-router";
import {
  apply,
  currentLayout,
  loadLayout,
  makeTab,
} from "../../../entities/workspace-layout/model/tabs-store";
import { useStatusWorkspace } from "../../../widgets/status-bar/workspace";
import { confirmAction } from "../../../shared/ui/confirm-dialog";
type Account = { id: string; name: string; provider: string };
type Catalog = { accounts: Account[] | null; active: Record<string, string> };
export function ProviderAccounts() {
  const client = useQueryClient();
  const antigravity = useProvidersQuery().data?.find(p=>isAntigravity(p) && p.ready);
  const ws = useStatusWorkspace();
  const [error, setError] = useState("");
  const [name, setName] = useState<Record<string, string>>({});
  const q = useQuery({
    queryKey: ["provider-accounts"],
    queryFn: () => api<Catalog>("accounts/manage"),
  });
  async function change(action: string, provider: string, id = "", label = "") {
    setError("");
    try {
      const data = await api<Catalog>("accounts/manage", {
        action,
        provider,
        id,
        name: label,
      });
      client.setQueryData(["provider-accounts"], data);
    } catch (e) {
      setError(String(e));
    }
  }
  async function login(account: Account) {
    try {
      const command = await api<string>("accounts/manage", {
        action: "login-command",
        id: account.id,
        provider: account.provider,
      });
      await loadLayout(ws);
      const l = currentLayout(ws);
      if (!l) return;
      const id = crypto.randomUUID();
      const title = account.name + " sign-in";
      await api("pty/open", { workspaceId: ws, id, title, command });
      apply(ws, {
        type: "open",
        tab: makeTab(ws, l.activeGroupId, "terminal", id, title),
      });
      useRouterStore
        .getState()
        .navigate({ screen: "workspaces", workspaceId: ws });
    } catch (e) {
      setError(String(e));
    }
  }
  return (
    <>
      {["codex", "claude", ...(antigravity ? ["antigravity"] : [])].map((kind) => (
        <section key={kind}>
          <h2>{kind === "codex" ? "Codex" : kind==="antigravity" ? "Antigravity" : "Claude"}</h2>
          <div className="settings-account">
            <span>System default</span>
            {!q.data?.active[kind] ? (
              "Active"
            ) : (
              <button onClick={() => void change("select", kind)}>
                Activate
              </button>
            )}
          </div>
          {q.data?.accounts
            ?.filter((a) => a.provider === kind)
            .map((a) => (
              <div className="settings-account" key={a.id}>
                <input
                  className="text-input"
                  aria-label="Account name"
                  defaultValue={a.name}
                  key={a.name}
                  onBlur={(e) => {
                    if (e.target.value !== a.name)
                      void change("rename", kind, a.id, e.target.value);
                  }}
                />
                {q.data?.active[kind] === a.id ? (
                  "Active"
                ) : (
                  <button onClick={() => void change("select", kind, a.id)}>
                    Activate
                  </button>
                )}
                <button disabled={!ws} onClick={() => void login(a)}>
                  Sign in
                </button>
                <button
                  onClick={async () => {
                    if (await confirmAction({ title: "Remove " + a.name + " from Hunklo?", confirmLabel: "Remove", destructive: true }))
                      void change("remove", kind, a.id);
                  }}
                >
                  Remove
                </button>
              </div>
            ))}
          <form
            className="settings-account"
            onSubmit={(e) => {
              e.preventDefault();
              void change("add", kind, "", name[kind]);
              setName({ ...name, [kind]: "" });
            }}
          >
            <input
              aria-label={kind + " account name"}
              placeholder="Account name"
              className="text-input"
              value={name[kind] || ""}
              onChange={(e) => setName({ ...name, [kind]: e.target.value })}
            />
            <button disabled={!name[kind]?.trim()}>Add account</button>
          </form>
        </section>
      ))}

      {(error || q.error) && <p role="alert">{error || String(q.error)}</p>}
    </>
  );
}
