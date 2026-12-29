import { useRef, useState, type FormEvent, type ReactNode } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { ArrowRight, CircleAlert, ExternalLink, LoaderCircle, Trash2 } from "lucide-react";
import { useProjectsStore } from "../../entities/project/model/projects-store";
import type { Space } from "../../entities/session/model/generated";
import { useSettingsStore } from "../../entities/settings/model/settings-store";
import { accountUsed, cliAccount, projectSpaceId, saveSpaces, selectSpace, spaceName, useSpaces } from "../../entities/space/model/spaces";
import { SpaceIcon } from "../../entities/space/ui/SpaceIcon";
import { newSpace, SpaceLook } from "../../entities/space/ui/SpaceLook";
import { api } from "../../shared/api/client";
import { updateProject } from "../../shared/api/workspaces";
import { msg } from "../../shared/i18n/use-translate";
import { Button } from "../../shared/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "../../shared/ui/dialog";
import { Field } from "../../shared/ui/field";
import { Input } from "../../shared/ui/input";
import { SelectField } from "../../shared/ui/select";
import { AccountForm, accountReady, emptyCredentials, TokenStorage } from "./AccountForm";
import { attachAccount, saveAccount } from "./connect-account";
import { refreshAccounts, serviceIcons, services, useCLIStatus, useConnections, useJiraSites, type Connection, type Service } from "./connections";
import { hostService, useProjectHosts } from "./project-hosts";
import { closeSpaceDialog, openSpaceDialog, useSpaceDialog } from "./space-dialogs";

const errorText = (error: unknown) => (error instanceof Error ? msg(error.message) : String(error));

function useAction() {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  async function run(action: () => Promise<void>) {
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      await action();
    } catch (failure) {
      setError(errorText(failure));
    } finally {
      setBusy(false);
    }
  }
  return { busy, error, run };
}

function Footer({ busy, error, label, busyLabel, disabled, destructive }: {
  busy: boolean;
  error: string;
  label: string;
  busyLabel?: string;
  disabled?: boolean;
  destructive?: boolean;
}) {
  return (
    <>
      {error && <p role="alert" className="text-xs text-destructive [overflow-wrap:anywhere]">{error}</p>}
      <DialogFooter>
        <Button type="button" variant="outline" data-dialog-cancel disabled={busy} onClick={closeSpaceDialog}>{msg("Cancel")}</Button>
        <Button type="submit" variant={destructive ? "destructive" : "default"} disabled={busy || disabled}>
          {busy && <LoaderCircle className="animate-spin" />}
          {busy && busyLabel ? busyLabel : label}
        </Button>
      </DialogFooter>
    </>
  );
}

const submit = (action: () => void) => (event: FormEvent) => {
  event.preventDefault();
  action();
};

async function moveProjects(ids: string[], spaceId: string, moved: Set<string>) {
  const failures: string[] = [];
  let reason = "";
  for (const id of ids) {
    if (moved.has(id)) continue;
    try {
      await updateProject(id, { spaceId });
      moved.add(id);
    } catch (error) {
      failures.push(useProjectsStore.getState().byId[id]?.displayName ?? id);
      reason = errorText(error);
    }
  }
  if (failures.length) throw new Error(msg("Not moved: {{projects}}. {{reason}}", { projects: failures.join(", "), reason }));
}

const usedIn = (spaces: Space[], item: Connection) =>
  spaces.filter((space) => accountUsed(space, item.service, item.id)).map(spaceName).join(", ");

function Choice({ checked, title, detail, disabled, onSelect, action }: {
  checked: boolean;
  title: string;
  detail: string;
  disabled?: boolean;
  onSelect: () => void;
  action?: ReactNode;
}) {
  return (
    <div className="space-choice" data-checked={checked}>
      <button type="button" role="radio" aria-checked={checked} disabled={disabled} onClick={onSelect}>
        <span className="space-choice-dot" />
        <span className="grid min-w-0">
          <span className="truncate font-medium">{title}</span>
          <span className="truncate text-muted-foreground">{detail}</span>
        </span>
      </button>
      {action}
    </div>
  );
}

const installUrls = { GitHub: "https://cli.github.com", GitLab: "https://gitlab.com/gitlab-org/cli#installation" };

function CLIChoice({ service, checked, onSelect }: { service: "GitHub" | "GitLab"; checked: boolean; onSelect: () => void }) {
  const { data, isPending, refetch } = useCLIStatus(service, true);
  const { busy, error, run } = useAction();
  const command = service === "GitHub" ? "gh" : "glab";
  const signedIn = data?.status === "connected";
  const detail = isPending
    ? msg("Checking…")
    : signedIn
      ? [data.account, data.host].filter(Boolean).join(" · ")
      : data?.installed ? msg("Not signed in") : msg("Not installed");
  return (
    <>
      <Choice
        checked={checked}
        title={msg("Sign-in from {{command}}", { command })}
        detail={detail}
        disabled={!signedIn}
        onSelect={onSelect}
        action={isPending || signedIn ? undefined : data?.installed ? (
          <Button type="button" size="sm" variant="outline" disabled={busy} onClick={() => void run(async () => {
            await api("integrations/cli-login", { provider: service.toLowerCase() });
            await refetch();
          })}>{msg("Sign in")}</Button>
        ) : (
          <Button size="sm" variant="ghost" asChild>
            <a href={installUrls[service]} target="_blank" rel="noreferrer"><ExternalLink />{msg("Install")}</a>
          </Button>
        )}
      />
      {error && <p role="alert" className="text-xs text-destructive">{error}</p>}
    </>
  );
}

function ConnectForm({ space, service }: { space: Space; service: Service }) {
  const client = useQueryClient();
  const spaces = useSpaces();
  const { all } = useConnections();
  const current = space.accounts?.[service];
  const known = all.filter((item) => item.service === service && item.id !== cliAccount && item.id !== current);
  const [picked, pick] = useState<string>();
  const [form, setForm] = useState(emptyCredentials);
  const { busy, error, run } = useAction();
  const Icon = serviceIcons[service];
  const choice = picked ?? (service === "Jira" && !known.length ? "" : undefined);
  const save = () => run(async () => {
    await attachAccount(client, space.id, service, choice || await saveAccount(client, service, form));
    closeSpaceDialog();
  });
  const forget = (item: Connection) => run(async () => {
    if (service === "Jira") await api("integrations/jira/disconnect", { id: item.id });
    else await api("integrations/accounts", { provider: service, action: "remove", id: item.id });
    if (picked === item.id) pick(undefined);
    await refreshAccounts(client);
  });
  return (
    <form className="grid gap-4" noValidate onSubmit={submit(() => void save())}>
      <DialogHeader>
        <DialogTitle className="flex items-center gap-2"><Icon className="size-4" />{msg("Connect {{provider}}", { provider: service })}</DialogTitle>
        <DialogDescription>{msg("For the space “{{space}}”. Other spaces stay as they are.", { space: spaceName(space) })}</DialogDescription>
      </DialogHeader>
      <fieldset disabled={busy} className="grid min-w-0 gap-4">
        {(known.length > 0 || service !== "Jira") && (
          <div role="radiogroup" aria-label={msg("Account")} className="grid gap-1.5 text-xs">
            {known.map((item) => {
              const used = usedIn(spaces, item);
              return (
                <Choice
                  key={item.id}
                  checked={choice === item.id}
                  title={item.host}
                  detail={[item.login, used ? msg("used in {{spaces}}", { spaces: used }) : msg("not used")].filter(Boolean).join(" · ")}
                  onSelect={() => pick(item.id)}
                  action={used ? undefined : (
                    <Button type="button" size="icon-xs" variant="ghost-muted-destructive" aria-label={msg("Forget {{name}}", { name: item.host })} onClick={() => void forget(item)}><Trash2 /></Button>
                  )}
                />
              );
            })}
            {service !== "Jira" && current !== cliAccount && <CLIChoice service={service} checked={choice === cliAccount} onSelect={() => pick(cliAccount)} />}
            <Choice checked={choice === ""} title={msg("Another server or account")} detail={msg("Sign in with a new token")} onSelect={() => pick("")} />
          </div>
        )}
        {choice === "" && <AccountForm service={service} form={form} change={setForm} invalid={!!error} />}
      </fieldset>
      <Footer busy={busy} error={error} label={msg("Connect")} busyLabel={choice ? undefined : msg("Verifying…")} disabled={choice === undefined || (choice === "" && !accountReady(service, form))} />
    </form>
  );
}

function TokenForm({ space, service }: { space: Space; service: Service }) {
  const client = useQueryClient();
  const spaces = useSpaces();
  const connection = useConnections().of(space, service);
  const site = useJiraSites().data?.sites.find((item) => item.id === connection?.id);
  const [token, setToken] = useState("");
  const { busy, error, run } = useAction();
  if (!connection) return null;
  const Icon = serviceIcons[service];
  const password = site?.authType === "server" && !!site.email;
  const save = () => run(async () => {
    await saveAccount(client, service, {
      site: site?.siteUrl ?? connection.host,
      email: site?.email ?? "",
      token,
      method: site?.authType !== "server" ? "cloud" : password ? "basic" : "pat",
    }, connection.id);
    await refreshAccounts(client);
    closeSpaceDialog();
  });
  return (
    <form className="grid grid-cols-1 gap-4" onSubmit={submit(() => void save())}>
      <DialogHeader>
        <DialogTitle className="flex items-center gap-2"><Icon className="size-4" />{msg("Update the {{provider}} token", { provider: service })}</DialogTitle>
        <DialogDescription>{[connection.host, connection.login].filter(Boolean).join(" · ")}</DialogDescription>
      </DialogHeader>
      <Field label={password ? msg("Password") : msg("New token")}>
        <Input autoFocus type="password" autoComplete="off" disabled={busy} aria-invalid={!!error} value={token} onChange={(event) => setToken(event.target.value)} />
      </Field>
      <div className="grid gap-2 text-xs text-muted-foreground">
        <p>{msg("The token changes in every space with this account: {{spaces}}.", { spaces: usedIn(spaces, connection) })}</p>
        <TokenStorage />
      </div>
      <Footer busy={busy} error={error} label={msg("Check and save")} busyLabel={msg("Verifying…")} disabled={!token.trim()} />
    </form>
  );
}

function CreateForm({ projectIds = [] }: { projectIds?: string[] }) {
  const client = useQueryClient();
  const spaces = useSpaces();
  const { all } = useConnections();
  const [space, setSpace] = useState(() => newSpace(spaces));
  const { busy, error, run } = useAction();
  const moved = useRef(new Set<string>());
  const save = () => run(async () => {
    const accounts = Object.entries(space.accounts ?? {});
    const fresh = services.find((service) => space.accounts?.[service] === "new");
    const name = space.name.trim();
    if (spaces.some((item) => item.id !== space.id && spaceName(item).toLowerCase() === name.toLowerCase())) throw new Error("Space names must be different");
    const created = { ...space, name, accounts: Object.fromEntries(accounts.filter(([, id]) => id && id !== "new")) };
    await saveSpaces((current) => current.some((item) => item.id === space.id)
      ? current.map((item) => item.id === space.id ? { ...item, ...created } : item)
      : [...current, created]);
    await moveProjects(projectIds, space.id, moved.current);
    selectSpace(space.id);
    await refreshAccounts(client);
    if (fresh) openSpaceDialog({ kind: "connect", spaceId: space.id, service: fresh });
    else closeSpaceDialog();
  });
  return (
    <form className="grid grid-cols-1 gap-4" onSubmit={submit(() => void save())}>
      <DialogHeader>
        <DialogTitle>{msg("New space")}</DialogTitle>
        <DialogDescription>{msg("A separate place for work, a client or personal projects, with its own accounts.")}</DialogDescription>
      </DialogHeader>
      <div className="grid gap-1.5">
        <span className="text-xs font-medium">{msg("Space name")}</span>
        <div className="flex gap-1.5">
          <SpaceLook space={space} name={space.name.trim() || msg("New space")} change={(patch) => setSpace({ ...space, ...patch })} />
          <Input autoFocus className="min-w-0 flex-1" aria-label={msg("Space name")} placeholder={msg("Work, study, personal…")} maxLength={60} disabled={busy} value={space.name} onChange={(event) => setSpace({ ...space, name: event.target.value })} />
        </div>
      </div>
      <div className="grid gap-1.5">
        <span className="text-xs font-medium">{msg("Connections")}</span>
        <div className="divide-y divide-border rounded-md border border-border">
          {services.map((service) => {
            const Icon = serviceIcons[service];
            return (
              <div key={service} className="flex items-center gap-2.5 px-2.5 py-1.5 text-xs">
                <Icon className="size-4 shrink-0" />
                <span className="w-14 shrink-0 font-medium">{service}</span>
                <SelectField
                  size="xs"
                  className="ml-auto w-60 min-w-0"
                  aria-label={service}
                  disabled={busy}
                  value={space.accounts?.[service] ?? ""}
                  onValueChange={(id) => setSpace({ ...space, accounts: { ...space.accounts, [service]: id } })}
                  options={[
                    { value: "", label: msg("Do not connect") },
                    ...all.filter((item) => item.service === service && item.id !== cliAccount).map((item) => ({ value: item.id, label: [item.host, item.login].filter(Boolean).join(" · ") })),
                    { value: "new", label: msg("New account…") },
                  ]}
                />
              </div>
            );
          })}
        </div>
        <p className="text-xs text-muted-foreground">{msg("You can connect and change accounts later.")}</p>
      </div>
      {projectIds.length > 0 && <p className="text-xs text-muted-foreground">{msg("Projects to move: {{count}}", { count: projectIds.length })}</p>}
      <Footer busy={busy} error={error} label={msg("Create")} disabled={!space.name.trim()} />
    </form>
  );
}

function MoveForm({ projectIds, to }: { projectIds: string[]; to: Space }) {
  const spaces = useSpaces();
  const projects = useProjectsStore((s) => s.byId);
  const first = projects[projectIds[0]];
  const from = spaces.find((space) => space.id === projectSpaceId(first, spaces));
  const hosts = useProjectHosts(from?.id).data;
  const { of } = useConnections();
  const { busy, error, run } = useAction();
  const moved = useRef(new Set<string>());
  const changed = services.filter((service) => of(from, service)?.id !== of(to, service)?.id);
  const missing = [...new Set(projectIds.map((id) => hosts?.[id]).filter((host) => host && !connectedHost(of, to, host)))];
  const describe = (item?: Connection) => (item ? item.host : msg("None"));
  return (
    <form className="grid grid-cols-1 gap-4" onSubmit={submit(() => void run(async () => {
      await moveProjects(projectIds, to.id, moved.current);
      closeSpaceDialog();
    }))}>
      <DialogHeader>
        <DialogTitle>{projectIds.length === 1 ? msg("Move {{name}}?", { name: first?.displayName ?? "" }) : msg("Move projects: {{count}}?", { count: projectIds.length })}</DialogTitle>
        <DialogDescription className="flex min-w-0 items-center gap-1.5">
          {from && <><SpaceIcon space={from} /><span className="truncate">{spaceName(from)}</span><ArrowRight className="size-3 shrink-0" /></>}
          <SpaceIcon space={to} /><span className="truncate">{spaceName(to)}</span>
        </DialogDescription>
      </DialogHeader>
      {changed.length > 0 && (
        <table className="w-full table-fixed text-left text-xs">
          <thead className="text-muted-foreground">
            <tr><th className="w-20 pb-1.5 font-normal">{msg("Account")}</th><th className="pb-1.5 font-normal">{msg("Now")}</th><th className="pb-1.5 font-normal">{msg("After the move")}</th></tr>
          </thead>
          <tbody>
            {changed.map((service) => (
              <tr key={service} className="border-t border-border">
                <td className="py-1.5 font-medium">{service}</td>
                <td className="truncate py-1.5 pr-2 text-muted-foreground">{describe(of(from, service))}</td>
                <td className="truncate py-1.5">{describe(of(to, service))}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {missing.map((host) => (
        <p key={host} className="flex items-start gap-1.5 text-xs">
          <CircleAlert className="mt-0.5 size-3.5 shrink-0 text-status-warning" />
          {msg("The repository is on {{host}}. This server is not connected in “{{space}}”, so reviews and checks will not load.", { host: host!, space: spaceName(to) })}
        </p>
      ))}
      <p className="text-xs text-muted-foreground">{msg("Files, branches and chats stay in place. Linked reviews will open with the accounts of the new space.")}</p>
      <Footer busy={busy} error={error} label={msg("Move")} />
    </form>
  );
}

function connectedHost(of: ReturnType<typeof useConnections>["of"], space: Space, host: string) {
  return of(space, hostService(host))?.host === host || of(space, "GitHub")?.host === host || of(space, "GitLab")?.host === host;
}

function DisconnectForm({ space, service }: { space: Space; service: Service }) {
  const client = useQueryClient();
  const spaces = useSpaces();
  const { of, paused } = useConnections();
  const connection = of(space, service) ?? paused(space, service);
  const { busy, error, run } = useAction();
  const others = connection ? spaces.filter((item) => item.id !== space.id && accountUsed(item, service, connection.id)) : [];
  return (
    <form className="grid grid-cols-1 gap-4" onSubmit={submit(() => void run(async () => {
      await api("integrations/disconnect", { spaceId: space.id, provider: service });
      await useSettingsStore.getState().loadSettings();
      await refreshAccounts(client);
      closeSpaceDialog();
    }))}>
      <DialogHeader>
        <DialogTitle>{msg("Disconnect {{provider}} from “{{space}}”?", { provider: service, space: spaceName(space) })}</DialogTitle>
        <DialogDescription>{[connection?.host, connection?.login].filter(Boolean).join(" · ")}</DialogDescription>
      </DialogHeader>
      <p className="text-xs text-muted-foreground">
        {msg("{{provider}} will disappear from the sidebar of this space.", { provider: service })}{" "}
        {others.length
          ? msg("The account stays in: {{spaces}}.", { spaces: others.map(spaceName).join(", ") })
          : connection?.id === cliAccount
            ? msg("The command-line sign-in stays on this computer.")
            : msg("No other space uses this account, so its token will be deleted.")}
      </p>
      <Footer busy={busy} error={error} label={msg("Disconnect")} destructive />
    </form>
  );
}

export function SpaceDialogs() {
  const request = useSpaceDialog((s) => s.request);
  const spaces = useSpaces();
  if (!request) return null;
  const space = "spaceId" in request ? spaces.find((item) => item.id === request.spaceId) : undefined;
  if (request.kind !== "create" && !space) return null;
  return (
    <Dialog open onOpenChange={(open) => { if (!open) closeSpaceDialog(); }}>
      <DialogContent size="form" showCloseButton scrollable initialFocus={request.kind === "disconnect" ? "cancel" : undefined}>
        {request.kind === "create" ? <CreateForm projectIds={request.projectIds} />
          : request.kind === "move" ? <MoveForm projectIds={request.projectIds} to={space!} />
          : request.kind === "connect" ? <ConnectForm key={space!.id + request.service} space={space!} service={request.service} />
          : request.kind === "token" ? <TokenForm space={space!} service={request.service} />
          : <DisconnectForm space={space!} service={request.service} />}
      </DialogContent>
    </Dialog>
  );
}
