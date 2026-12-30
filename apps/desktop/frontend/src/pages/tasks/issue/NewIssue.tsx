import { useState, type ReactNode } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { ArrowLeft, ArrowRight, ExternalLink, LoaderCircle, ShieldAlert } from "lucide-react";
import { toast } from "sonner";
import { create } from "zustand";
import { api } from "../../../shared/api/client";
import { msg, t } from "../../../shared/i18n/english";
import { cn } from "../../../shared/lib/utils";
import { Badge } from "../../../shared/ui/badge";
import { Button } from "../../../shared/ui/button";
import { Checkbox } from "../../../shared/ui/checkbox";
import { Dialog, DialogBody, DialogContent, DialogFooter, DialogTitle } from "../../../shared/ui/dialog";
import { Field, FieldLabel } from "../../../shared/ui/field";
import { Input } from "../../../shared/ui/input";
import { SelectField } from "../../../shared/ui/select";
import { SkeletonRows } from "../../../shared/ui/skeleton";
import { browse } from "../data";
import type { LabelScope } from "../gitlab/MergeLabels";
import { OptionPicker } from "../gitlab/OptionPicker";
import { LabelsField, PeopleField } from "../gitlab/ReviewFields";
import { formatHostedError } from "../hosted-error";
import { MarkdownEditor } from "../MarkdownEditor";
import { TaskMarkdown } from "../TaskMarkdown";
import {
  draftChanged,
  draftFrom,
  issueBody,
  missingField,
  type FieldValue,
  type IssueDraft,
  type IssueField,
  type IssueForm,
  type IssueTemplate,
} from "./issue-form";
import "./new-issue.css";

type Drafts = { file?: string; byFile: Record<string, IssueDraft> };

const useDrafts = create<Record<string, Drafts>>(() => ({}));

type Created = { url: string; number: number };

export function NewIssue({
  provider,
  accountId,
  spaceId,
  projects,
  close,
  created,
}: {
  provider: "GitHub" | "GitLab";
  accountId: string;
  spaceId: string;
  projects: { id: string; name: string }[];
  close: () => void;
  created: () => void;
}) {
  const drafts = useDrafts();
  const key = (projectId: string) => [spaceId, provider, accountId, projectId].join("\n");
  const [projectId, choose] = useState(() => projects.find(({ id }) => drafts[key(id)]?.file !== undefined)?.id ?? projects[0].id);
  const [checked, check] = useState(false);
  const scope: LabelScope = { provider, account: { siteId: accountId }, spaceId, projectId };
  const form = useQuery({
    queryKey: ["issue-form", scope],
    queryFn: ({ signal }) => api<IssueForm>("hosted/inbox/issue/form", scope, signal),
    staleTime: 60_000,
    retry: false,
  });
  const data = form.data;
  const chooser = !!data && (data.templates.length > 0 || data.links.length > 0 || !!data.securityUrl || !data.blank);
  const stored = drafts[key(projectId)];
  const saved = stored?.file === undefined ? undefined : stored.byFile[stored.file];
  const draft = saved ?? (data && !chooser ? draftFrom(undefined, data.body) : undefined);
  const template = data?.templates.find((item) => item.file === draft?.file);
  const store = (next: IssueDraft) =>
    useDrafts.setState((all) => ({
      [key(projectId)]: { file: next.file, byFile: { ...all[key(projectId)]?.byFile, [next.file]: next } },
    }));
  const drop = (file: string) =>
    useDrafts.setState((all) => {
      const { [file]: _, ...byFile } = all[key(projectId)]?.byFile ?? {};
      return { [key(projectId)]: { byFile } };
    });
  const patch = (change: Partial<IssueDraft>) => draft && store({ ...draft, ...change });
  const save = useMutation({
    networkMode: "always",
    retry: false,
    mutationFn: (value: IssueDraft) =>
      api<Created>("hosted/inbox/issue/create", {
        ...scope,
        newIssue: {
          title: value.title.trim(),
          body: issueBody(template, value),
          labels: value.labels.map((label) => label.name),
          assignees: value.assignees,
          milestone: (provider === "GitHub" ? value.milestone.number : value.milestone.id) ?? 0,
        },
      }),
    onSuccess: ({ url, number }) => {
      if (draft) drop(draft.file);
      created();
      close();
      toast.success(number ? msg("Issue #{{number}} created", { number }) : msg("Issue created"), {
        action: { label: msg("Open"), onClick: () => void browse(url) },
      });
    },
  });
  const busy = save.isPending;
  const incomplete = !!draft && (!draft.title.trim() || !!template?.fields?.some((field) => missingField(field, draft.values[field.id])));
  const leave = () => {
    if (saved && data && !draftChanged(saved, draftFrom(template, data.body))) drop(saved.file);
    close();
  };
  const pick = (next?: IssueTemplate) => {
    save.reset();
    check(false);
    store(stored?.byFile[next?.file ?? ""] ?? draftFrom(next, data?.body));
  };
  const showTemplates = () => {
    save.reset();
    check(false);
    useDrafts.setState((all) => ({ [key(projectId)]: { byFile: all[key(projectId)]?.byFile ?? {} } }));
  };
  const submit = () => {
    check(true);
    if (draft && !incomplete && !busy) save.mutate(draft);
  };
  return (
    <Dialog open onOpenChange={(open) => !open && !busy && leave()}>
      <DialogContent scrollable="body" busy={busy} className="max-w-[680px]" aria-describedby={undefined}>
        <DialogTitle className="pr-8">
          {t("tasks.hosted.new", "New issue")}
          {template && <span className="font-normal text-muted-foreground"> · {template.name}</span>}
        </DialogTitle>
        <DialogBody className="grid gap-4 py-0.5">
          {projects.length > 1 && (
            <Field label={msg("Repository")}>
              <SelectField
                value={projectId}
                className="w-full min-w-0"
                disabled={busy}
                aria-label={msg("Repository")}
                onValueChange={(next) => {
                  save.reset();
                  check(false);
                  choose(next);
                }}
                options={projects.map((project) => ({ value: project.id, label: project.name }))}
              />
            </Field>
          )}
          {form.isPending ? (
            <SkeletonRows rows={4} detail />
          ) : form.error && !draft ? (
            <div role="alert" className="grid justify-items-start gap-2 text-destructive">
              {formatHostedError(provider, form.error)}
              <span className="flex gap-2">
                <Button variant="outline" disabled={form.isFetching} onClick={() => void form.refetch()}>{msg("Retry")}</Button>
                <Button variant="ghost-muted" onClick={() => pick()}>{msg("Write without a template")}</Button>
              </span>
            </div>
          ) : draft ? (
            <IssueEditor
              draft={draft}
              template={template}
              scope={scope}
              triage={data?.triage !== false}
              checked={checked}
              busy={busy}
              patch={patch}
              submit={submit}
            />
          ) : (
            data && <TemplateList form={data} pick={pick} />
          )}
        </DialogBody>
        {save.error && <p role="alert" className="text-destructive [overflow-wrap:anywhere]">{formatHostedError(provider, save.error)}</p>}
        {draft && (
          <DialogFooter
            start={chooser && (
              <Button variant="ghost-muted" disabled={busy} onClick={showTemplates}>
                <ArrowLeft />
                {msg("Templates")}
              </Button>
            )}
          >
            {checked && incomplete && <span role="status" className="mr-1 text-xs text-destructive">{msg("Fill in the required fields")}</span>}
            <Button variant="outline" disabled={busy} onClick={leave}>{msg("Cancel")}</Button>
            <Button disabled={busy || !draft.title.trim()} onClick={submit}>
              {busy && <LoaderCircle className="animate-spin" />}
              {msg("Create issue")}
            </Button>
          </DialogFooter>
        )}
      </DialogContent>
    </Dialog>
  );
}

function TemplateRow({ name, about, badge, icon, onClick }: { name: string; about?: string; badge?: string; icon: ReactNode; onClick: () => void }) {
  return (
    <li>
      <button type="button" className="issue-template" onClick={onClick}>
        <span className="min-w-0 flex-1">
          <span className="flex items-center gap-2 font-medium">
            {name}
            {badge && <Badge>{badge}</Badge>}
          </span>
          {about && <span className="block text-xs text-muted-foreground">{about}</span>}
        </span>
        {icon}
      </button>
    </li>
  );
}

function TemplateList({ form, pick }: { form: IssueForm; pick: (template?: IssueTemplate) => void }) {
  return (
    <div className="grid gap-2">
      <ul className="issue-templates" aria-label={msg("Issue templates")}>
        {form.templates.map((template) => (
          <TemplateRow key={template.file} name={template.name} about={template.description} icon={<ArrowRight />} onClick={() => pick(template)} />
        ))}
        {(form.blank || form.maintainer) && (
          <TemplateRow
            name={msg("Blank issue")}
            about={msg("Create an issue from scratch")}
            badge={form.blank ? undefined : msg("Maintainers only")}
            icon={<ArrowRight />}
            onClick={() => pick()}
          />
        )}
        {form.securityUrl && (
          <TemplateRow
            name={msg("Report a security vulnerability")}
            about={msg("Report it privately to the maintainers")}
            icon={<ShieldAlert />}
            onClick={() => void browse(form.securityUrl!)}
          />
        )}
        {form.links.map((link) => (
          <TemplateRow key={link.url + link.name} name={link.name} about={link.about} icon={<ExternalLink />} onClick={() => void browse(link.url)} />
        ))}
      </ul>
      {!!form.invalid?.length && (
        <p className="text-xs text-muted-foreground">{msg("Could not read: {{files}}", { files: form.invalid.join(", ") })}</p>
      )}
    </div>
  );
}

function IssueEditor({ draft, template, scope, triage, checked, busy, patch, submit }: {
  draft: IssueDraft;
  template?: IssueTemplate;
  scope: LabelScope;
  triage: boolean;
  checked: boolean;
  busy: boolean;
  patch: (change: Partial<IssueDraft>) => void;
  submit: () => void;
}) {
  return (
    <>
      <Field label={msg("Title")} required>
        <Input
          autoFocus
          maxLength={255}
          value={draft.title}
          disabled={busy}
          aria-invalid={checked && !draft.title.trim()}
          onChange={(event) => patch({ title: event.target.value })}
        />
      </Field>
      {template?.fields ? (
        template.fields.map((field) => (
          <TemplateField
            key={field.id}
            field={field}
            value={draft.values[field.id]}
            invalid={checked && missingField(field, draft.values[field.id])}
            busy={busy}
            change={(value) => patch({ values: { ...draft.values, [field.id]: value } })}
            submit={submit}
          />
        ))
      ) : (
        <div className="grid min-w-0 gap-1.5">
          <FieldLabel>{msg("Description")}</FieldLabel>
          <MarkdownEditor
            label={msg("Description")}
            placeholder={msg("Describe the issue…")}
            rows={9}
            value={draft.body}
            disabled={busy}
            onChange={(body) => patch({ body })}
            onSubmit={submit}
          />
        </div>
      )}
      {triage && (
        <div className="grid gap-3 sm:grid-cols-3">
          <PeopleField label={msg("Assignees")} scope={scope} value={draft.assignees} disabled={busy} onChange={(assignees) => patch({ assignees })} />
          <LabelsField scope={scope} value={draft.labels} disabled={busy} onChange={(labels) => patch({ labels })} />
          <OptionPicker scope={scope} field="milestone" value={draft.milestone} onChange={(milestone) => patch({ milestone })} />
        </div>
      )}
    </>
  );
}

function TemplateField({ field, value, invalid, busy, change, submit }: {
  field: IssueField;
  value: FieldValue | undefined;
  invalid: boolean;
  busy: boolean;
  change: (value: FieldValue) => void;
  submit: () => void;
}) {
  if (field.type === "markdown")
    return <div className="issue-note"><TaskMarkdown content={field.value ?? ""} compactLinks /></div>;
  const label = field.label ?? "";
  const chosen = Array.isArray(value) ? value : [];
  const text = typeof value === "string" ? value : "";
  const options = field.options ?? [];
  const boxes = field.type === "checkboxes" || (field.type === "dropdown" && field.multiple);
  return (
    <div role={boxes ? "group" : undefined} aria-label={boxes ? label : undefined} className="grid min-w-0 gap-1.5">
      <FieldLabel required={field.required}>{label}</FieldLabel>
      {field.description && <div className="issue-hint"><TaskMarkdown content={field.description} compactLinks /></div>}
      {boxes ? (
        options.map((option, index) => (
          <label key={index} className="flex w-fit items-start gap-2 text-ui">
            <Checkbox
              className="mt-0.5"
              checked={chosen.includes(index)}
              disabled={busy}
              aria-label={option.label}
              aria-invalid={invalid && (option.required || field.type === "dropdown") && !chosen.includes(index)}
              onCheckedChange={() => change(chosen.includes(index) ? chosen.filter((item) => item !== index) : [...chosen, index])}
            />
            <span className="issue-option">
              <TaskMarkdown content={option.label} compactLinks />
              {option.required && <span className="text-destructive"> *</span>}
            </span>
          </label>
        ))
      ) : field.type === "dropdown" ? (
        <SelectField
          className={cn("w-full min-w-0", invalid && "border-destructive")}
          aria-label={label}
          disabled={busy}
          value={chosen[0] === undefined ? "" : String(chosen[0])}
          placeholder={msg("Choose an option")}
          onValueChange={(next) => change(next === "" ? [] : [Number(next)])}
          options={[
            ...(field.required ? [] : [{ value: "", label: msg("None") }]),
            ...options.map((option, index) => ({ value: String(index), label: option.label })),
          ]}
        />
      ) : field.type === "input" ? (
        <Input
          aria-label={label}
          aria-invalid={invalid}
          disabled={busy}
          placeholder={field.placeholder}
          value={text}
          onChange={(event) => change(event.target.value)}
        />
      ) : (
        <MarkdownEditor
          label={label}
          invalid={invalid}
          disabled={busy}
          placeholder={field.placeholder}
          rows={4}
          value={text}
          onChange={change}
          onSubmit={submit}
        />
      )}
      {invalid && <span role="alert" className="text-xs text-destructive">{msg("This field is required")}</span>}
    </div>
  );
}
