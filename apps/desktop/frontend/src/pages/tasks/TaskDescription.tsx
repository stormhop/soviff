import { useState } from "react";
import { useTranslate } from "../../shared/i18n/use-translate";
import { Button } from "../../shared/ui/button";
import { FieldLabel } from "../../shared/ui/field";
import { Textarea } from "../../shared/ui/input";
import { TaskMarkdown } from "./TaskMarkdown";

export function TaskDescription({ value, change, placeholder }: { value: string; change: (value: string) => void; placeholder?: string }) {
  const { msg } = useTranslate();
  const [preview, show] = useState(false);
  return (
    <div className="grid min-w-0 grid-cols-1 gap-1.5">
      <div className="flex items-center justify-between gap-2">
        <FieldLabel>{msg("Description")}</FieldLabel>
        <Button
          type="button"
          size="xs"
          variant="ghost-muted"
          aria-label={preview ? msg("Edit description") : msg("Preview description")}
          onClick={() => show(!preview)}
        >
          {preview ? msg("Write") : msg("Preview")}
        </Button>
      </div>
      {preview ? (
        <div className="min-h-30 rounded-md border border-input bg-card p-3">
          {value.trim() ? (
            <TaskMarkdown content={value} />
          ) : (
            <span className="text-muted-foreground">{msg("Nothing to preview")}</span>
          )}
        </div>
      ) : (
        <Textarea
          aria-label={msg("Description")}
          value={value}
          placeholder={placeholder}
          onChange={(e) => change(e.target.value)}
          className="min-h-30 pr-5"
        />
      )}
    </div>
  );
}
