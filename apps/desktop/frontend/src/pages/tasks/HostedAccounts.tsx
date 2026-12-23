import { osPlatform } from "../../app/platform";
import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { LoaderCircle, Lock } from "lucide-react";
import { toast } from "sonner";
import type { Space } from "../../entities/session/model/generated";
import type { JiraConnectionStatus } from "./jira/types";
import { api } from "../../shared/api/client";
import { msg } from "../../shared/i18n/use-translate";
import { SelectField } from "../../shared/ui/select";
import { Button } from "../../shared/ui/button";
import { Field } from "../../shared/ui/field";
import { Input } from "../../shared/ui/input";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "../../shared/ui/dialog";
import { resetHostedReviews } from "./HostedReviews";
import { useTaskDialog } from "./data";
import { useSettingsStore } from "../../entities/settings/model/settings-store";
import { cliAccount, hasSpaceAccount, saveSpaces, spaceAccount } from "../../entities/space/model/spaces";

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
export function HostedAccounts({ provider, manage = false, scope }: { provider: string; manage?: boolean; scope?: Space }) {
  const { data, error } = useHostedAccounts();
  const { change, busy } = useAccountSwitch();
  const space = hasSpaceAccount(data, scope, provider) ? scope : undefined;
  const [site, setSite] = useState(provider.toLowerCase() + ".com"),
    [token, setToken] = useState(""),
    [open, show] = useState(false);
  const rows = data?.accounts.filter((x) => x.provider === provider) ?? [],
    active = spaceAccount(data, space, provider);
  if (!manage && !rows.length) return null;
  return (
    <div className="flex min-w-0 flex-wrap items-center gap-2">
      <SelectField
        aria-label={msg("Active account")}
        size="xs"
        className="max-w-52"
        disabled={busy}
        value={active}
        onValueChange={(id) => {
          if (!space) return void change(provider, "select", id);
          useTaskDialog.setState({ item: null });
          const accounts = { ...space.accounts, [provider]: id || cliAccount };
          void saveSpaces(useSettingsStore.getState().settings.spaces.map((item) =>
            item.id === space.id ? { ...item, accounts } : item)).catch((e) => toast.error(String(e)));
        }}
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
            <DialogContent size="form" showCloseButton busy={busy}>
              <form
                className="grid gap-4"
                onSubmit={async (e) => {
                  e.preventDefault();
                  if (await change(provider, "connect", "", { site, token })) {
                    setToken("");
                    show(false);
                  }
                }}
              >
                <DialogHeader>
                  <DialogTitle>
                    {provider} · {msg("Add account")}
                  </DialogTitle>
                  <DialogDescription>
                    {provider === "GitLab"
                      ? msg("Use read_api for viewing or api for replies and changes.")
                      : msg(
                          "Grant access to the repositories, pull requests, issues and checks you need.",
                        )}
                  </DialogDescription>
                </DialogHeader>
                <fieldset disabled={busy} className="grid gap-3">
                  <Field label={msg("Server")}>
                    <Input value={site} required onChange={(e) => setSite(e.target.value)} />
                  </Field>
                  <Field label={msg("Personal access token")}>
                    <Input
                      type="password"
                      autoComplete="off"
                      required
                      value={token}
                      onChange={(e) => setToken(e.target.value)}
                    />
                  </Field>
                </fieldset>
                <p className="flex items-center gap-1.5 text-xs text-muted-foreground">
                  <Lock className="size-3 shrink-0" />
                  {msg(osPlatform === "win" ? "Credentials are protected locally by Windows." : "Credentials are stored locally in macOS Keychain.")}
                </p>
                <DialogFooter>
                  <Button
                    type="button"
                    variant="outline"
                    disabled={busy}
                    onClick={() => {
                      show(false);
                      setToken("");
                    }}
                  >
                    {msg("Cancel")}
                  </Button>
                  <Button type="submit" disabled={busy || !token.trim() || !site.trim()}>
                    {busy && <LoaderCircle className="animate-spin" />}
                    {busy ? msg("Verifying…") : msg("Connect")}
                  </Button>
                </DialogFooter>
              </form>
            </DialogContent>
          </Dialog>
        </>
      )}
    </div>
  );
}
