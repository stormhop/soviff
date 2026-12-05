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
  const linear = provider === "Linear";
  const options = (entityId = "", id = "") =>
    api<Record<string, { nodes: Option[] }> & { values: Option[] }>(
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
    enabled: !linear && !!values.project,
  });
  const fields = useQuery({
    queryKey: ["jira-fields", values.project, values.issuetype],
    queryFn: () =>
      api<{ values: Field[] }>("hosted/options", {
        projectId: provider,
        entityId: values.project,
        id: values.issuetype,
      }),
    enabled: !linear && !!values.issuetype,
  });
  useEffect(() => {
    const result: Record<string, unknown> = {};
    for (const [key, value] of Object.entries(values)) {
      if (!value) continue;
      const f = fields.data?.values.find((f) => f.fieldId === key);
      result[key] = linear
        ? key === "priority"
          ? Number(value)
          : value
        : key === "project" || key === "issuetype"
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
  }, [values, fields.data, linear, change]);
  function select(key: string, name: string, opts: Option[] = []) {
    return (
      <label key={key}>
        {msg(name)}
        <SelectField
          value={values[key] ?? ""}
          onValueChange={(value) =>
            set((v) => ({
              ...(key === "project" || key === "teamId" ? {} : v),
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
      </label>
    );
  }
  const error = q.error || types.error || fields.error;
  return (
    <>
      {error && <p role="alert">{String(error)}</p>}
      {linear ? (
        <>
          {select("teamId", "Team", q.data?.teams.nodes)}
          {select("projectId", "Project", q.data?.projects.nodes)}
          {select(
            "priority",
            "Priority",
            ["No priority", "Urgent", "High", "Normal", "Low"].map(
              (name, i) => ({ name, id: String(i) }),
            ),
          )}
          {select("assigneeId", "Assignee", q.data?.users.nodes)}
          {select(
            "stateId",
            "Status",
            q.data?.workflowStates.nodes.filter(
              (o) => o.team?.id === values.teamId,
            ),
          )}
        </>
      ) : (
        <>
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
                <label key={f.fieldId}>
                  {f.name}
                  <input
                    required
                    value={values[f.fieldId] ?? ""}
                    onChange={(e) =>
                      set((v) => ({ ...v, [f.fieldId]: e.target.value }))
                    }
                  />
                </label>
              ),
            )}
        </>
      )}
    </>
  );
}
