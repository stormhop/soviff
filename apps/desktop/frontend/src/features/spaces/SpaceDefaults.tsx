import type { Space } from "../../entities/session/model/generated";
import { useSettingsStore } from "../../entities/settings/model/settings-store";
import { cliAccount, hasSpaceAccount } from "../../entities/space/model/spaces";
import { useHostedAccounts } from "../../pages/tasks/HostedAccounts";
import { modes } from "../../entities/harness/model/permission-modes";
import { useProvidersQuery } from "../../shared/api/query-client";
import { msg } from "../../shared/i18n/use-translate";
import { SelectField } from "../../shared/ui/select";

export function SpaceDefaults({ space, change }: { space: Space; change: (patch: Partial<Space>) => void }) {
  const { data: providers = [] } = useProvidersQuery();
  const { data: hosted } = useHostedAccounts();
  const disabled = useSettingsStore((s) => s.settings.disabledAgents);
  const agents = providers
    .filter((agent) => agent.id === space.provider || (agent.ready && !disabled.includes(agent.id)))
    .map((agent) => ({ value: agent.id, label: agent.name }));
  if (space.provider && !agents.some((agent) => agent.value === space.provider))
    agents.push({ value: space.provider, label: space.provider });
  const sources = ["GitHub", "GitLab"].filter((provider) =>
    space.accounts?.[provider] || hosted?.accounts.some((account) => account.provider === provider));
  function setAccount(provider: string, id: string) {
    const { [provider]: _, ...accounts } = space.accounts ?? {};
    change({ accounts: id ? { ...accounts, [provider]: id } : accounts });
  }
  const field = (label: string, value: string, options: { value: string; label: string }[], save: (value: string) => void) => (
    <label key={label} className="grid min-w-0 gap-1 text-xs text-muted-foreground">
      {label}
      <SelectField
        aria-label={label}
        size="xs"
        className="w-full min-w-0"
        value={value}
        onValueChange={save}
        options={[{ value: "", label: msg("As in settings") }, ...options]}
      />
    </label>
  );
  return (
    <div className="grid grid-cols-2 gap-2.5 rounded-md border border-border p-2.5" role="group" aria-label={msg("Defaults for {{space}}", { space: space.name.trim() || msg("New space") })}>
      {field(msg("Agent"), space.provider ?? "", agents, (provider) => change({ provider }))}
      {field(
        msg("Agent permissions"),
        space.permissionMode ?? "",
        modes.map(([value, label]) => ({ value, label: msg(label) })),
        (permissionMode) => change({ permissionMode }),
      )}
      {field(
        msg("Notifications"),
        space.notifications ?? "",
        [
          { value: "attention", label: msg("Only when an agent needs you") },
          { value: "off", label: msg("Off") },
        ],
        (notifications) => change({ notifications }),
      )}
      {sources.map((provider) => field(
        msg("{{provider}} account", { provider }),
        hasSpaceAccount(hosted, space, provider) ? space.accounts![provider] : "",
        [
          { value: cliAccount, label: provider === "GitHub" ? "CLI · gh" : "CLI · glab" },
          ...(hosted?.accounts ?? [])
            .filter((account) => account.provider === provider)
            .map((account) => ({ value: account.id, label: account.login + " · " + account.host })),
        ],
        (id) => setAccount(provider, id),
      ))}
    </div>
  );
}
