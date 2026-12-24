import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { msg } from "../../../shared/i18n/use-translate";
import { FieldLabel } from "../../../shared/ui/field";
import { Input, Textarea } from "../../../shared/ui/input";
import { Button } from "../../../shared/ui/button";
import { RefreshButton } from "../../../shared/ui/refresh-icon";
import { SelectField } from "../../../shared/ui/select";
import { Dialog, DialogContent, DialogFooter, DialogTitle } from "../../../shared/ui/dialog";
import { jiraApi } from "./api";
import { BusyIcon } from "./JiraLoading";
import type { JiraCreateField, JiraIssue } from "./types";
import { errorText, type JiraMutate } from "./issue-data";

type Value = {
  id?: string;
  name?: string;
  value?: string;
  key?: string;
  accountId?: string;
  displayName?: string;
};
export type Field = Omit<JiraCreateField, "key"> & { current?: unknown; multiline?: boolean };
function ref(v: unknown) {
  if (!v || typeof v !== "object") return String(v ?? "");
  const x = v as Value;
  return String(x.accountId ?? x.id ?? x.key ?? x.name ?? x.value ?? "");
}
function label(x: Value) {
  return x.displayName || x.name || x.value || ref(x);
}
function encode(x: Value) {
  if (typeof x !== "object") return x;
  return x.accountId
    ? { accountId: x.accountId }
    : x.id
      ? { id: x.id }
      : x.name
        ? { name: x.name }
        : { value: x.value };
}
export function empty(value: unknown) {
  return value == null || value === "" || (Array.isArray(value) && value.length === 0);
}

export function JiraField({
  name,
  field,
  showKey,
  value,
  change,
  issue,
}: {
  name: string;
  field: Field;
  showKey?: boolean;
  value: unknown;
  change: (v: unknown) => void;
  issue: JiraIssue;
}) {
  const type = field.schema?.type ?? "";
  const many = type === "array",
    user = type === "user" || field.schema?.items === "user";
  const [search, find] = useState("");
  const users = useQuery({
    queryKey: ["jira-assignable", issue.siteId, issue.project.key, search],
    enabled: user,
    queryFn: ({ signal }) => jiraApi.listAssignableUsers(issue.project.key, search, issue.siteId, signal),
    placeholderData: (previous) => previous,
  });
  const options: Value[] = user ? (users.data ?? []) : (field.allowedValues ?? []).filter(Boolean);
  const values: unknown[] = many && Array.isArray(value) ? value : empty(value) ? [] : [value];
  const caption = showKey ? field.name + " · " + name : field.name || name;
  const pick = options.length > 0 || user;
  const cascade = field.schema?.custom?.endsWith(":cascadingselect");
  const scalar =
    !cascade &&
    !pick &&
    (!value || typeof value !== "object" || (many && field.schema?.items === "string")) &&
    ["string", "number", "integer", "date", "datetime", "boolean", "array"].includes(type) &&
    (!many || field.schema?.items === "string");
  const [raw, setRaw] = useState(() => value == null ? "" : JSON.stringify(value, null, 2));
  const invalidJSON = value === undefined && !!raw.trim();
  const [draft, setDraft] = useState(() => (Array.isArray(value) ? value.join(", ") : String(value ?? "")));
  const selected = ref(value);
  const choices = options.map((x) => ({ value: ref(x), label: label(x) })).filter((x) => x.value);
  if (!many && selected && !choices.some((x) => x.value === selected))
    choices.unshift({ value: selected, label: label(value as Value) });
  return (
    <div className="jira-field grid min-w-0 grid-cols-1 content-start gap-1.5 text-xs">
      <FieldLabel required={field.required}>{caption}</FieldLabel>
      {field.multiline && field.current != null && value !== field.current && (
        <small>{msg("Changes may replace rich formatting.")}</small>
      )}
      {pick && !cascade ? (
        <>
          {user && (
            <Input
              placeholder={msg("Search users")}
              aria-label={msg("Search users") + " · " + caption}
              value={search}
              onChange={(e) => find(e.target.value)}
            />
          )}
          {many && (
            <div className="flex flex-wrap gap-1">
              {values.map((x) => (
                <Button
                  type="button"
                  key={ref(x)}
                  variant="secondary"
                  className="max-w-full"
                  size="sm"
                  onClick={() => change(values.filter((y) => ref(y) !== ref(x)))}
                >
                  <span className="truncate">{label(x as Value)}</span> ×
                </Button>
              ))}
            </div>
          )}
          <SelectField
            aria-label={caption}
            className="w-full"
            value={many ? "" : selected}
            options={[
              { value: "", label: many ? msg("Add value") : msg("None") },
              ...choices.filter((o) => !many || !values.some((x) => ref(x) === o.value)),
            ]}
            onValueChange={(id) => {
              const x = options.find((o) => ref(o) === id);
              if (!x) {
                if (!many) change(null);
                return;
              }
              const v = user && !x.accountId ? { name: x.name } : encode(x);
              change(many ? [...values, v] : v);
            }}
          />
          {users.error && <span role="alert">{String(users.error)}</span>}
        </>
      ) : field.multiline || field.schema?.custom?.endsWith(":textarea") ? (
        <Textarea
          rows={7}
          aria-label={caption}
          value={String(value ?? "")}
          onChange={(e) => change(e.target.value || null)}
        />
      ) : name === "parent" ? (
        <Input
          aria-label={caption}
          placeholder={msg("Parent issue key")}
          value={(value as Value)?.key ?? ""}
          onChange={(e) => change(e.target.value ? { key: e.target.value.toUpperCase() } : null)}
        />
      ) : field.schema?.custom?.endsWith(":gh-sprint") ? (
        <Input
          aria-label={caption}
          placeholder={msg("Sprint ID")}
          type="number"
          value={Array.isArray(value) ? (value.at(-1)?.id ?? "") : String(value ?? "")}
          onChange={(e) => change(e.target.value ? Number(e.target.value) : null)}
        />
      ) : type === "boolean" ? (
        <SelectField
          aria-label={caption}
          value={String(value ?? "")}
          options={[
            { value: "", label: "—" },
            { value: "true", label: msg("Yes") },
            { value: "false", label: msg("No") },
          ]}
          onValueChange={(x) => change(x === "" ? null : x === "true")}
        />
      ) : scalar ? (
        <Input
          aria-label={caption}
          type={type === "date" ? "date" : type === "number" || type === "integer" ? "number" : "text"}
          step={type === "integer" ? 1 : "any"}
          value={draft}
          onChange={(e) => {
            const s = e.target.value;
            setDraft(s);
            change(
              many
                ? s
                    .split(",")
                    .map((x) => x.trim())
                    .filter(Boolean)
                : !s
                  ? null
                  : type === "number" || type === "integer"
                    ? Number(s)
                    : s,
            );
          }}
        />
      ) : (
        <>
          <Textarea
            rows={4}
            variant="code"
            aria-label={caption}
            value={raw}
            aria-invalid={invalidJSON}
            placeholder={msg("None")}
            onChange={(e) => {
              setRaw(e.target.value);
              try {
                change(e.target.value.trim() ? JSON.parse(e.target.value) : null);
              } catch {
                change(undefined);
              }
            }}
          />
          <span className={invalidJSON ? "text-destructive" : "text-muted-foreground"}>
            {invalidJSON ? msg("Invalid JSON") : msg("Jira field value (JSON)")}
          </span>
        </>
      )}
    </div>
  );
}

export function JiraFields({
  issue,
  mutate,
  close,
  busy,
}: {
  issue: JiraIssue;
  mutate: JiraMutate;
  close: () => void;
  busy: boolean;
}) {
  const q = useQuery({
    queryKey: ["jira-edit", issue.siteId, issue.key],
    queryFn: ({ signal }) => jiraApi.editFields(issue, signal),
    gcTime: 0,
    refetchOnWindowFocus: false,
  });
  const [changes, change] = useState<Record<string, unknown>>({}),
    [search, find] = useState(""),
    [error, fail] = useState("");
  const fields = q.data ?? {};
  const keys = Object.keys(fields).sort((a, b) => {
    const order = (k: string) => (k === "summary" ? 0 : k === "description" ? 1 : fields[k].required ? 2 : 3);
    return order(a) - order(b) || fields[a].name.localeCompare(fields[b].name);
  });
  const names = new Set<string>();
  const duplicates = new Set<string>();
  for (const { name } of Object.values(fields)) {
    if (names.has(name)) duplicates.add(name);
    names.add(name);
  }
  const dirty = Object.keys(changes);
  const matches = (key: string) =>
    (fields[key].name + " " + key).toLowerCase().includes(search.trim().toLowerCase());
  const invalid = dirty.some((k) => changes[k] === undefined || (fields[k]?.required && empty(changes[k])));
  return (
    <Dialog
      open
      onOpenChange={(v) => {
        if (!busy && !v) close();
      }}
    >
      <DialogContent className="flex h-[min(90vh,820px)] min-w-0 flex-col overflow-hidden sm:max-w-4xl">
        <DialogTitle>
          {issue.key} · {msg("Edit all fields")}
        </DialogTitle>
        <Input
          aria-label={msg("Find a field")}
          placeholder={msg("Find a field")}
          value={search}
          onChange={(e) => find(e.target.value)}
        />
        {q.isPending ? (
          <span className="loading-cue">{msg("Loading…")}</span>
        ) : q.error ? (
          <div role="alert" className="grid justify-items-start gap-2 text-ui text-destructive">
            <p>{errorText(q.error)}</p>
            <RefreshButton variant="outline" size="xs" onRefresh={() => q.refetch()}>{msg("Retry")}</RefreshButton>
          </div>
        ) : !keys.length ? (
          msg("No editable fields")
        ) : !keys.some(matches) ? (
          <p role="status">{msg("No matching results")}</p>
        ) : null}
        <div className="jira-field-list scrollbar-sleek grid min-h-0 flex-1 grid-cols-1 content-start gap-4 overflow-y-auto sm:grid-cols-2">
          {keys.map((k) => (
            <div
              key={k}
              className={fields[k].multiline || k === "summary" ? "min-w-0 sm:col-span-2" : "min-w-0"}
              hidden={!matches(k)}
            >
              <JiraField
                name={k}
                issue={issue}
                field={fields[k]}
                showKey={duplicates.has(fields[k].name)}
                value={k in changes ? changes[k] : fields[k].current}
                change={(v) =>
                  change((prev) => {
                    const next = { ...prev, [k]: v };
                    if (v !== undefined && JSON.stringify(v) === JSON.stringify(fields[k].current ?? null))
                      delete next[k];
                    return next;
                  })
                }
              />
            </div>
          ))}
        </div>
        {error && (
          <p role="alert" className="text-xs text-destructive [overflow-wrap:anywhere]">
            {error}
          </p>
        )}
        <DialogFooter>
          <Button type="button" variant="outline" disabled={busy} onClick={close}>
            {msg("Cancel")}
          </Button>
          <Button
            disabled={!dirty.length || invalid || busy}
            onClick={async () => {
              const result = await mutate("fields", { fields: changes });
              if (result.ok) close();
              else fail(result.error ?? msg("Failed to update Jira issue."));
            }}
          >
            {busy && <BusyIcon />}
            {msg("Save changes")} · {dirty.length}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
