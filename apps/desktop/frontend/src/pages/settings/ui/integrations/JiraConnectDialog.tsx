import { useId, useState, type FormEvent, type ReactNode } from "react";
import { LoaderCircle, Lock } from "lucide-react";
import { osPlatform } from "../../../../app/platform";
import { api } from "../../../../shared/api/client";
import { msg } from "../../../../shared/i18n/use-translate";
import { Button } from "../../../../shared/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "../../../../shared/ui/dialog";
import { Input } from "../../../../shared/ui/input";
import { ToggleGroup, ToggleGroupItem } from "../../../../shared/ui/toggle-group";
import type { JiraActionResult } from "./types";

const methods = {
  cloud: {
    server: false,
    intro: "Use a Jira Cloud site URL and API token to browse issues. Scoped tokens can omit the email.",
    identity: "Atlassian email (optional for scoped tokens)",
    secret: "API token",
    help: "Scoped tokens need read:jira-work, write:jira-work, and read:jira-user. Leave email empty to use Bearer authentication.",
  },
  pat: {
    server: true,
    intro: "Use a self-hosted Jira base URL and a personal access token to browse issues.",
    identity: "",
    secret: "Personal access token",
    help: "Create a personal access token in your Jira profile under Personal Access Tokens.",
  },
  basic: {
    server: true,
    intro: "Use a self-hosted Jira base URL, username, and password to browse issues.",
    identity: "Username",
    secret: "Password",
    help: "Use your Jira Server or Data Center account username and password.",
  },
};
type Method = keyof typeof methods;
type Props = { open: boolean; onOpenChange: (open: boolean) => void; onConnected?: () => void };

function Field({ label, children }: { label: string; children: (id: string) => ReactNode }) {
  const id = useId();
  return (
    <div className="grid gap-1.5">
      <label htmlFor={id} className="text-xs font-medium">{msg(label)}</label>
      {children(id)}
    </div>
  );
}

function Choice<Value extends string>({ label, value, options, onChange }: { label: string; value: Value; options: [Value, string][]; onChange: (value: Value) => void }) {
  return (
    <ToggleGroup type="single" variant="outline" aria-label={msg(label)} value={value} onValueChange={(next: string) => next && onChange(next as Value)}>
      {options.map(([id, name]) => <ToggleGroupItem key={id} value={id} className="h-8 px-3 text-xs">{msg(name)}</ToggleGroupItem>)}
    </ToggleGroup>
  );
}

export function JiraConnectDialog({ open, onOpenChange, onConnected }: Props) {
  const [busy, setBusy] = useState(false);
  const [draft, setDraft] = useState(false);
  const keepDraft = (event: Event) => { if (draft) event.preventDefault(); };
  return (
    <Dialog open={open} onOpenChange={(next) => { if (!busy) onOpenChange(next); }}>
      <DialogContent size="form" overlayClassName="z-[110]" className="z-[120]" showCloseButton busy={busy} onInteractOutside={keepDraft}>
        <ConnectForm busy={busy} setBusy={setBusy} setDraft={setDraft} close={() => onOpenChange(false)} onConnected={onConnected} />
      </DialogContent>
    </Dialog>
  );
}

function ConnectForm({ busy, setBusy, setDraft, close, onConnected }: {
  busy: boolean;
  setBusy: (busy: boolean) => void;
  setDraft: (draft: boolean) => void;
  close: () => void;
  onConnected?: () => void;
}) {
  const [method, setMethod] = useState<Method>("cloud");
  const [form, setForm] = useState({ site: "", email: "", token: "" });
  const [error, setError] = useState("");
  const { server, intro, identity, secret, help } = methods[method];
  const ready = !!form.site.trim() && !!form.token.trim() && (method !== "basic" || !!form.email.trim());

  function edit(change: Partial<typeof form>) {
    const next = { ...form, ...change };
    setForm(next);
    setDraft(Object.values(next).some(Boolean));
    setError("");
  }
  function choose(next: Method) {
    setMethod(next);
    edit({ email: "", token: "" });
  }
  async function connect(event: FormEvent) {
    event.preventDefault();
    if (!ready || busy) return;
    setBusy(true);
    setError("");
    try {
      const account = {
        site: form.site.trim(),
        email: identity ? form.email.trim() : "",
        token: form.token.trim(),
        authType: server ? "server" : "cloud",
      };
      const result = await api<JiraActionResult>("integrations/jira/connect", { account });
      if (!result.ok) throw new Error(result.error || msg("Connection failed"));
      setDraft(false);
      close();
      onConnected?.();
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : msg("Connection failed"));
    } finally {
      setBusy(false);
    }
  }

  return (
    <form className="grid gap-4" noValidate onSubmit={connect}>
      <DialogHeader>
        <DialogTitle>{msg("Connect Jira site")}</DialogTitle>
        <DialogDescription>{msg(intro)}</DialogDescription>
      </DialogHeader>
      <fieldset disabled={busy} className="grid gap-3">
        <Choice label="Jira instance type" value={server ? "server" : "cloud"} options={[["cloud", "Atlassian Cloud"], ["server", "Self-hosted"]]} onChange={(type) => choose(type === "cloud" ? "cloud" : "pat")} />
        {server && <Choice<Method> label="Jira authentication method" value={method} options={[["pat", "Personal access token"], ["basic", "Username & password"]]} onChange={choose} />}
        <Field label={server ? "Jira site URL" : "Jira Cloud site URL"}>
          {(id) => <Input id={id} autoFocus placeholder={server ? "https://jira.example.com" : "https://example.atlassian.net"} value={form.site} onChange={(event) => edit({ site: event.target.value })} />}
        </Field>
        {identity && (
          <Field label={identity}>
            {(id) => <Input id={id} type={server ? "text" : "email"} placeholder={server ? msg("username") : "you@example.com"} value={form.email} onChange={(event) => edit({ email: event.target.value })} />}
          </Field>
        )}
        <Field label={secret}>
          {(id) => <Input id={id} type="password" autoComplete="off" aria-invalid={!!error} value={form.token} onChange={(event) => edit({ token: event.target.value })} />}
        </Field>
      </fieldset>
      {error && <p role="alert" className="text-xs text-destructive">{error}</p>}
      <div className="grid gap-2 text-xs text-muted-foreground">
        {!server && (
          <p>
            {msg("Create a token in")}{" "}
            <a href="https://id.atlassian.com/manage-profile/security/api-tokens" target="_blank" rel="noreferrer" className="text-primary hover:underline">{msg("Atlassian account settings")}</a>.
          </p>
        )}
        <p>{msg(help)}</p>
        <p className="flex items-center gap-1.5">
          <Lock className="size-3 shrink-0" />
          {msg(osPlatform === "win" ? "Credentials are protected locally by Windows." : "Credentials are stored locally in macOS Keychain.")}
        </p>
      </div>
      <DialogFooter>
        <Button type="button" variant="ghost" disabled={busy} onClick={close}>{msg("Cancel")}</Button>
        <Button type="submit" disabled={!ready || busy}>
          {busy && <LoaderCircle className="animate-spin" />}
          {busy ? msg("Verifying…") : msg("Connect")}
        </Button>
      </DialogFooter>
    </form>
  );
}
