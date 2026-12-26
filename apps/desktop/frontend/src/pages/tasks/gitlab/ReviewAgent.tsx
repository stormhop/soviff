import { useMemo, useState } from "react";
import { GitBranch, PanelRight } from "lucide-react";
import { useThreadList } from "../../../entities/session/model/thread-list";
import { chatDisplayTitle } from "../../../entities/provider/model/types";
import { useProjectsStore } from "../../../entities/project/model/projects-store";
import { workspaceSettings } from "../../../entities/space/model/spaces";
import { useTaskWorkspaces } from "../use-task-workspaces";
import { useProvidersQuery } from "../../../shared/api/query-client";
import { msg } from "../../../shared/i18n/use-translate";
import { tasksWindow } from "../../../shared/router/hash-router";
import { Button } from "../../../shared/ui/button";
import { Dialog, DialogBody, DialogContent, DialogFooter, DialogTitle } from "../../../shared/ui/dialog";
import { Field, FieldLabel } from "../../../shared/ui/field";
import { Textarea } from "../../../shared/ui/input";
import { SelectField } from "../../../shared/ui/select";
import type { Task } from "../data";
import type { AttachedWorkspaceInfo } from "../GitHubTaskList";
import { RepositoryPicker } from "../jira/RepositoryPicker";
import { createTaskDraft, showTaskChat } from "../task-chat";

export type AgentMaterial = { label: string; context: string; prompt: string };

export function ReviewAgent({
  task,
  material,
  workspace,
  start,
  onClose,
  onOpen,
}: {
  task: Task;
  material: AgentMaterial;
  workspace: AttachedWorkspaceInfo | null;
  start: (task: Task) => void;
  onClose: () => void;
  onOpen?: () => void;
}) {
  const providers = useProvidersQuery().data ?? [];
  const projects = useProjectsStore((s) => s.byId);
  const workspaces = useTaskWorkspaces();
  const { threads } = useThreadList();
  const [picked, pick] = useState("");
  const [threadId, selectChat] = useState("");
  const [agent, setAgent] = useState("");
  const [prompt, change] = useState(material.prompt);
  const [context, edit] = useState(material.context.slice(-32_000));
  const [busy, setBusy] = useState(false);
  const [error, fail] = useState("");
  const choices = useMemo(
    () =>
      workspaces
        .filter(
          (ws) =>
            !projects[ws.projectId].pathUnavailable &&
            !ws.pathUnavailable &&
            (!task.projectId || ws.projectId === task.projectId),
        )
        .sort(
          (a, b) =>
            Number(b.id === workspace?.id) - Number(a.id === workspace?.id) ||
            Number(b.branch === task.branch) - Number(a.branch === task.branch) ||
            Number(b.isMain) - Number(a.isMain) ||
            b.lastActivityAt.localeCompare(a.lastActivityAt),
        ),
    [workspaces, projects, task.projectId, task.branch, workspace?.id],
  );
  const selected = picked
    ? choices.find((ws) => ws.id === picked)
    : task.projectId || workspace
      ? choices[0]
      : undefined;
  const recent = useMemo(
    () =>
      !selected || tasksWindow
        ? []
        : Object.values(threads)
            .filter((thread) => !thread.archived && !thread.teamParentId && thread.workspaceId === selected.id)
            .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)),
    [threads, selected],
  );
  const existing = recent.find((thread) => thread.id === threadId);
  const preferred = selected ? workspaceSettings(selected.id).provider : "";
  const provider = threadId
    ? existing?.provider
    : agent || (providers.some((p) => p.id === preferred) ? preferred : (providers[0]?.id ?? ""));
  const label = task.repo + " " + task.id;
  const content = [
    label + " · " + task.title,
    task.url,
    [task.branch, task.targetBranch].filter(Boolean).join(" → "),
    context.trim(),
  ]
    .filter(Boolean)
    .join("\n\n");

  async function draft(beside: boolean) {
    if (busy || !selected || !provider) return;
    setBusy(true);
    fail("");
    try {
      const chat = await createTaskDraft({
        workspaceId: selected.id,
        threadId: existing?.id,
        provider,
        prompt: prompt.trim(),
        title: task.id + " · " + task.title.slice(0, 80),
        attachment: { kind: "issue", label: label + " · " + material.label, content },
      });
      await showTaskChat(chat, beside);
      onClose();
      onOpen?.();
    } catch (e) {
      fail(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog
      open
      onOpenChange={(value) => {
        if (!value && !busy) onClose();
      }}
    >
      <DialogContent
        scrollable="body"
        className="max-w-[570px]"
        showCloseButton
        busy={busy}
        aria-describedby={undefined}
      >
        <DialogTitle>{msg("Chat about {{key}}", { key: label })}</DialogTitle>
        <DialogBody className="grid gap-3">
          <div className="grid min-w-0 gap-1.5">
            <FieldLabel>{msg("Workspace")}</FieldLabel>
            <RepositoryPicker
              items={choices.map((ws) => ({
                id: ws.id,
                name: projects[ws.projectId].displayName,
                branch: ws.branch || ws.displayName,
                chat: false,
              }))}
              value={selected?.id ?? ""}
              onChange={(id) => {
                pick(id);
                selectChat("");
              }}
            />
            {selected && task.branch && selected.branch !== task.branch && (
              <p className="break-all text-xs text-status-warning-foreground">
                {msg("The workspace is on a different branch. Merge request branch: {{branch}}", {
                  branch: task.branch,
                })}
              </p>
            )}
            {!selected && (
              <p className="text-xs text-muted-foreground">
                {msg("Choose a local workspace or create one for this merge request.")}
              </p>
            )}
          </div>
          <div className="flex flex-wrap gap-3">
            {(recent.length > 0 || threadId) && (
              <div className="grid min-w-0 flex-[2_1_210px] gap-1.5">
                <FieldLabel>{msg("Chat")}</FieldLabel>
                <SelectField
                  className="w-full min-w-0"
                  aria-label={msg("Target chat")}
                  value={threadId}
                  options={[
                    { value: "", label: msg("New chat") },
                    ...recent.map((thread) => ({
                      value: thread.id,
                      label: chatDisplayTitle(thread.title),
                    })),
                  ]}
                  onValueChange={selectChat}
                />
              </div>
            )}
            <div className="grid min-w-0 flex-[1_1_135px] gap-1.5">
              <FieldLabel>{msg("Agent")}</FieldLabel>
              <SelectField
                className="w-full"
                aria-label={msg("Agent")}
                value={provider ?? ""}
                disabled={!!existing}
                options={providers.map((p) => ({ value: p.id, label: p.name }))}
                onValueChange={setAgent}
                placeholder={msg("No agents available")}
              />
            </div>
          </div>
          {threadId && !existing && (
            <p role="alert" className="text-xs text-destructive">
              {msg("The selected chat is no longer available.")}
            </p>
          )}
          <Field label={msg("What to do")}>
            <Textarea value={prompt} onChange={(e) => change(e.target.value)} rows={2} />
          </Field>
          <Field label={material.label}>
            <Textarea
              variant="code"
              rows={6}
              value={context}
              onChange={(e) => edit(e.target.value)}
              aria-label={msg("Agent context")}
            />
          </Field>
          <p className="text-xs text-muted-foreground">
            {existing
              ? msg("Adds to the current draft. Nothing is sent until you press Send.")
              : msg("Review the context before sending. The chat opens as a draft.")}
          </p>
          {error && (
            <p role="alert" className="break-words text-xs text-destructive">
              {error}
            </p>
          )}
        </DialogBody>
        <DialogFooter>
          <Button
            variant="ghost-muted"
            className="mr-auto"
            disabled={busy}
            onClick={() => {
              onClose();
              onOpen?.();
              start({ ...task, body: [prompt, content].filter(Boolean).join("\n\n") });
            }}
          >
            <GitBranch />
            {msg("New workspace")}
          </Button>
          <Button
            variant={tasksWindow ? "default" : "outline"}
            disabled={busy || !selected || !provider}
            onClick={() => void draft(false)}
          >
            {msg("Open as draft")}
          </Button>
          {!tasksWindow && (
            <Button disabled={busy || !selected || !provider} onClick={() => void draft(true)}>
              <PanelRight />
              {msg("Open beside")}
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
