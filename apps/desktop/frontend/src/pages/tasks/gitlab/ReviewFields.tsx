import type { ReactNode } from "react";
import { msg } from "../../../shared/i18n/english";
import { FieldLabel, FieldTrigger } from "../../../shared/ui/field";
import { Popover, PopoverContent, PopoverTrigger } from "../../../shared/ui/popover";
import { GitLabLabels } from "./GitLabBits";
import { LabelChoices, useLabelCatalog, type Label, type LabelScope } from "./MergeLabels";
import { PeopleChoices } from "./MergePeople";

function toggled<T>(list: readonly T[], item: T, same: (a: T, b: T) => boolean = Object.is) {
  return list.some((entry) => same(entry, item)) ? list.filter((entry) => !same(entry, item)) : [...list, item];
}

function Chooser({ label, value, shown, disabled, children }: { label: string; value: string; shown?: ReactNode; disabled?: boolean; children: ReactNode }) {
  return (
    <div className="grid min-w-0 content-start gap-1.5">
      <FieldLabel>{label}</FieldLabel>
      <Popover>
        <PopoverTrigger asChild>
          <FieldTrigger disabled={disabled} aria-label={label + ": " + (value || msg("None"))} placeholder={!value}>
            {value ? (shown ?? value) : msg("None")}
          </FieldTrigger>
        </PopoverTrigger>
        <PopoverContent tone="panel" align="start" className="gl-label-menu" aria-label={label}>
          <div className="gl-edit-labels">{children}</div>
        </PopoverContent>
      </Popover>
    </div>
  );
}

export function PeopleField({ label, scope, value, disabled, onChange }: {
  label: string;
  scope: LabelScope;
  value: string[];
  disabled?: boolean;
  onChange: (people: string[]) => void;
}) {
  return (
    <Chooser label={label} value={value.join(", ")} disabled={disabled}>
      <PeopleChoices
        scope={{ provider: scope.provider, accountId: scope.account.siteId, spaceId: scope.spaceId, projectId: scope.projectId }}
        known={value.map((user) => [user, { name: "", url: "" }])}
        selected={value}
        toggle={(user) => onChange(toggled(value, user))}
      />
    </Chooser>
  );
}

export function LabelsField({ scope, value, disabled, onChange }: {
  scope: LabelScope;
  value: Label[];
  disabled?: boolean;
  onChange: (labels: Label[]) => void;
}) {
  const catalog = useLabelCatalog(scope, "", value.some((label) => !label.color)).data?.pages.flatMap((page) => page.labels) ?? [];
  const names = value.map((label) => label.name);
  return (
    <Chooser
      label={msg("Labels")}
      value={names.join(", ")}
      disabled={disabled}
      shown={
        <GitLabLabels
          labels={names}
          colors={Object.fromEntries(value.map((label) => [label.name, label.color ?? catalog.find(({ name }) => name === label.name)?.color ?? ""]))}
        />
      }
    >
      <LabelChoices
        scope={scope}
        initial={value}
        selected={new Map(value.map((label) => [label.name, label]))}
        toggle={(label) => onChange(toggled(value, label, (a, b) => a.name === b.name))}
      />
    </Chooser>
  );
}
