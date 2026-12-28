import { useLayoutEffect, useRef, useState, type KeyboardEvent } from "react";
import { useQuery } from "@tanstack/react-query";
import {
  Bold,
  Code,
  Heading,
  Italic,
  Link2,
  List,
  ListOrdered,
  Pencil,
  Quote,
  Strikethrough,
} from "lucide-react";
import { msg } from "../../../shared/i18n/use-translate";
import { Button } from "../../../shared/ui/button";
import { Hint } from "../../../shared/ui/Hint";
import { Textarea } from "../../../shared/ui/input";
import { SkeletonText } from "../../../shared/ui/skeleton";
import { jiraApi } from "./api";
import { errorText, type JiraMutate } from "./issue-data";
import { BusyIcon } from "./JiraLoading";
import { JiraIssueMarkdown } from "./JiraIssueMarkdown";
import type { JiraIssue } from "./types";
import "./jira-description.css";

function DescriptionPreview({ issue, value, height }: { issue: JiraIssue; value: string; height: number }) {
  const preview = useQuery({
    queryKey: ["jira-description-preview", issue.siteId, issue.key, value],
    queryFn: ({ signal }) => jiraApi.preview(issue.siteId, value, signal),
    retry: false,
    gcTime: 0,
    refetchOnWindowFocus: false,
    enabled: !!value.trim(),
  });
  return (
    <div className="jira-description-preview field-scroll scrollbar-sleek" style={{ height }}>
      {!value.trim() ? (
        msg("Nothing to preview")
      ) : preview.isPending ? (
        <SkeletonText lines={3} />
      ) : preview.error ? (
        <p role="alert" className="text-destructive">
          {errorText(preview.error)}
        </p>
      ) : (
        <JiraIssueMarkdown
          content={preview.data}
          issueKey={issue.key}
          siteId={issue.siteId}
          attachments={issue.attachments}
        />
      )}
    </div>
  );
}

export function JiraDescriptionEditor({
  value,
  onChange,
  issue,
  label,
  wiki,
  autoFocus,
  disabled,
}: {
  value: string;
  onChange: (value: string) => void;
  issue: JiraIssue;
  label: string;
  wiki?: boolean;
  autoFocus?: boolean;
  disabled?: boolean;
}) {
  const input = useRef<HTMLTextAreaElement>(null);
  const [previewHeight, setPreviewHeight] = useState(0);
  const preview = previewHeight > 0;
  const position = useRef<{ top: number; start: number; end: number } | null>(null);
  function togglePreview() {
    const field = input.current;
    if (!field) return;
    if (!preview) {
      position.current = { top: field.scrollTop, start: field.selectionStart, end: field.selectionEnd };
    }
    setPreviewHeight(preview ? 0 : field.offsetHeight);
  }
  useLayoutEffect(() => {
    const field = input.current;
    const saved = position.current;
    if (preview || !field || !saved) return;
    field.focus({ preventScroll: true });
    field.setSelectionRange(saved.start, saved.end);
    field.scrollTop = saved.top;
    position.current = null;
  }, [preview]);
  function insert(before: string, after = "", block = false) {
    const field = input.current;
    if (!field || disabled) return;
    const { selectionStart: start, selectionEnd: end } = field;
    const top = field.scrollTop;
    const selected = value.slice(start, end);
    const prefix = (block && start > 0 && value[start - 1] !== "\n" ? "\n" : "") + before;
    const body = block ? selected.replaceAll("\n", "\n" + before) : selected;
    onChange(value.slice(0, start) + prefix + body + after + value.slice(end));
    requestAnimationFrame(() => {
      if (!field.isConnected || field.hidden) return;
      field.focus({ preventScroll: true });
      const at = start + prefix.length;
      field.setSelectionRange(at, at + body.length);
      field.scrollTop = top;
    });
  }
  const bold = wiki ? "*" : "**";
  const actions = [
    { icon: Heading, label: msg("Heading"), run: () => insert(wiki ? "h3. " : "### ", "", true) },
    { icon: Bold, label: msg("Bold"), key: "b", run: () => insert(bold, bold) },
    { icon: Italic, label: msg("Italic"), key: "i", run: () => insert("_", "_") },
    {
      icon: Strikethrough,
      label: msg("Strikethrough"),
      run: () => insert(wiki ? "-" : "~~", wiki ? "-" : "~~"),
    },
    { icon: Code, label: msg("Inline code"), run: () => insert(wiki ? "{{" : "`", wiki ? "}}" : "`") },
    { icon: List, label: msg("Bullet list"), run: () => insert(wiki ? "* " : "- ", "", true) },
    { icon: ListOrdered, label: msg("Numbered list"), run: () => insert(wiki ? "# " : "1. ", "", true) },
    { icon: Quote, label: msg("Quote"), run: () => insert(wiki ? "bq. " : "> ", "", true) },
    {
      icon: Link2,
      label: msg("Insert link"),
      key: "k",
      run: () => insert("[", wiki ? "|https://]" : "](https://)"),
    },
  ];
  return (
    <div className="jira-description-editor">
      <div className="jira-format-bar" role="toolbar" aria-label={msg("Description formatting")}>
        <div className="flex flex-wrap gap-0.5">
          {actions.map(({ label: name, icon: Icon, run }) => (
            <Hint key={name} label={name}>
              <Button
                size="icon-xs"
                type="button"
                variant="ghost-muted"
                disabled={disabled || preview}
                aria-label={name}
                onMouseDown={(event) => event.preventDefault()}
                onClick={run}
              >
                <Icon />
              </Button>
            </Hint>
          ))}
        </div>
        <Button
          type="button"
          size="xs"
          variant="ghost"
          aria-pressed={preview}
          disabled={disabled}
          onClick={togglePreview}
        >
          {preview ? msg("Write") : msg("Preview")}
        </Button>
      </div>
      {preview && <DescriptionPreview issue={issue} value={value} height={previewHeight} />}
      <Textarea
        ref={input}
        hidden={preview}
        value={value}
        autoFocus={autoFocus}
        disabled={disabled}
        aria-label={label}
        placeholder={msg("Add a description…")}
        rows={7}
        onChange={(e) => onChange(e.target.value)}
        onKeyDown={(e) => {
          if (!(e.metaKey || e.ctrlKey)) return;
          const action = actions.find((item) => item.key === e.key.toLowerCase());
          if (!action) return;
          e.preventDefault();
          action.run();
        }}
      />
    </div>
  );
}

function InlineDescription({
  issue,
  mutate,
  busy,
  cancel,
}: {
  issue: JiraIssue;
  mutate: JiraMutate;
  busy: boolean;
  cancel: () => void;
}) {
  const [draft, setDraft] = useState<string>();
  const [error, fail] = useState("");
  const fields = useQuery({
    queryKey: ["jira-edit-inline", issue.siteId, issue.key],
    queryFn: ({ signal }) => jiraApi.editFields(issue, signal),
    gcTime: 0,
    retry: false,
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
  });
  const field = fields.data?.description;
  const original = String(field?.current ?? "");
  const value = draft ?? original;
  const changed = value !== original;
  const invalid = !!field?.required && !value.trim();
  const allowed =
    field && field.editable !== false && (!field.operations || field.operations.includes("set"));
  async function save() {
    if (!allowed || busy || invalid || !changed) return;
    const result = await mutate("description", {
      fields: { description: value.trim() ? value : null },
      expectedDescription: original,
    });
    if (result.ok) cancel();
    else fail(result.error || msg("Failed to update Jira issue."));
  }
  function keys(event: KeyboardEvent) {
    if (event.nativeEvent.isComposing) return;
    if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      cancel();
    } else if (event.key === "Enter" && (event.ctrlKey || event.metaKey)) {
      event.preventDefault();
      event.stopPropagation();
      void save();
    }
  }
  return (
    <div className="jira-inline-description" onKeyDown={keys}>
      {fields.isPending ? (
        <SkeletonText lines={3} />
      ) : fields.error ? (
        <p role="alert" className="text-destructive">
          {errorText(fields.error)}
        </p>
      ) : !allowed ? (
        <p role="status">{msg("This field is unavailable for editing in this issue.")}</p>
      ) : (
        <JiraDescriptionEditor
          autoFocus
          label={msg("Description")}
          issue={issue}
          wiki={field.wiki}
          value={value}
          onChange={setDraft}
          disabled={busy}
        />
      )}
      {changed && field?.wiki === false && original && (
        <p className="text-xs text-muted-foreground">{msg("Changes may replace rich formatting.")}</p>
      )}
      {invalid && (
        <p role="alert" className="text-destructive">
          {msg("Description is required")}
        </p>
      )}
      {error && (
        <p role="alert" className="text-destructive">
          {error}
        </p>
      )}
      <div className="flex flex-wrap items-center gap-2">
        {allowed && (
          <Button size="sm" disabled={busy || invalid || !changed} onClick={save}>
            {busy && <BusyIcon />}
            {msg("Save")}
          </Button>
        )}
        <Button size="sm" variant="ghost" onClick={cancel} disabled={busy}>
          {msg("Cancel")}
        </Button>
        {fields.error && (
          <Button size="sm" variant="outline" onClick={() => void fields.refetch()}>
            {msg("Retry")}
          </Button>
        )}
      </div>
    </div>
  );
}

export function IssueDescription({
  issue,
  loading,
  mutate,
  busy,
}: {
  issue: JiraIssue;
  loading: boolean;
  busy: boolean;
  mutate: JiraMutate;
}) {
  const [editing, edit] = useState(false);
  const focus = useRef<HTMLButtonElement>(null);
  function open() {
    if (!busy && !loading) edit(true);
  }
  function cancel() {
    if (busy) return;
    edit(false);
    requestAnimationFrame(() => focus.current?.focus({ preventScroll: true }));
  }
  if (loading && !issue.description) return <SkeletonText lines={3} />;
  if (editing) return <InlineDescription issue={issue} mutate={mutate} busy={busy} cancel={cancel} />;
  return (
    <div
      className="jira-description"
      onDoubleClick={(event) => {
        if (!(event.target as Element).closest("a, button, img, input, [role=button]")) open();
      }}
    >
      {issue.description?.trim() ? (
        <JiraIssueMarkdown
          content={issue.description}
          issueKey={issue.key}
          siteId={issue.siteId}
          attachments={issue.attachments}
          className="text-sm leading-relaxed"
        />
      ) : (
        <button
          type="button"
          className="text-ui text-muted-foreground"
          disabled={busy || loading}
          onClick={open}
        >
          {msg("Add a description…")}
        </button>
      )}
      <Hint label={msg("Edit description")}>
        <Button
          ref={focus}
          type="button"
          variant="ghost"
          size="icon-xs"
          aria-label={msg("Edit description")}
          disabled={busy || loading}
          onClick={open}
        >
          <Pencil />
        </Button>
      </Hint>
    </div>
  );
}
