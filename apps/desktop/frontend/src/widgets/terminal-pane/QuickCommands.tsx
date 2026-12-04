import { Checkbox } from "@/components/ui/checkbox";
import { SelectField } from "@/components/ui/select";
import { Play, Plus } from "lucide-react";
import {useRouterStore} from "../../shared/router/hash-router";
import { useEffect,useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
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
            {q.kind === "terminal" && !q.enter && <span className="text-xs text-muted-foreground">Insert</span>}
          </DropdownMenuItem>
    );
  }
  return (
    <DropdownMenuSub>
      <DropdownMenuSubTrigger><Play fill="currentColor" strokeWidth={0} />Quick Commands</DropdownMenuSubTrigger>
      <DropdownMenuSubContent className="w-60">
        {!data?.length && <DropdownMenuItem disabled>No quick commands</DropdownMenuItem>}
        {localCommands.length > 0 && <DropdownMenuLabel>{project || "Project"}</DropdownMenuLabel>}
        {localCommands.map(renderCommand)}
        {localCommands.length > 0 && globalCommands.length > 0 && <><DropdownMenuSeparator /><DropdownMenuLabel>Global</DropdownMenuLabel></>}
        {globalCommands.map(renderCommand)}
        <DropdownMenuSeparator />
        <DropdownMenuItem onSelect={() => useRouterStore.getState().navigate({ screen: "settings", settingsSection: "quick-commands", target: "add-command" })}>
          <Plus />Add command
        </DropdownMenuItem>
      </DropdownMenuSubContent>
    </DropdownMenuSub>
  );
}
export function QuickCommandSettings() {
  const client = useQueryClient(),
    projects = useProjectsStore((s) => s.byId),
    list = useQuery(commands());
  const [draft, edit] = useState<Command | null>(null),
    [error, setError] = useState("");
  const field = (p: Partial<Command>) => edit(draft && { ...draft, ...p });
  const target=useRouterStore(s=>s.route.screen==="settings"?s.route.target:undefined);
  useEffect(()=>{
    if(target==="add-command")edit({id:crypto.randomUUID(),scope:"global",kind:"terminal",label:"",text:"",sortOrder:list.data?.length??0,enter:false});
  },[target]);
  async function save(op: string, q: Command) {
    try {
      await api("quick-commands/" + op, { quickCommand: q });
      await client.invalidateQueries({ queryKey: ["quick-commands"] });
      edit(null);
      setError("");
    } catch (e) {
      setError(String(e));
    }
  }
  return (
    <>
      <button
        className="btn"
        onClick={() =>
          edit({
            id: crypto.randomUUID(),
            scope: "global",
            kind: "terminal",
            label: "",
            text: "",
            sortOrder: list.data?.length || 0,
            enter: false,
          })
        }
      >
        Add command
      </button>
      {list.data?.map((q) => (
        <div key={q.id} className="set-row">
          <span className="grow">{q.label}</span>
          <button onClick={() => edit(q)}>Edit</button>
          <button
            onClick={() =>
              void navigator.clipboard
                .writeText(q.text)
                .catch((e) => setError(String(e)))
            }
          >
            Copy
          </button>
          <button
            onClick={async () => {
              if (await confirmAction({ title: "Delete " + q.label + "?", confirmLabel: "Delete", destructive: true }))
                void save("delete", q);
            }}
          >
            Delete
          </button>
        </div>
      ))}
      {draft && (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void save("save", draft);
          }}
        >
          <label>
            Label
            <input
              className="text-input"
              required
              value={draft.label}
              onChange={(e) => field({ label: e.target.value })}
            />
          </label>
          <label>
            Scope
            <SelectField
              value={draft.scope}
              onValueChange={(value) => field({ scope: value })}
              aria-label="Scope"
              className="w-full min-w-0"
              options={[
                { value: "global", label: "Global" },
                ...Object.values(projects).map((p) => ({ value: p.id, label: p.displayName })),
              ]}
            />
          </label>
          <label>
            Kind
            <SelectField
              value={draft.kind}
              onValueChange={(value) => field({ kind: value })}
              aria-label="Kind"
              className="w-full min-w-0"
              options={[
                { value: "terminal", label: "Terminal" },
                { value: "prompt", label: "Prompt" },
              ]}
            />
          </label>
          <label>
            Text
            <textarea
              className="text-input"
              required
              value={draft.text}
              onChange={(e) => field({ text: e.target.value })}
            />
          </label>
          {draft.kind === "terminal" && (
            <label>
              <Checkbox
                checked={draft.enter}
                onCheckedChange={(checked) => field({ enter: checked === true })}
              />
              Press Enter
            </label>
          )}
          <button type="submit">Save</button>
          <button type="button" onClick={() => edit(null)}>
            Cancel
          </button>
        </form>
      )}
      {(error || list.error) && (
        <p role="alert">{error || String(list.error)}</p>
      )}
    </>
  );
}
