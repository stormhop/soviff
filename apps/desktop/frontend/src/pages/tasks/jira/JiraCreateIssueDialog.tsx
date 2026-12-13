import { useEffect, useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import Markdown from "react-markdown";
import { Loader2 } from "lucide-react";
import { toast } from "sonner";
import { Dialog, DialogContent, DialogTitle } from "../../../shared/ui/dialog";
import { Button } from "../../../shared/ui/button";
import { SelectField } from "../../../shared/ui/select";
import { msg } from "../../../shared/i18n/use-translate";
import { jiraApi } from "./api";
import { allowedValueOptions } from "./helpers";
import type { JiraCreateField, JiraProject } from "./types";

interface JiraCreateIssueDialogProps {
  open: boolean;
  projects: JiraProject[];
  defaultProjectKey?: string;
  onClose: () => void;
  onCreated: (key?: string) => void;
}

const STANDARD_FIELDS = new Set([
  "project",
  "issuetype",
  "summary",
  "description",
  "priority",
  "assignee",
  "labels",
  "reporter",
]);

function projectIdentity(project: JiraProject) {
  return JSON.stringify([project.siteId, project.id]);
}

export function JiraCreateIssueDialog({
  open,
  projects,
  defaultProjectKey,
  onClose,
  onCreated,
}: JiraCreateIssueDialogProps) {
  const defaultProject = useMemo(
    () =>
      projects.find((p) => p.key === defaultProjectKey) ??
      projects[0] ??
      null,
    [projects, defaultProjectKey],
  );

  const [projectId, setProjectId] = useState(defaultProject ? projectIdentity(defaultProject) : "");
  const [issueTypeId, setIssueTypeId] = useState("");
  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [previewDesc, setPreviewDesc] = useState(false);
  const [priorityId, setPriorityId] = useState("");
  const [assigneeAccountId, setAssigneeAccountId] = useState("");
  const [labelsInput, setLabelsInput] = useState("");
  const [customValues, setCustomValues] = useState<Record<string, string>>({});
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    if (open && defaultProject) {
      setProjectId(projectIdentity(defaultProject));
      setIssueTypeId("");
      setCustomValues({});
      setPriorityId("");
      setAssigneeAccountId("");
      setError("");
    }
  }, [open, defaultProject]);

  const selectedProject = useMemo(
    () => projects.find((p) => projectIdentity(p) === projectId) ?? defaultProject,
    [projects, projectId, defaultProject],
  );

  const issueTypesQuery = useQuery({
    queryKey: ["jira-issue-types", selectedProject?.siteId ?? "", selectedProject?.id ?? ""],
    enabled: open && Boolean(selectedProject?.id),
    staleTime: 60_000,
    queryFn: ({ signal }) =>
      jiraApi.listIssueTypes(selectedProject!.id, selectedProject?.siteId, signal),
  });

  const nonSubtaskTypes = useMemo(
    () => (issueTypesQuery.data ?? []).filter((t) => !t.subtask),
    [issueTypesQuery.data],
  );

  useEffect(() => {
    const types = nonSubtaskTypes.length > 0 ? nonSubtaskTypes : (issueTypesQuery.data ?? []);
    if (types.length > 0 && !types.some((t) => t.id === issueTypeId)) {
      const preferred = types.find((t) => /task|story|bug/i.test(t.name)) ?? types[0];
      setIssueTypeId(preferred.id);
    }
  }, [nonSubtaskTypes, issueTypesQuery.data, issueTypeId]);

  const createFieldsQuery = useQuery({
    queryKey: [
      "jira-create-fields",
      selectedProject?.siteId ?? "",
      selectedProject?.id ?? "",
      issueTypeId,
    ],
    enabled: open && Boolean(selectedProject?.id) && Boolean(issueTypeId),
    staleTime: 60_000,
    queryFn: ({ signal }) =>
      jiraApi.listCreateFields(selectedProject!.id, issueTypeId, selectedProject?.siteId, signal),
  });

  const prioritiesQuery = useQuery({
    queryKey: ["jira-priorities", selectedProject?.siteId ?? ""],
    enabled: open,
    staleTime: 300_000,
    queryFn: ({ signal }) => jiraApi.listPriorities(selectedProject?.siteId, signal),
  });

  const usersQuery = useQuery({
    queryKey: ["jira-users", selectedProject?.siteId ?? "", selectedProject?.key ?? "", ""],
    enabled: open && Boolean(selectedProject?.key),
    staleTime: 60_000,
    queryFn: ({ signal }) =>
      jiraApi.listAssignableUsers(selectedProject!.key, "", selectedProject?.siteId, signal),
  });

  const requiredCustomFields = useMemo(
    () =>
      (createFieldsQuery.data ?? []).filter(
        (f) => f.required && !STANDARD_FIELDS.has(f.key),
      ),
    [createFieldsQuery.data],
  );

  function buildCustomFieldsPayload(fields: JiraCreateField[]) {
    const customFields: Record<string, unknown> = {};
    const userFieldKeys: string[] = [];
    for (const f of fields) {
      const raw = (customValues[f.key] ?? "").trim();
      if (!raw) continue;
      if (f.schema?.type === "user") {
        userFieldKeys.push(f.key);
        customFields[f.key] = raw;
      } else if (f.allowedValues && f.allowedValues.length > 0) {
        const match = f.allowedValues.find(
          (av) => av.id === raw || av.value === raw || av.name === raw,
        );
        const obj = match?.id
          ? { id: match.id }
          : match?.value
            ? { value: match.value }
            : { name: raw };
        customFields[f.key] = f.schema?.type === "array" ? [obj] : obj;
      } else if (f.schema?.type === "number") {
        const num = Number(raw);
        if (Number.isFinite(num)) customFields[f.key] = num;
      } else if (f.schema?.type === "array") {
        customFields[f.key] = raw.split(",").map((s) => s.trim()).filter(Boolean);
      } else {
        customFields[f.key] = raw;
      }
    }
    return { customFields, userFieldKeys };
  }

  async function handleSubmit() {
    if (!selectedProject || !issueTypeId || !title.trim()) return;
    setSubmitting(true);
    setError("");
    try {
      const labels = labelsInput
        .split(",")
        .map((s) => s.trim().replace(/\s+/g, "-"))
        .filter(Boolean);
      const { customFields, userFieldKeys } = buildCustomFieldsPayload(requiredCustomFields);
      const res = await jiraApi.createIssue({
        siteId: selectedProject.siteId,
        projectId: selectedProject.id,
        issueTypeId,
        title: title.trim(),
        description: description.trim() || undefined,
        priorityId: priorityId || undefined,
        assigneeAccountId: assigneeAccountId || undefined,
        labels: labels.length > 0 ? labels : undefined,
        customFields: Object.keys(customFields).length > 0 ? customFields : undefined,
        userFieldKeys: userFieldKeys.length > 0 ? userFieldKeys : undefined,
      });
      if (!res.ok) {
        setError(res.error || msg("Failed to create issue"));
        return;
      }
      toast.success(res.key ? `${msg("Created")} ${res.key}` : msg("Issue created"));
      setTitle("");
      setDescription("");
      setLabelsInput("");
      setCustomValues({});
      onCreated(res.key);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setSubmitting(false);
    }
  }

  const issueTypes = nonSubtaskTypes.length > 0 ? nonSubtaskTypes : (issueTypesQuery.data ?? []);

  return (
    <Dialog
      open={open}
      onOpenChange={(v) => {
        if (!v && !submitting) onClose();
      }}
    >
      <DialogContent className="jira-form scrollbar-sleek max-h-[86vh] overflow-y-auto sm:max-w-xl">
        <DialogTitle>{msg("Create Jira issue")}</DialogTitle>

        <div className="flex flex-col gap-3.5 pt-1 text-xs">
          <div className="grid grid-cols-2 gap-3">
            <label className="flex flex-col gap-1">
              <span className="font-medium text-muted-foreground">{msg("Project")}</span>
              <SelectField
                size="sm"
                className="h-8 w-full text-xs"
                aria-label={msg("Project")}
                value={selectedProject ? projectIdentity(selectedProject) : ""}
                onValueChange={(value) => {
                  setProjectId(value);
                  setPriorityId("");
                  setAssigneeAccountId("");
                  setError("");
                  setIssueTypeId("");
                  setCustomValues({});
                }}
                options={projects.map((p) => ({ value: projectIdentity(p), label: [p.key + " — " + p.name, p.siteName].filter(Boolean).join(" · ") }))}
              />
            </label>

            <label className="flex flex-col gap-1">
              <span className="font-medium text-muted-foreground">{msg("Issue type")}</span>
              <SelectField
                size="sm"
                className="h-8 w-full text-xs"
                aria-label={msg("Issue type")}
                value={issueTypeId}
                onValueChange={(value) => {
                  setIssueTypeId(value);
                  setCustomValues({});
                }}
                disabled={issueTypesQuery.isLoading || issueTypes.length === 0}
                options={issueTypes.map((t) => ({ value: t.id, label: t.name }))}
              />
            </label>
          </div>

          <label className="flex flex-col gap-1">
            <span className="font-medium text-muted-foreground">
              {msg("Title")} <span className="text-destructive">*</span>
            </span>
            <input
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder={msg("Short summary of the issue")}
              className="h-8 rounded-md border border-input bg-background px-2.5 text-xs outline-none focus:ring-2 focus:ring-ring"
              autoFocus
            />
          </label>

          <div className="flex flex-col gap-1">
            <div className="flex items-center justify-between">
              <span className="font-medium text-muted-foreground">{msg("Description")}</span>
              <button
                type="button"
                onClick={() => setPreviewDesc((v) => !v)}
                className="text-2xs text-muted-foreground hover:text-foreground"
              >
                {previewDesc ? msg("Write") : msg("Preview")}
              </button>
            </div>
            {previewDesc ? (
              <div className="prose prose-sm dark:prose-invert min-h-[104px] max-w-none rounded-md border border-input bg-muted/20 p-2.5 text-xs">
                {description.trim() ? (
                  <Markdown>{description}</Markdown>
                ) : (
                  <span className="text-muted-foreground">{msg("Nothing to preview")}</span>
                )}
              </div>
            ) : (
              <textarea
                rows={5}
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                placeholder={msg("Describe the task, acceptance criteria, or context…")}
                className="rounded-md border border-input bg-background p-2.5 text-xs outline-none focus:ring-2 focus:ring-ring"
              />
            )}
          </div>

          <div className="grid grid-cols-2 gap-3">
            <label className="flex flex-col gap-1">
              <span className="font-medium text-muted-foreground">{msg("Priority")}</span>
              <SelectField
                size="sm"
                className="h-8 w-full text-xs"
                aria-label={msg("Priority")}
                value={priorityId}
                onValueChange={setPriorityId}
                options={[
                  { value: "", label: msg("Default") },
                  ...(prioritiesQuery.data ?? []).map((p) => ({ value: p.id, label: p.name })),
                ]}
              />
            </label>

            <label className="flex flex-col gap-1">
              <span className="font-medium text-muted-foreground">{msg("Assignee")}</span>
              <SelectField
                size="sm"
                className="h-8 w-full text-xs"
                aria-label={msg("Assignee")}
                value={assigneeAccountId}
                onValueChange={setAssigneeAccountId}
                options={[
                  { value: "", label: msg("Unassigned") },
                  ...(usersQuery.data ?? []).map((u) => ({ value: u.accountId, label: u.displayName })),
                ]}
              />
            </label>
          </div>

          <label className="flex flex-col gap-1">
            <span className="font-medium text-muted-foreground">{msg("Labels")}</span>
            <input
              value={labelsInput}
              onChange={(e) => setLabelsInput(e.target.value)}
              placeholder={msg("Comma-separated labels (e.g. frontend, bug)")}
              className="h-8 rounded-md border border-input bg-background px-2.5 text-xs outline-none focus:ring-2 focus:ring-ring"
            />
          </label>

          {requiredCustomFields.length > 0 && (
            <div className="flex flex-col gap-2.5 border-t border-border/60 pt-3">
              <span className="text-2xs font-semibold uppercase tracking-wide text-muted-foreground">
                {msg("Required fields")}
              </span>
              {requiredCustomFields.map((field) => (
                <label key={field.key} className="flex flex-col gap-1">
                  <span className="font-medium text-foreground">
                    {field.name} <span className="text-destructive">*</span>
                  </span>
                  {field.allowedValues && field.allowedValues.length > 0 ? (
                    <SelectField
                      size="sm"
                      className="h-8 w-full text-xs"
                      aria-label={field.name}
                      value={customValues[field.key] ?? ""}
                      onValueChange={(value) =>
                        setCustomValues((prev) => ({ ...prev, [field.key]: value }))
                      }
                      options={[
                        { value: "", label: msg("Select…") },
                        ...allowedValueOptions(field.allowedValues),
                      ]}
                    />
                  ) : (
                    <input
                      value={customValues[field.key] ?? ""}
                      onChange={(e) =>
                        setCustomValues((prev) => ({ ...prev, [field.key]: e.target.value }))
                      }
                      className="h-8 rounded-md border border-input bg-background px-2.5 text-xs outline-none focus:ring-2 focus:ring-ring"
                    />
                  )}
                </label>
              ))}
            </div>
          )}

          {(issueTypesQuery.error || createFieldsQuery.error) && <p role="alert" className="text-destructive">{String(issueTypesQuery.error || createFieldsQuery.error)}</p>}
          {error && (
            <p role="alert" className="rounded-md bg-destructive/10 px-2.5 py-2 text-xs text-destructive">
              {error}
            </p>
          )}

          <div className="flex justify-end gap-2 border-t border-border/60 pt-3">
            <Button variant="ghost" size="sm" disabled={submitting} onClick={onClose}>
              {msg("Cancel")}
            </Button>
            <Button
              size="sm"
              disabled={!selectedProject || !issueTypeId || !title.trim() || submitting || createFieldsQuery.isPending || requiredCustomFields.some((f) => !customValues[f.key]?.trim())}
              onClick={() => void handleSubmit()}
            >
              {submitting && <Loader2 className="mr-1.5 size-3.5 animate-spin" />}
              {msg("Create issue")}
            </Button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}
