import { useEffect, useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowRight, GitCommitHorizontal, LoaderCircle, Sparkles } from "lucide-react";
import { toast } from "sonner";
import { useProjectsStore } from "../../entities/project/model/projects-store";
import { projectSpaceId, spaceAccount, useSpaces } from "../../entities/space/model/spaces";
import { useWorkspacesStore } from "../../entities/workspace/model/workspaces-store";
import { reportError } from "../../shared/api/activity";
import { api } from "../../shared/api/client";
import { useGitStateQuery } from "../../shared/api/query-client";
import { msg } from "../../shared/i18n/english";
import { Button } from "../../shared/ui/button";
import { Checkbox } from "../../shared/ui/checkbox";
import { Dialog, DialogBody, DialogContent, DialogFooter, DialogTitle } from "../../shared/ui/dialog";
import { Field, FieldLabel } from "../../shared/ui/field";
import { Input } from "../../shared/ui/input";
import { SelectField } from "../../shared/ui/select";
import { browse } from "./data";
import type { Label, LabelScope } from "./gitlab/MergeLabels";
import { OptionPicker, type Choice } from "./gitlab/OptionPicker";
import { LabelsField, PeopleField } from "./gitlab/ReviewFields";
import { reviewWords } from "./gitlab/words";
import { formatHostedError } from "./hosted-error";
import { MarkdownEditor } from "./MarkdownEditor";
import { defaultTemplate, startingBase, suggestedText, type Comparison, type ReviewForm } from "./new-review";
import { getReviewPreferences } from "./preferences";
import "./create-review.css";
import "./gitlab/gitlab.css";

const shownCommits = 3;

function useCheckouts(projectId: string) {
  const workspaces = useWorkspacesStore((s) => s.byId);
  return useMemo(() => {
    const seen = new Set<string>();
    return Object.values(workspaces)
      .filter((ws) => ws.projectId === projectId && ws.kind !== "folder" && ws.branch && !ws.isArchived && !ws.pathUnavailable && !ws.hiddenAt)
      .sort((a, b) => Number(a.isMain) - Number(b.isMain) || b.lastActivityAt.localeCompare(a.lastActivityAt))
      .filter((ws) => !seen.has(ws.branch!) && seen.add(ws.branch!));
  }, [workspaces, projectId]);
}

export default function CreateReview({ provider, projectIds, workspaceId, close }: {
  provider: "GitHub" | "GitLab";
  projectIds: string[];
  workspaceId?: string;
  close: () => void;
}) {
  const client = useQueryClient();
  const words = reviewWords(provider);
  const lab = provider === "GitLab";
  const mark = lab ? "!" : "#";
  const projects = useProjectsStore((s) => s.byId);
  const spaces = useSpaces();
  const [projectId, chooseProject] = useState(projectIds[0]);
  const spaceId = projectSpaceId(projects[projectId], spaces);
  const accountId = spaceAccount(spaces.find((space) => space.id === spaceId), provider);
  const scope = useMemo<LabelScope>(() => ({ provider, account: { siteId: accountId }, spaceId, projectId }), [provider, accountId, spaceId, projectId]);
  const checkouts = useCheckouts(projectId);
  const local = useMemo(() => checkouts.map((ws) => ({ name: ws.branch!, workspaceId: ws.id })), [checkouts]);
  const form = useQuery({
    queryKey: ["review-form", scope],
    queryFn: ({ signal }) => api<ReviewForm>("hosted/inbox/review/form", scope, signal),
    staleTime: 60_000,
    retry: false,
  });
  const defaultBranch = form.data?.defaultBranch ?? "";
  const [pickedSource, pickSource] = useState<Choice>();
  const [pickedTarget, pickTarget] = useState<string>();
  const source: Choice = pickedSource ??
    local.find((row) => (workspaceId ? row.workspaceId === workspaceId : !!defaultBranch && row.name !== defaultBranch)) ?? { name: "" };
  const checkout = checkouts.find((ws) => ws.id === source.workspaceId);
  const target = pickedTarget ?? startingBase(checkout?.baseRef, defaultBranch, source.name);
  const git = useGitStateQuery(checkout?.path ?? "", !!checkout);
  const comparable = !!source.name && !!target && source.name !== target;
  const comparison = useQuery({
    queryKey: ["review-compare", scope, source.name, source.workspaceId, git.data?.head, target],
    enabled: comparable && (!checkout || !!git.data),
    queryFn: ({ signal }) =>
      api<Comparison>("hosted/inbox/review/compare", { ...scope, workspaceId: source.workspaceId, newReview: { base: target, head: source.name } }, signal),
    staleTime: 15_000,
    retry: false,
  });
  const diff = comparable ? comparison.data : undefined;
  const templates = form.data?.templates ?? [];
  const [typedTitle, setTitle] = useState<string>();
  const [typedBody, setBody] = useState<string>();
  const [templateFile, setTemplate] = useState<string>();
  const template = templateFile === undefined ? defaultTemplate(templates) : templates.find((item) => item.file === templateFile);
  const suggested = suggestedText(diff, template);
  const title = typedTitle ?? suggested.title;
  const body = typedBody ?? suggested.body;
  const [assignees, setAssignees] = useState<string[]>([]);
  const [reviewers, setReviewers] = useState<string[]>([]);
  const [labels, setLabels] = useState<Label[]>([]);
  const [milestone, setMilestone] = useState<Choice>({ id: 0, name: "" });
  const [draft, setDraft] = useState(getReviewPreferences().draft);
  const [squash, setSquash] = useState<boolean>();
  const [removeSource, setRemoveSource] = useState<boolean>();
  const squashOption = form.data?.squash;
  const squashed = squashOption === "always" || (squashOption !== "never" && (squash ?? squashOption === "default_on"));
  useEffect(() => {
    setAssignees([]);
    setReviewers([]);
    setLabels([]);
    setMilestone({ id: 0, name: "" });
  }, [projectId]);

  const generate = useMutation({
    mutationFn: async () => {
      const raw = await api<string>("hosted/generate", { workspaceId: source.workspaceId, baseRef: target, always: getReviewPreferences().template });
      const text = JSON.parse(raw.replace(/^```(?:json)?\s*|\s*```$/g, ""));
      if (typeof text.title !== "string" || typeof text.body !== "string") throw new Error(msg("Invalid generated draft"));
      return text as { title: string; body: string };
    },
    onSuccess: (text) => {
      setTitle(text.title);
      setBody(text.body);
    },
  });
  const save = useMutation({
    networkMode: "always",
    retry: false,
    mutationFn: () =>
      api<{ url: string; number: number; warning?: string }>("hosted/create-pr", {
        ...scope,
        workspaceId: source.workspaceId,
        ...(checkout && git.data && {
          expectedBranch: git.data.branch,
          expectedHead: git.data.head,
          expectedRemoteURLs: git.data.remoteURLs.origin,
        }),
        newReview: {
          title: title.trim(),
          body,
          base: target,
          head: source.name,
          draft,
          labels: labels.map((label) => label.name),
          assignees,
          reviewers,
          milestone: (lab ? milestone.id : milestone.number) ?? 0,
          ...(lab && { squash: squashed, removeSource: removeSource ?? !!form.data?.removeSource }),
        },
      }),
    onSuccess: ({ url, number, warning }) => {
      void client.invalidateQueries({ queryKey: ["review-compare"] });
      void client.invalidateQueries({ queryKey: ["hosted-reviews", projectId] });
      void client.invalidateQueries({ queryKey: ["review-inbox", "queue"] });
      if (checkout) void client.invalidateQueries({ queryKey: ["git-state", checkout.path] });
      close();
      const done = number ? words.created(mark + number) : words.created("");
      const action = { label: msg("Open"), onClick: () => void browse(url).catch(reportError) };
      if (warning) toast.warning(done, { description: msg("Some fields were not saved: {{reason}}", { reason: warning }), action });
      else toast.success(done, { action });
      if (getReviewPreferences().open) void browse(url).catch(reportError);
    },
  });
  const busy = save.isPending || generate.isPending;
  const stale = !!checkout && !!git.data && git.data.branch !== source.name;
  const blocked = !comparable || !diff || diff.total === 0 || !!diff.existing || stale || (!!checkout && !git.data);
  const chosenProject = projects[projectId];
  const submit = () => {
    if (!busy && !blocked && title.trim()) save.mutate();
  };
  const option = (label: string, checked: boolean, change: (checked: boolean) => void, disabled = false) => (
    <label className="flex w-fit items-center gap-2 text-ui">
      <Checkbox checked={checked} disabled={busy || disabled} onCheckedChange={(next) => change(next === true)} />
      {label}
    </label>
  );
  return (
    <Dialog open onOpenChange={(open) => !open && !busy && close()}>
      <DialogContent scrollable="body" busy={busy} className="max-w-[720px]" aria-describedby={undefined}>
        <DialogTitle className="pr-8">{words.create}</DialogTitle>
        <DialogBody className="grid gap-4 py-0.5">
          {projectIds.length > 1 && (
            <Field label={msg("Repository")}>
              <SelectField
                className="w-full min-w-0"
                aria-label={msg("Repository")}
                value={projectId}
                disabled={busy}
                onValueChange={(next) => {
                  chooseProject(next);
                  pickSource(undefined);
                  pickTarget(undefined);
                  setTemplate(undefined);
                  save.reset();
                }}
                options={projectIds.map((id) => ({ value: id, label: projects[id]?.displayName ?? id }))}
              />
            </Field>
          )}
          <div className="review-branches">
            <OptionPicker
              key={"source" + projectId}
              scope={scope}
              field="sourceBranch"
              value={source}
              local={local}
              disabled={busy}
              onChange={(next) => {
                pickSource(next);
                save.reset();
              }}
            />
            <ArrowRight aria-hidden />
            <OptionPicker
              key={"target" + projectId}
              scope={scope}
              field="targetBranch"
              value={{ name: target }}
              disabled={busy}
              onChange={(next) => {
                pickTarget(next.name);
                save.reset();
              }}
            />
          </div>
          <div className="review-comparison" aria-live="polite">
            {form.error ? (
              <p role="alert" className="flex items-center gap-2 text-destructive">
                <span className="min-w-0 flex-1">{formatHostedError(provider, form.error)}</span>
                <Button size="xs" variant="outline" disabled={form.isFetching} onClick={() => void form.refetch()}>{msg("Retry")}</Button>
              </p>
            ) : source.name && source.name === target ? (
              <p className="text-destructive">{msg("Choose two different branches")}</p>
            ) : !comparable ? (
              <p>{form.isPending ? msg("Loading…") : msg("Choose the source and target branches")}</p>
            ) : comparison.error ? (
              <p role="alert" className="flex items-center gap-2 text-destructive">
                <span className="min-w-0 flex-1">{formatHostedError(provider, comparison.error)}</span>
                <Button size="xs" variant="outline" disabled={comparison.isFetching} onClick={() => void comparison.refetch()}>{msg("Retry")}</Button>
              </p>
            ) : !diff ? (
              <p>{msg("Comparing branches…")}</p>
            ) : diff.existing ? (
              <p className="flex items-center gap-2">
                <span className="min-w-0 flex-1">{words.exists(mark + diff.existing.number)}</span>
                <Button size="xs" variant="outline" onClick={() => void browse(diff.existing!.url).catch(reportError)}>{msg("Open")}</Button>
              </p>
            ) : diff.total === 0 ? (
              <p>{msg("{{source}} has no new commits compared with {{target}}", { source: source.name, target })}</p>
            ) : (
              <>
                <p>
                  <b>{msg("{{count}} commits", { count: diff.total, defaultValue_one: "{{count}} commit" })}</b>
                  {" · "}
                  {msg("{{count}} files changed", { count: diff.limited ? diff.files + "+" : diff.files, defaultValue_one: "{{count}} file changed" })}
                  {checkout && <span> · {msg("Soviff pushes the branch first")}</span>}
                </p>
                <ul>
                  {diff.commits.slice(0, shownCommits).map((commit) => (
                    <li key={commit.sha}><GitCommitHorizontal /><span>{commit.message.split("\n")[0]}</span><code>{commit.sha.slice(0, 8)}</code></li>
                  ))}
                  {diff.total > shownCommits && <li>{msg("and {{count}} more", { count: diff.total - shownCommits })}</li>}
                </ul>
              </>
            )}
            {stale && <p role="alert" className="text-destructive">{msg("The local folder is now on another branch. Choose the source branch again.")}</p>}
          </div>
          <Field label={msg("Title")} required>
            <Input value={title} maxLength={draft && lab ? 248 : 255} disabled={busy} onChange={(event) => setTitle(event.target.value)} />
          </Field>
          <div className="grid min-w-0 gap-1.5">
            <div className="flex min-h-7 items-center gap-2">
              <FieldLabel className="flex-1">{msg("Description")}</FieldLabel>
              {templates.length > 0 && (
                <SelectField
                  size="xs"
                  aria-label={msg("Template")}
                  value={template?.file ?? ""}
                  disabled={busy}
                  onValueChange={(file) => {
                    setTemplate(file);
                    setBody(undefined);
                  }}
                  options={[{ value: "", label: msg("No template") }, ...templates.map((item) => ({ value: item.file, label: item.name }))]}
                />
              )}
              {checkout && (
                <Button size="xs" variant="ghost-muted" disabled={busy || blocked} onClick={() => generate.mutate()}>
                  {generate.isPending ? <LoaderCircle className="animate-spin" /> : <Sparkles />}
                  {msg("Generate with AI")}
                </Button>
              )}
            </div>
            <MarkdownEditor
              label={msg("Description")}
              placeholder={msg("Describe the changes…")}
              rows={7}
              value={body}
              disabled={busy}
              onChange={setBody}
              onSubmit={submit}
            />
          </div>
          {form.data?.triage && (
            <div className="grid gap-3 sm:grid-cols-2">
              <PeopleField key={"a" + projectId} label={msg("Assignees")} scope={scope} value={assignees} disabled={busy} onChange={setAssignees} />
              <PeopleField key={"r" + projectId} label={msg("Reviewers")} scope={scope} value={reviewers} disabled={busy} onChange={setReviewers} />
              <LabelsField key={"l" + projectId} scope={scope} value={labels} disabled={busy} onChange={setLabels} />
              <OptionPicker key={"m" + projectId} scope={scope} field="milestone" value={milestone} disabled={busy} onChange={setMilestone} />
            </div>
          )}
          <div role="group" aria-label={msg("Options")} className="grid gap-2">
            {option(msg("Mark as draft"), draft, setDraft)}
            {lab && option(msg("Squash commits when merging"), squashed, setSquash, squashOption === "always" || squashOption === "never")}
            {lab && option(msg("Delete source branch when merged"), removeSource ?? !!form.data?.removeSource, setRemoveSource)}
          </div>
        </DialogBody>
        {(save.error || generate.error) && (
          <p role="alert" className="text-destructive [overflow-wrap:anywhere]">{formatHostedError(provider, save.error ?? generate.error)}</p>
        )}
        <DialogFooter start={projectIds.length === 1 && <span className="truncate text-xs text-muted-foreground">{chosenProject?.displayName}</span>}>
          <Button variant="outline" disabled={busy} onClick={close}>{msg("Cancel")}</Button>
          <Button disabled={busy || blocked || !title.trim()} onClick={submit}>
            {save.isPending && <LoaderCircle className="animate-spin" />}
            {checkout ? words.pushAndCreate : words.createAction}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
