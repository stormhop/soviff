import { createTaskDraft, showTaskChat } from "../task-chat";
import { useContext, useEffect, useMemo, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { useThreadsStore } from "../../../entities/session/model/threads-store";
import type { Thread, ThreadSnapshot } from "../../../entities/session/model/types";
import { useProjectsStore } from "../../../entities/project/model/projects-store";
import { workspaceSettings } from "../../../entities/space/model/spaces";
import type { Workspace } from "../../../entities/workspace/model/generated-workspace";
import { TaskSpace, useTaskWorkspaces } from "../use-task-workspaces";
import { api } from "../../../shared/api/client";
import { useProvidersQuery } from "../../../shared/api/query-client";
import { msg } from "../../../shared/i18n/use-translate";
import { tasksWindow } from "../../../shared/router/hash-router";
import { Button } from "../../../shared/ui/button";
import { Checkbox } from "../../../shared/ui/checkbox";
import { Dialog, DialogBody, DialogContent, DialogFooter, DialogTitle } from "../../../shared/ui/dialog";
import { DiffStat } from "../../../shared/ui/DiffStat";
import { Field, FieldLabel } from "../../../shared/ui/field";
import { Textarea } from "../../../shared/ui/input";
import { SelectField } from "../../../shared/ui/select";
import { jiraApi } from "./api";
import { jiraChatContext, type JiraContextPart } from "./chat-context";
import { loadJiraState, needsTransitionForm, saveJiraState, workspaceForIssue } from "./helpers";
import { refreshIssue, useIssueChats } from "./issue-data";
import { BusyIcon } from "./JiraLoading";
import { RepositoryPicker } from "./RepositoryPicker";
import type { JiraIssue } from "./types";

const PARTS: readonly { id: JiraContextPart; label: string }[] = [
  { id: "description", label: "Description" },
  { id: "comments", label: "Comments" },
  { id: "fields", label: "Fields and labels" },
  { id: "epic", label: "Epic" },
];

const chatTitle = (text: string) => (text.length > 70 ? text.slice(0, 69).trimEnd() + "…" : text);

export function JiraStartChat({ issue: initial, onClose, onOpen }: { issue: JiraIssue; onClose: () => void; onOpen?: () => void }) {
  const client = useQueryClient();
  const projects = useProjectsStore((state) => state.byId);
  const workspaces = useTaskWorkspaces();
  const previewSpace = useContext(TaskSpace);
  const providers = useProvidersQuery().data ?? [];
  const chats = useIssueChats()(initial);
  const siteId = initial.siteId ?? "";
  const detail = useQuery({
    queryKey: ["jira-issue-detail", siteId, initial.key],
    staleTime: 10_000,
    queryFn: ({ signal }) => jiraApi.getIssue(initial.key, siteId, signal),
  });
  const comments = useQuery({
    queryKey: ["jira-issue-comments", siteId, initial.key],
    staleTime: 10_000,
    queryFn: ({ signal }) => jiraApi.listComments(initial.key, siteId, signal),
  });
  const transitions = useQuery({
    queryKey: ["jira-transitions", siteId, initial.key],
    staleTime: 15_000,
    queryFn: ({ signal }) => jiraApi.listTransitions(initial.key, siteId, signal),
  });
  const issue = detail.data ?? initial;
  const defaultPrompt = msg("Study the issue and suggest a plan of changes in this repository.");
  const [picked, setPicked] = useState("");
  const [prompt, setPrompt] = useState(defaultPrompt);
  const [skipped, setSkipped] = useState<ReadonlySet<JiraContextPart>>(new Set());
  const [agent, setAgent] = useState("");
  const [transitionId, setTransitionId] = useState("");
  const [showContext, setShowContext] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const all = useMemo(() => {
    const linked = workspaceForIssue(initial);
    const last = loadJiraState("repository", siteId + "." + initial.project.key, "");
    const rank = (workspace: Workspace) =>
      chats.some((chat) => chat.workspaceId === workspace.id) ? 0 : linked(workspace) ? 1 : workspace.id === last ? 2 : 3;
    return workspaces
      .filter((item) => !item.pathUnavailable && !projects[item.projectId].pathUnavailable)
      .sort((a, b) => rank(a) - rank(b) || Number(b.isMain) - Number(a.isMain) || (b.lastActivityAt ?? "").localeCompare(a.lastActivityAt ?? ""));
  }, [workspaces, projects, initial, siteId, chats]);
  const name = (workspace: Workspace) => projects[workspace.projectId]?.displayName ?? workspace.displayName;
  const selected = all.find((item) => item.id === picked) ?? all[0];
  const preferred = selected ? workspaceSettings(selected.id).provider : "";
  const provider = agent || (providers.some((item) => item.id === preferred) ? preferred : providers[0]?.id ?? "");

  const available: Record<JiraContextPart, boolean> = {
    description: !!issue.description?.trim(),
    comments: !!comments.data?.length,
    fields: true,
    epic: !!issue.epic,
  };
  const parts = new Set(PARTS.map((part) => part.id).filter((id) => available[id] && !skipped.has(id)));
  const loading = detail.isLoading || comments.isLoading;
  const context = jiraChatContext(issue, comments.data ?? [], parts);
  const choices = (transitions.data ?? []).filter((item) => !needsTransitionForm(item));
  useEffect(() => {
    if (transitionId && transitions.data && !choices.some((item) => item.id === transitionId)) setTransitionId("");
  });

  async function start(send: boolean, beside = false) {
    if (!selected || !provider || busy || loading || (send && !prompt.trim())) return;
    setBusy(true);
    setError("");
    try {
      const text = prompt.trim();
      const attachment = { kind: "issue", label: issue.key + " · " + issue.title, content: context };
      const chat = await createTaskDraft({
        workspaceId: selected.id,
        spaceId: previewSpace,
        provider,
        prompt: text,
        attachment,
        title: chatTitle(text && text !== defaultPrompt ? text.split("\n")[0] : issue.title),
        issue: { siteId, key: issue.key, title: issue.title, url: issue.url, type: issue.issueType.name },
      });
      const store = useThreadsStore.getState();
      const transition = choices.find((item) => item.id === transitionId);
      if (transition) {
        void jiraApi.updateIssue(issue.key, { transitionId: transition.id }, siteId)
          .then((result) => { if (!result.ok) throw new Error(result.error); })
          .catch((cause) => toast.error(msg("{{key}} stays in {{status}}. {{error}}", {
            key: issue.key, status: issue.status.name, error: cause instanceof Error ? cause.message : String(cause),
          })))
          .finally(() => void refreshIssue(client, issue));
      }
      saveJiraState("repository", siteId + "." + initial.project.key, selected.id);
      await showTaskChat(chat, beside, previewSpace);
      onClose();
      onOpen?.();
      if (!send) return;
      try {
        const snapshot = await api<ThreadSnapshot>("thread/send", { id: chat.id, repo: chat.repo, prompt: text, attachments: [attachment] });
        store.hydrateSnapshot(snapshot);
        if (store.getDraft(chat.repo, chat.id).prompt === text) store.clearDraft(chat.repo, chat.id);
      } catch (cause) {
        toast.error(msg("The message was not sent. It is saved as a draft in the chat."), { description: cause instanceof Error ? cause.message : String(cause) });
      }
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
      setBusy(false);
    }
  }

  return (
    <Dialog open onOpenChange={(open) => { if (!open && !busy) onClose(); }}>
      <DialogContent scrollable="body" busy={busy} className="max-w-[560px]" aria-describedby={undefined}>
        <DialogTitle>{msg("New chat for {{key}}", { key: issue.key })}</DialogTitle>
        <form
          className="contents"
          onSubmit={(event) => {
            event.preventDefault();
            void start(true);
          }}
          onKeyDown={(event) => {
            if (event.key !== "Enter" || !(event.metaKey || event.ctrlKey)) return;
            event.preventDefault();
            void start(true);
          }}
        >
          <DialogBody className="grid gap-3.5 py-0.5">
            <div className="grid gap-1.5" role="group" aria-label={msg("Repository")}>
              <FieldLabel>{msg("Repository")}</FieldLabel>
              <RepositoryPicker
                items={all.map((item) => ({ id: item.id, name: name(item), branch: item.branch, chat: chats.some((chat) => chat.workspaceId === item.id) }))}
                value={selected?.id ?? ""}
                onChange={setPicked}
              />
              <p className="flex flex-wrap items-center gap-x-1.5 text-xs text-muted-foreground">
                {!all.length ? msg("Add a project in Soviff first") : msg("The agent works in this folder, on its current branch.")}
                {!!selected && (selected.added > 0 || selected.deleted > 0) && <span className="flex items-center gap-1">{msg("Uncommitted changes:")} <DiffStat added={selected.added} deleted={selected.deleted} hideZero /></span>}
              </p>
            </div>
            <Field label={msg("What to do")}>
              <Textarea rows={3} value={prompt} onChange={(event) => setPrompt(event.target.value)} />
            </Field>
            <div className="grid gap-2" role="group" aria-label={msg("Context from Jira")}>
              <FieldLabel>{msg("Context from Jira")}</FieldLabel>
              <div className="grid grid-cols-2 gap-x-4 gap-y-1.5">
                {PARTS.map((part) => (
                  <label key={part.id} className="flex items-center gap-2 text-ui has-disabled:opacity-50">
                    <Checkbox
                      checked={parts.has(part.id)}
                      disabled={!available[part.id]}
                      onCheckedChange={(checked) => setSkipped((current) => {
                        const next = new Set(current);
                        if (checked === true) next.delete(part.id);
                        else next.add(part.id);
                        return next;
                      })}
                    />
                    {msg(part.label)}
                    {part.id === "comments" && !!comments.data?.length && <span className="text-xs text-muted-foreground">{comments.data.length}</span>}
                  </label>
                ))}
              </div>
              {(detail.error || comments.error) && <p role="alert" className="text-xs text-destructive">{msg("Part of the issue could not be loaded.")} {String(detail.error ?? comments.error)}</p>}
              <Button type="button" variant="ghost-muted" size="xs" className="-ml-1.5 w-fit" aria-expanded={showContext} onClick={() => setShowContext(!showContext)}>
                {showContext ? msg("Hide context") : msg("What the agent will see")}
              </Button>
              {showContext && <pre className="jira-context scrollbar-sleek">{context}</pre>}
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div className="grid min-w-0 gap-1.5">
                <FieldLabel>{msg("Agent")}</FieldLabel>
                <SelectField className="w-full" aria-label={msg("Agent")} value={provider} placeholder={msg("No agents available")} options={providers.map((item) => ({ value: item.id, label: item.name }))} onValueChange={setAgent} />
              </div>
              <div className="grid min-w-0 gap-1.5">
                <FieldLabel>{msg("Issue status")}</FieldLabel>
                <SelectField
                  className="w-full"
                  aria-label={msg("Issue status")}
                  value={transitionId || "keep"}
                  options={[
                    { value: "keep", label: msg("Keep {{status}}", { status: issue.status.name }) },
                    ...choices.map((item) => ({ value: item.id, label: item.to.name })),
                  ]}
                  onValueChange={(value) => setTransitionId(value === "keep" ? "" : value)}
                />
              </div>
            </div>
            {error && <p role="alert" className="text-xs text-destructive [overflow-wrap:anywhere]">{error}</p>}
          </DialogBody>
          <DialogFooter>
            {!tasksWindow && !previewSpace && <Button type="button" variant="outline" disabled={busy || loading || !selected || !provider} onClick={() => void start(false, true)}>{msg("Open beside")}</Button>}
            <Button type="button" variant="outline" disabled={busy || loading || !selected || !provider} onClick={() => void start(false)}>{msg("Open as draft")}</Button>
            <Button type="submit" disabled={busy || loading || !selected || !provider || !prompt.trim()} aria-busy={busy || loading || undefined}>{(busy || loading) && <BusyIcon />}{msg("Start chat")}</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
