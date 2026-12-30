import { Lock } from "lucide-react";
import { osPlatform } from "../../app/platform";
import { msg } from "../../shared/i18n/use-translate";
import { Field } from "../../shared/ui/field";
import { Input } from "../../shared/ui/input";
import { ToggleGroup, ToggleGroupItem } from "../../shared/ui/toggle-group";
import type { Service } from "./connections";
import type { Credentials, JiraMethod } from "./connect-account";

export const emptyCredentials: Credentials = { site: "", email: "", token: "", method: "cloud" };

export function accountReady(service: Service, form: Credentials) {
  return !!form.site.trim() && !!form.token.trim() && (service !== "Jira" || form.method !== "basic" || !!form.email.trim());
}

const jiraText: Record<JiraMethod, { secret: string; help: string }> = {
  cloud: {
    secret: "API token",
    help: "Scoped tokens need read:jira-work, write:jira-work, and read:jira-user. Leave email empty to use Bearer authentication.",
  },
  pat: { secret: "Personal access token", help: "Create a personal access token in your Jira profile under Personal Access Tokens." },
  basic: { secret: "Password", help: "Use your Jira Server or Data Center account username and password." },
};

function Choice<Value extends string>({ label, value, options, onChange }: {
  label: string;
  value: Value;
  options: [Value, string][];
  onChange: (value: Value) => void;
}) {
  return (
    <ToggleGroup type="single" variant="outline" aria-label={msg(label)} value={value} onValueChange={(next: string) => next && onChange(next as Value)}>
      {options.map(([id, name]) => <ToggleGroupItem key={id} value={id} className="h-7 px-3 text-xs">{msg(name)}</ToggleGroupItem>)}
    </ToggleGroup>
  );
}

export function TokenStorage() {
  return (
    <p className="flex items-center gap-1.5">
      <Lock className="size-3 shrink-0" />
      {msg(osPlatform === "win" ? "Credentials are protected locally by Windows." : "Credentials are stored locally in macOS Keychain.")}
    </p>
  );
}

export function AccountForm({ service, form, change, invalid }: {
  service: Service;
  form: Credentials;
  change: (form: Credentials) => void;
  invalid: boolean;
}) {
  const jira = service === "Jira";
  const { method } = form;
  const server = method !== "cloud";
  const edit = (patch: Partial<Credentials>) => change({ ...form, ...patch });
  const choose = (next: JiraMethod) => edit({ method: next, email: "", token: "" });
  return (
    <>
      <div className="grid gap-3">
        {jira && (
          <Choice label="Jira instance type" value={server ? "server" : "cloud"} options={[["cloud", "Atlassian Cloud"], ["server", "Self-hosted"]]} onChange={(type) => choose(type === "cloud" ? "cloud" : "pat")} />
        )}
        {jira && server && (
          <Choice<JiraMethod> label="Jira authentication method" value={method} options={[["pat", "Personal access token"], ["basic", "Username & password"]]} onChange={choose} />
        )}
        <Field label={msg(jira ? (server ? "Jira site URL" : "Jira Cloud site URL") : "Server")}>
          <Input
            autoFocus
            placeholder={jira ? (server ? "https://jira.example.com" : "https://example.atlassian.net") : service.toLowerCase() + ".com"}
            value={form.site}
            onChange={(event) => edit({ site: event.target.value })}
          />
        </Field>
        {jira && method !== "pat" && (
          <Field label={msg(server ? "Username" : "Atlassian email (optional for scoped tokens)")}>
            <Input type={server ? "text" : "email"} placeholder={server ? msg("username") : "you@example.com"} value={form.email} onChange={(event) => edit({ email: event.target.value })} />
          </Field>
        )}
        <Field label={msg(jira ? jiraText[method].secret : "Personal access token")}>
          <Input type="password" autoComplete="off" aria-invalid={invalid} value={form.token} onChange={(event) => edit({ token: event.target.value })} />
        </Field>
      </div>
      <div className="grid gap-2 text-xs text-muted-foreground">
        {jira && !server && (
          <p>
            {msg("Create a token in")}{" "}
            <a href="https://id.atlassian.com/manage-profile/security/api-tokens" target="_blank" rel="noreferrer" className="text-primary hover:text-primary/80">{msg("Atlassian account settings")}</a>.
          </p>
        )}
        <p>
          {jira
            ? msg(jiraText[method].help)
            : service === "GitLab"
              ? msg("Use read_api for viewing or api for replies and changes.")
              : msg("Grant access to the repositories, pull requests, issues and checks you need.")}
        </p>
        <TokenStorage />
      </div>
    </>
  );
}
