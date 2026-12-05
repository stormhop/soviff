import { msg } from "../../../shared/i18n/use-translate";
import { Button } from "../../../shared/ui/button";

export function SettingsFileButton({
  label,
  accept,
  disabled,
  onFile,
}: {
  label: string;
  accept?: string;
  disabled?: boolean;
  onFile: (file: File) => void;
}) {
  return (
    <Button asChild size="sm" variant="outline">
      <label
        className="relative cursor-pointer focus-within:ring-2 focus-within:ring-ring aria-disabled:cursor-default aria-disabled:opacity-50"
        aria-disabled={disabled}
      >{msg("Choose file…")}<input
          aria-label={label}
          type="file"
          className="sr-only"
          accept={accept}
          disabled={disabled}
          onChange={(e) => {
            const file = e.currentTarget.files?.[0];
            e.currentTarget.value = "";
            if (file) onFile(file);
          }}
        />
      </label>
    </Button>
  );
}
