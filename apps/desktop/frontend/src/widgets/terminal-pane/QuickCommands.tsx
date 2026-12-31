import { SkeletonRows } from "../../shared/ui/skeleton";
import { msg } from "../../shared/i18n/use-translate";
import { Button } from "../../shared/ui/button";
import { Hint } from "../../shared/ui/Hint";
import { Input } from "../../shared/ui/input";
import { Textarea } from "../../shared/ui/input";
import { SettingsEmpty, SettingsGroup } from "../../pages/settings/ui/SettingsGroup";
import { SettingRow } from "../../pages/settings/ui/SettingRow";
import { Checkbox } from "@/components/ui/checkbox";
import { SelectField } from "@/components/ui/select";
import { Copy, Pencil, Play, Plus, Settings, SquareTerminal, Trash2 } from "lucide-react";
import {useRouterStore} from "../../shared/router/hash-router";
import { useEffect,useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { copyText } from "../../shared/lib/clipboard";
import { api } from "../../shared/api/client";
import { useProjectsStore } from "../../entities/project/model/projects-store";
import { useWorkspacesStore } from "../../entities/workspace/model/workspaces-store";
import { useThreadsStore } from "../../entities/session/model/threads-store";
import { useWorkspaceStore } from "../../entities/ui-layout/model/ui-layout-store";
import {
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
} from "../../shared/ui/dropdown-menu";
import type { Tab } from "../../entities/workspace-layout/model/layout";
import { confirmAction } from "../../shared/ui/confirm-dialog";

type Command = {
  id: string;
  scope: string;
  kind: string;
  label: string;
  text: string;
  enter: boolean;
  sortOrder: number;
};
function commands(projectId = "") {
  return {
    queryKey: ["quick-commands", projectId],
    queryFn: () => api<Command[]>("quick-commands/list", { projectId }),
  };
}
export function QuickCommandMenu({
  workspaceId,
  tab,
}: {
  workspaceId: string;
  tab?: Tab;
}) {
  const scope = useWorkspacesStore((s) => s.byId[workspaceId]?.projectId);
  const { data } = useQuery(commands(scope || "global"));
  const project = useProjectsStore(s => scope ? s.byId[scope]?.displayName : undefined);
  const localCommands = data?.filter(command => command.scope !== "global") ?? [];
  const globalCommands = data?.filter(command => command.scope === "global") ?? [];
  async function run(q: Command) {
    if (!tab) return;
    if (q.kind === "terminal") {
      await api("pty/input", {
        id: tab.entityId,
        data: q.text + (q.enter ? "\r" : ""),
      });
      return;
    }
    const s = useThreadsStore.getState(),
      t = s.threadsById[tab.entityId];
    if (!t) return;
    const draft = s.getDraft(t.repo, t.id);
    s.setDraft(t.repo, t.id, {
      ...draft,
      prompt: [draft.prompt, q.text].filter(Boolean).join("\n"),
    });
  }

  function renderCommand(q: Command) {
    return (
      <DropdownMenuItem
            key={q.id}
            disabled={
              q.kind === "prompt"
                ? tab?.contentType !== "agent-session"
                : tab?.contentType !== "terminal"
            }
            onSelect={() =>
              void run(q).catch((e) =>
                useWorkspaceStore.getState().setToast(String(e)),
              )
            }
          >
            <Play className="size-3.5 text-muted-foreground" fill="currentColor" strokeWidth={0} />
            <span className="min-w-0 flex-1 truncate">{q.label}</span>
            {q.kind === "terminal" && !q.enter && <span className="text-xs text-muted-foreground">{msg("Insert")}</span>}
          </DropdownMenuItem>
    );
  }
  return (
    <>
    {tab?.contentType === "terminal" && (
      <DropdownMenuItem onSelect={() => useRouterStore.getState().navigate({ screen: "settings", settingsSection: "terminal" })}>
        <Settings />{msg("Terminal settings")}
      </DropdownMenuItem>
    )}
    <DropdownMenuSub>
      <DropdownMenuSubTrigger><Play fill="currentColor" strokeWidth={0} />{msg("Quick Commands")}</DropdownMenuSubTrigger>
      <DropdownMenuSubContent className="w-60">
        {!data?.length && <DropdownMenuItem disabled>{msg("No quick commands")}</DropdownMenuItem>}
        {localCommands.length > 0 && <DropdownMenuLabel>{project || msg("Project")}</DropdownMenuLabel>}
        {localCommands.map(renderCommand)}
        {localCommands.length > 0 && globalCommands.length > 0 && <><DropdownMenuSeparator /><DropdownMenuLabel>{msg("Global")}</DropdownMenuLabel></>}
        {globalCommands.map(renderCommand)}
        <DropdownMenuSeparator />
        <DropdownMenuItem onSelect={() => useRouterStore.getState().navigate({ screen: "settings", settingsSection: "quick-commands", target: "add-command" })}>
          <Plus />{msg("Add command")}</DropdownMenuItem>
      </DropdownMenuSubContent>
    </DropdownMenuSub>
    </>
  );
}
export function QuickCommandSettings() {
  const client = useQueryClient(),
    projects = useProjectsStore((s) => s.byId),
    list = useQuery(commands());
  const [draft, edit] = useState<Command | null>(null),
    [error, setError] = useState(""),
    [saving, setSaving] = useState(false);
  const field = (p: Partial<Command>) => edit(draft && { ...draft, ...p });
  const target = useRouterStore((s) =>
    s.route.screen === "settings" ? s.route.target : undefined,
  );
  function add() {
    setError("");
    edit({
      id: crypto.randomUUID(),
      scope: "global",
      kind: "terminal",
      label: "",
      text: "",
      sortOrder: list.data?.length ?? 0,
      enter: false,
    });
  }
  useEffect(() => {
    if (target === "add-command" && list.isSuccess) add();
  }, [target, list.isSuccess]);
  async function save(op: string, q: Command) {
    if (saving) return;
    setSaving(true);
    try {
      await api("quick-commands/" + op, { quickCommand: q });
      await client.invalidateQueries({ queryKey: ["quick-commands"] });
      edit(null);
      setError("");
    } catch (e) {
      setError(String(e));
    } finally {
      setSaving(false);
    }
  }
  const empty = list.data?.length === 0;
  const addButton = (
    <Button
      id="add-command"
      size="sm"
      variant="outline"
      disabled={!list.isSuccess || saving}
      onClick={add}
    >
      <Plus />
      {msg("Add command")}
    </Button>
  );
  return (
    <>
      <SettingsGroup
        title={msg("Saved commands")}
        id="saved-commands"
        action={!empty && addButton}
      >
        {list.isPending && (
          <SkeletonRows label={msg("Loading commands…")} rows={3} detail />
        )}
        {empty && (
          <SettingsEmpty icon={<SquareTerminal className="size-5" />}>
            {msg("No saved commands")}
            {addButton}
          </SettingsEmpty>
        )}
        {list.data?.map((q) => (
          <SettingRow
            key={q.id}
            name={q.label}
            detail={
              q.scope === "global" ? msg("Global") : projects[q.scope]?.displayName
            }
          >
            <Hint label={msg("Edit")}>
            <Button
              size="icon-xs"
              variant="ghost-muted"
              aria-label={msg("Edit")}
              disabled={saving}
              onClick={() => edit(q)}
            >
              <Pencil />
            </Button>
            </Hint>
            <Hint label={msg("Copy")}>
            <Button
              size="icon-xs"
              variant="ghost-muted"
              aria-label={msg("Copy")}
              onClick={() =>
                void copyText(q.text)
                  .catch((e) => setError(String(e)))
              }
            >
              <Copy />
            </Button>
            </Hint>
            <Hint label={msg("Delete")}>
            <Button
              size="icon-xs"
              variant="ghost-muted-destructive"
              aria-label={msg("Delete")}
              disabled={saving}
              onClick={async () => {
                if (
                  await confirmAction({
                    title: msg("Delete ") + q.label + "?",
                    confirmLabel: msg("Delete"),
                    destructive: true,
                  })
                ) {
                  void save("delete", q);
                }
              }}
            >
              <Trash2 />
            </Button>
            </Hint>
          </SettingRow>
        ))}
      </SettingsGroup>
      {draft && (
        <SettingsGroup title={msg("Command")}>
          <form
            className="grid gap-3 py-4"
            onSubmit={(e) => {
              e.preventDefault();
              void save("save", draft);
            }}
          >
            <label className="grid gap-1 settings-label">{msg("Label")}<Input
                autoFocus
                required
                value={draft.label}
                onChange={(e) => field({ label: e.target.value })}
              />
            </label>
            <label className="grid gap-1 settings-label">{msg("Scope")}<SelectField
                value={draft.scope}
                onValueChange={(value) => field({ scope: value })}
                aria-label={msg("Scope")}
                className="w-full min-w-0"
                options={[
                  { value: "global", label: msg("Global") },
                  ...Object.values(projects).filter((p) => !p.task).map((p) => ({
                    value: p.id,
                    label: p.displayName,
                  })),
                ]}
              />
            </label>
            <label className="grid gap-1 settings-label">{msg("Kind")}<SelectField
                value={draft.kind}
                onValueChange={(value) => field({ kind: value })}
                aria-label={msg("Kind")}
                className="w-full min-w-0"
                options={[
                  { value: "terminal", label: msg("Terminal") },
                  { value: "prompt", label: msg("Prompt") },
                ]}
              />
            </label>
            <label className="grid gap-1 settings-label">{msg("Text")}<Textarea
                variant="code"
                required
                value={draft.text}
                onChange={(e) => field({ text: e.target.value })}
              />
            </label>
            {draft.kind === "terminal" && (
              <label className="flex items-center gap-2 text-sm">
                <Checkbox
                  checked={draft.enter}
                  onCheckedChange={(checked) =>
                    field({ enter: checked === true })
                  }
                />{msg("Press Enter")}</label>
            )}
            <div className="flex justify-end gap-2">
              <Button
                size="sm"
                variant="outline"
                type="button"
                disabled={saving}
                onClick={() => edit(null)}
              >
                {msg("Cancel")}
              </Button>
              <Button size="sm" type="submit" disabled={saving}>{msg("Save")}</Button>
            </div>
          </form>
        </SettingsGroup>
      )}
      {(error || list.error) && (
        <p role="alert">{error || String(list.error)}</p>
      )}
    </>
  );
}
