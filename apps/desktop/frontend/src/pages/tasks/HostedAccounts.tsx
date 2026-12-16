import { osPlatform } from "../../app/platform";
import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import type { JiraConnectionStatus } from "./jira/types";
import { api } from "../../shared/api/client";
import { msg } from "../../shared/i18n/use-translate";
import { SelectField } from "../../shared/ui/select";
import { Button } from "../../shared/ui/button";
import { Input } from "../../shared/ui/input";
import { Dialog, DialogContent, DialogTitle } from "../../shared/ui/dialog";
import { resetHostedReviews } from "./HostedReviews";
import { useTaskDialog } from "./data";

type Accounts = {
  accounts: { id: string; host: string; login: string; provider: string }[];
  active: Record<string, string>;
};
export function useHostedAccounts() {
  return useQuery({
    queryKey: ["integration-accounts"],
    queryFn: ({ signal }) => api<Accounts>("integrations/accounts", {}, signal),
    staleTime: 60000,
  });
}
export function useAccountSwitch() {
  const client = useQueryClient();
  const [busy, wait] = useState(false);
  async function change(
    provider: string,
    action: string,
    id = "",
    account?: { site: string; token: string },
  ) {
    if (busy) return false;
    wait(true);
    try {
      const jira = provider === "Jira";
      const result = jira
        ? await api<JiraConnectionStatus>("integrations/jira/select", { id })
        : await api<Accounts>("integrations/accounts", { provider, action, id, account });
      const filter = {
        predicate: ({ queryKey }: { queryKey: readonly unknown[] }) => {
          const k = String(queryKey[0]);
          if (jira)
            return (
              k === "tracker-scope" ||
              (k === "hosted-source" && queryKey[1] === "Jira") ||
              (k.startsWith("jira-") && k !== "jira-connection-status") ||
              k === "task-comments"
            );
          return /^(hosted-|tasks$|task-comments|review-inbox)/.test(k);
        },
      };
      await client.cancelQueries(filter);
      useTaskDialog.setState({ item: null });
      if (!jira) resetHostedReviews();
      if (!jira) client.setQueryData(["integration-accounts"], result);
      else {
        client.setQueryData(["jira-connection-status"], result);
        client.setQueryData(["integration-jira"], result);
      }
      await client.resetQueries(filter);
      return true;
    } catch (e) {
      toast.error(String(e));
      return false;
    } finally {
      wait(false);
    }
  }
  return { change, busy };
}
export function HostedAccounts({ provider, manage = false }: { provider: string; manage?: boolean }) {
  const { data, error } = useHostedAccounts();
  const { change, busy } = useAccountSwitch();
  const [site, setSite] = useState(provider.toLowerCase() + ".com"),
    [token, setToken] = useState(""),
    [open, show] = useState(false);
  const rows = data?.accounts.filter((x) => x.provider === provider) ?? [],
    active = data?.active[provider] ?? "";
  if (!manage && !rows.length) return null;
  return (
    <div className="flex min-w-0 flex-wrap items-center gap-2">
      <SelectField
        aria-label={msg("Active account")}
        size="xs"
        className="max-w-52"
        disabled={busy}
        value={active}
        onValueChange={(id) => void change(provider, "select", id)}
        options={[
          { value: "", label: provider === "GitHub" ? "CLI · gh" : "CLI · glab" },
          ...rows.map((x) => ({ value: x.id, label: x.login + " · " + x.host })),
        ]}
      />
      {manage && (
        <>
          <Button size="sm" variant="outline" onClick={() => show(true)}>
            {msg("Add token")}
          </Button>
          {active && (
            <Button
              size="sm"
              variant="ghost"
              disabled={busy}
              onClick={() => void change(provider, "remove", active)}
            >
              {msg("Disconnect")}
            </Button>
          )}
          {error && <span role="alert">{String(error)}</span>}
          <Dialog
            open={open}
            onOpenChange={(v) => {
              if (!busy) {
                show(v);
                setToken("");
              }
            }}
          >
            <DialogContent className="sm:max-w-md">
              <DialogTitle>
                {provider} · {msg("Add account")}
              </DialogTitle>
              <form
                className="grid gap-4 text-sm"
                onSubmit={async (e) => {
                  e.preventDefault();
                  if (await change(provider, "connect", "", { site, token })) {
                    setToken("");
                    show(false);
                  }
                }}
              >
                <label>
                  {msg("Server")}
                  <Input value={site} required onChange={(e) => setSite(e.target.value)} />
                </label>
                <label>
                  {msg("Personal access token")}
                  <Input
                    type="password"
                    autoComplete="off"
                    required
                    value={token}
                    onChange={(e) => setToken(e.target.value)}
                  />
                </label>
                <p className="text-xs text-muted-foreground">
                  {provider === "GitLab"
                    ? msg("Use read_api for viewing or api for replies and changes.")
                    : msg(
                        "Grant access to the repositories, pull requests, issues and checks you need.",
                      )}{" "}
                  {msg(osPlatform === "win" ? "Access token protected by Windows" : "Access token in macOS Keychain")}
                </p>
                <Button disabled={busy || !token.trim() || !site.trim()}>{msg("Verify and connect")}</Button>
              </form>
            </DialogContent>
          </Dialog>
        </>
      )}
    </div>
  );
}
