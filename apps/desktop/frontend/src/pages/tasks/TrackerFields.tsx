import { Field } from "../../shared/ui/field";
import { Input } from "../../shared/ui/input";
import { msg } from "../../shared/i18n/use-translate";
import { SelectField } from "@/components/ui/select";
import { useEffect, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { api } from "../../shared/api/client";
type Option = { id: string; name: string; team?: { id: string } };
type Field = {
  fieldId: string;
  name: string;
  required: boolean;
  allowedValues?: { id: string; name?: string; value?: string }[];
  schema: { type: string; items?: string };
};
export function TrackerFields({
  provider,
  change,
}: {
  provider: string;
  change: (fields: Record<string, unknown>) => void;
}) {
  const [values, set] = useState<Record<string, string>>({});
  const options = (entityId = "", id = "") =>
    api<{ values: Option[] }>(
      "hosted/options",
      { projectId: provider, entityId, id },
    );
  const q = useQuery({
    queryKey: ["tracker-options", provider],
    queryFn: () => options(),
  });
  const types = useQuery({
    queryKey: ["jira-types", values.project],
    queryFn: () => options(values.project),
    enabled: !!values.project,
  });
  const fields = useQuery({
    queryKey: ["jira-fields", values.project, values.issuetype],
    queryFn: () =>
      api<{ values: Field[] }>("hosted/options", {
        projectId: provider,
        entityId: values.project,
        id: values.issuetype,
      }),
    enabled: !!values.issuetype,
  });
  useEffect(() => {
    const result: Record<string, unknown> = {};
    for (const [key, value] of Object.entries(values)) {
      if (!value) continue;
      const f = fields.data?.values.find((f) => f.fieldId === key);
      result[key] =
        key === "project" || key === "issuetype"
          ? { id: value }
          : f?.schema.type === "array"
            ? value
                .split(",")
                .map((s) =>
                  f.allowedValues?.length ? { id: s.trim() } : s.trim(),
                )
            : f?.allowedValues?.length
              ? { id: value }
              : f?.schema.type === "number"
                ? Number(value)
                : value;
    }
    change(result);
  }, [values, fields.data, change]);
  function select(key: string, name: string, opts: Option[] = []) {
    return (
      <Field key={key} label={msg(name)}>
        <SelectField
          value={values[key] ?? ""}
          onValueChange={(value) =>
            set((v) => ({
              ...(key === "project" ? {} : v),
              [key]: value,
            }))
          }
          aria-label={msg(name)}
          className="w-full min-w-0"
          options={[
            { value: "", label: msg("Select…") },
            ...opts.map((o) => ({ value: o.id, label: o.name })),
          ]}
        />
      </Field>
    );
  }
  const error = q.error || types.error || fields.error;
  return (
    <>
      {error && <p role="alert" className="text-xs text-destructive">{String(error)}</p>}
      {select("project", "Project", q.data?.values)}
      {select("issuetype", "Issue type", types.data?.values)}
      {fields.isFetching && <span>{msg("Loading required Jira fields…")}</span>}
      {fields.data?.values
        .filter(
          (f) =>
            f.required &&
            !["summary", "project", "issuetype", "description"].includes(
              f.fieldId,
            ),
        )
        .map((f) =>
          f.allowedValues?.length ? (
            select(
              f.fieldId,
              f.name,
              f.allowedValues.map((o) => ({
                id: o.id,
                name: o.name ?? o.value ?? o.id,
              })),
            )
          ) : (
            <Field key={f.fieldId} label={f.name}>
              <Input
                required
                value={values[f.fieldId] ?? ""}
                onChange={(e) =>
                  set((v) => ({ ...v, [f.fieldId]: e.target.value }))
                }
              />
            </Field>
          ),
        )}
    </>
  );
}
