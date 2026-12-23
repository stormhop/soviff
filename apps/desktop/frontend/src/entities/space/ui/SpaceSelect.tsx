import { msg } from "../../../shared/i18n/use-translate";
import { SelectField } from "../../../shared/ui/select";
import { selectSpace, useActiveSpace, useSpaces } from "../model/spaces";

export function SpaceSelect() {
  const spaces = useSpaces();
  const active = useActiveSpace();
  if (!spaces.length) return null;
  return (
    <SelectField
      aria-label={msg("Space")}
      value={active?.id ?? ""}
      onValueChange={selectSpace}
      size="xs"
      className="max-w-44 min-w-0"
      options={[
        { value: "", label: msg("All projects") },
        ...spaces.map((space) => ({ value: space.id, label: space.name })),
      ]}
    />
  );
}
