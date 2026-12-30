import { useEffect, useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Loader2 } from "lucide-react";
import { toast } from "sonner";
import { Dialog, DialogContent, DialogFooter, DialogTitle } from "../../../shared/ui/dialog";
import { Button } from "../../../shared/ui/button";
import { Field } from "../../../shared/ui/field";
import { Input } from "../../../shared/ui/input";
import { RefreshButton } from "../../../shared/ui/refresh-icon";
import { SelectField } from "../../../shared/ui/select";
import { msg } from "../../../shared/i18n/use-translate";
import { TaskDescription } from "../TaskDescription";
import { jiraApi } from "./api";
import { allowedValueOptions, loadJiraState, saveJiraState } from "./helpers";
import { startingProject } from "./jira-scope";
import { JiraProjectField } from "./JiraProjectField";
import { errorText } from "./issue-data";
import type { JiraCreateField, JiraProject } from "./types";

interface JiraCreateIssueDialogProps {
  open: boolean;
  siteId: string;
  projects: JiraProject[];
  wanted: string[];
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

export function JiraCreateIssueDialog({
  open,
  siteId,
  projects,
  wanted,
  onClose,
  onCreated,
}: JiraCreateIssueDialogProps) {
  const creatable = useQuery({
    queryKey: ["jira-create-projects", siteId],
    enabled: open && !!siteId,
    staleTime: 10 * 60_000,
    gcTime: Infinity,
    retry: false,
    initialData: () => loadJiraState<string[] | undefined>("creatable", siteId, undefined),
    initialDataUpdatedAt: 0,
    queryFn: async ({ signal }) => {
      const keys = await jiraApi.creatableProjects(siteId, signal);
      saveJiraState("creatable", siteId, keys);
      return keys;
    },
  });
  const allowed = creatable.data;
  const checking = creatable.isFetching && !allowed;
  const wantedKeys = wanted.join();
  const defaultProject = useMemo(
    () => (checking ? null : startingProject(projects, allowed, wantedKeys.split(","))),
    [projects, allowed, checking, wantedKeys],
  );

  const [picked, setPicked] = useState<JiraProject | null>(null);
  const [issueTypeId, setIssueTypeId] = useState("");
  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [priorityId, setPriorityId] = useState("");
  const [assigneeAccountId, setAssigneeAccountId] = useState("");
  const [labelsInput, setLabelsInput] = useState("");
  const [customValues, setCustomValues] = useState<Record<string, string>>({});
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    if (open) {
      setPicked(null);
      setIssueTypeId("");
      setCustomValues({});
      setPriorityId("");
      setAssigneeAccountId("");
      setError("");
    }
  }, [open]);

  const selectedProject = picked ?? defaultProject;

  const issueTypesQuery = useQuery({
    queryKey: ["jira-issue-types", selectedProject?.siteId ?? "", selectedProject?.id ?? ""],
    enabled: open && Boolean(selectedProject?.id),
    staleTime: 60_000,
    retry: false,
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
    retry: false,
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
        setError(res.error ? msg(res.error) : msg("Failed to create issue"));
        return;
      }
      toast.success(res.key ? msg("Issue {{key}} created", { key: res.key }) : msg("Issue created"));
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

  const meta = issueTypesQuery.error ? issueTypesQuery : createFieldsQuery;
  const metaError = meta.error;
  const issueTypes = nonSubtaskTypes.length > 0 ? nonSubtaskTypes : (issueTypesQuery.data ?? []);

  return (
    <Dialog
      open={open}
      onOpenChange={(v) => {
        if (!v && !submitting) onClose();
      }}
    >
      <DialogContent scrollable className="max-w-xl" aria-describedby={undefined}>
        <DialogTitle>{msg("Create Jira issue")}</DialogTitle>

        <div className="grid grid-cols-1 gap-3">
          <div className="grid grid-cols-2 gap-3">
            <JiraProjectField
              projects={projects}
              allowed={allowed}
              checking={creatable.isFetching && !allowed}
              value={selectedProject}
              disabled={submitting}
              onChange={(project) => {
                setPicked(project);
                setPriorityId("");
                setAssigneeAccountId("");
                setError("");
                setIssueTypeId("");
                setCustomValues({});
              }}
            />

            <Field label={msg("Issue type")}>
              <SelectField
                className="w-full min-w-0"
                aria-label={msg("Issue type")}
                value={issueTypeId}
                onValueChange={(value) => {
                  setIssueTypeId(value);
                  setCustomValues({});
                }}
                disabled={issueTypesQuery.isLoading || issueTypes.length === 0}
                placeholder={checking || issueTypesQuery.isLoading ? msg("Loading…") : msg("Unavailable")}
                options={issueTypes.map((t) => ({ value: t.id, label: t.name }))}
              />
            </Field>
            {metaError ? (
              <div role="alert" className="col-span-2 flex items-start gap-2 text-xs text-destructive">
                <span className="min-w-0 flex-1 [overflow-wrap:anywhere]">{errorText(metaError)}</span>
                <RefreshButton
                  size="xs"
                  variant="outline"
                  pending={meta.isFetching}
                  onRefresh={() => meta.refetch()}
                >
                  {msg("Retry")}
                </RefreshButton>
              </div>
            ) : issueTypesQuery.isSuccess && issueTypes.length === 0 && (
              <p role="status" className="col-span-2 text-xs text-muted-foreground">{msg("Jira returned no issue types for this project.")}</p>
            )}
          </div>

          <Field label={msg("Title")} required>
            <Input
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder={msg("Short summary of the issue")}
              autoFocus
            />
          </Field>

          <TaskDescription
            value={description}
            change={setDescription}
            placeholder={msg("Describe the task, acceptance criteria, or context…")}
          />

          <div className="grid grid-cols-2 gap-3">
            <Field label={msg("Priority")}>
              <SelectField
                className="w-full min-w-0"
                aria-label={msg("Priority")}
                value={priorityId}
                onValueChange={setPriorityId}
                options={[
                  { value: "", label: msg("Default") },
                  ...(prioritiesQuery.data ?? []).map((p) => ({ value: p.id, label: p.name })),
                ]}
              />
            </Field>

            <Field label={msg("Assignee")}>
              <SelectField
                className="w-full min-w-0"
                aria-label={msg("Assignee")}
                value={assigneeAccountId}
                onValueChange={setAssigneeAccountId}
                options={[
                  { value: "", label: msg("Unassigned") },
                  ...(usersQuery.data ?? []).map((u) => ({ value: u.accountId, label: u.displayName })),
                ]}
              />
            </Field>
          </div>

          <Field label={msg("Labels")}>
            <Input
              value={labelsInput}
              onChange={(e) => setLabelsInput(e.target.value)}
              placeholder={msg("Comma-separated labels (e.g. frontend, bug)")}
            />
          </Field>

          {requiredCustomFields.length > 0 && (
            <div className="flex flex-col gap-2.5 border-t border-border/60 pt-3">
              <span className="text-2xs font-semibold uppercase tracking-[0.05em] text-muted-foreground">
                {msg("Required fields")}
              </span>
              {requiredCustomFields.map((field) => (
                <Field key={field.key} label={field.name} required>
                  {field.allowedValues && field.allowedValues.length > 0 ? (
                    <SelectField
                      className="w-full min-w-0"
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
                    <Input
                      value={customValues[field.key] ?? ""}
                      onChange={(e) =>
                        setCustomValues((prev) => ({ ...prev, [field.key]: e.target.value }))
                      }
                    />
                  )}
                </Field>
              ))}
            </div>
          )}

          {error && (
            <p role="alert" className="text-xs text-destructive [overflow-wrap:anywhere]">
              {error}
            </p>
          )}

          <DialogFooter>
            <Button type="button" variant="outline" disabled={submitting} onClick={onClose}>
              {msg("Cancel")}
            </Button>
            <Button
              disabled={!selectedProject || !issueTypeId || !title.trim() || submitting || createFieldsQuery.isPending || requiredCustomFields.some((f) => !customValues[f.key]?.trim())}
              onClick={() => void handleSubmit()}
            >
              {(submitting || (createFieldsQuery.isLoading && !!title.trim())) && <Loader2 className="animate-spin" />}
              {msg("Create issue")}
            </Button>
          </DialogFooter>
        </div>
      </DialogContent>
    </Dialog>
  );
}
