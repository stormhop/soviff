import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Check, ChevronDown, Loader2 } from "lucide-react";
import { toast } from "sonner";
import { Popover, PopoverContent, PopoverTrigger } from "../../../shared/ui/popover";
import { Dialog, DialogContent, DialogTitle } from "../../../shared/ui/dialog";
import { Button } from "../../../shared/ui/button";
import { SelectField } from "../../../shared/ui/select";
import { cn } from "@/lib/utils";
import { msg } from "../../../shared/i18n/use-translate";
import { jiraApi } from "./api";
import { allowedValueOptions, jiraStatusTone } from "./helpers";
import type { JiraCreateField, JiraIssue, JiraTransition } from "./types";

interface JiraStatusTransitionControlProps {
  issue: JiraIssue;
  onTransitioned: () => void;
  compact?: boolean;
}

export function JiraStatusTransitionControl({
  issue,
  onTransitioned,
  compact = false,
}: JiraStatusTransitionControlProps) {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [pendingTransition, setPendingTransition] = useState<JiraTransition | null>(null);
  const [fieldValues, setFieldValues] = useState<Record<string, string>>({});
  const [comment, setComment] = useState("");

  const transitionsQuery = useQuery({
    queryKey: ["jira-transitions", issue.siteId ?? "", issue.key],
    enabled: open,
    staleTime: 15_000,
    queryFn: ({ signal }) => jiraApi.listTransitions(issue.key, issue.siteId, signal),
  });

  const tone = jiraStatusTone(issue.status);

  async function executeTransition(
    transition: JiraTransition,
    extraFields?: Record<string, unknown>,
    transitionComment?: string,
  ) {
    setBusy(true);
    try {
      const res = await jiraApi.updateIssue(
        issue.key,
        {
          transitionId: transition.id,
          transitionFields: extraFields,
          transitionComment: transitionComment?.trim() || undefined,
        },
        issue.siteId,
      );
      if (!res.ok) {
        toast.error(res.error || msg("Failed to update status"));
        return;
      }
      toast.success(`${issue.key} → ${transition.to.name || transition.name}`);
      setOpen(false);
      setPendingTransition(null);
      setFieldValues({});
      setComment("");
      onTransitioned();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  }

  function handleSelectTransition(tr: JiraTransition) {
    if (tr.to.id && tr.to.id === issue.status.id) {
      setOpen(false);
      return;
    }
    const requiredFields = (tr.fields ?? []).filter((f) => f.required);
    if (requiredFields.length > 0) {
      setPendingTransition(tr);
      const initial: Record<string, string> = {};
      for (const f of requiredFields) {
        if (f.allowedValues && f.allowedValues.length > 0) {
          initial[f.key] = f.allowedValues[0].id || f.allowedValues[0].value || f.allowedValues[0].name || "";
        } else {
          initial[f.key] = "";
        }
      }
      setFieldValues(initial);
      setOpen(false);
      return;
    }
    void executeTransition(tr);
  }

  function buildTransitionFields(fields: JiraCreateField[]): Record<string, unknown> {
    const out: Record<string, unknown> = {};
    for (const f of fields) {
      const raw = (fieldValues[f.key] ?? "").trim();
      if (!raw) continue;
      if (f.allowedValues && f.allowedValues.length > 0) {
        const match = f.allowedValues.find(
          (av) => av.id === raw || av.value === raw || av.name === raw,
        );
        if (match?.id) {
          out[f.key] = { id: match.id };
        } else if (match?.value) {
          out[f.key] = { value: match.value };
        } else {
          out[f.key] = { name: raw };
        }
      } else if (f.schema?.type === "number") {
        const num = Number(raw);
        if (Number.isFinite(num)) out[f.key] = num;
      } else {
        out[f.key] = raw;
      }
    }
    return out;
  }

  return (
    <>
      <Popover open={open} onOpenChange={setOpen}>
        <PopoverTrigger asChild>
          <button
            type="button"
            disabled={busy}
            onClick={(e) => e.stopPropagation()}
            className={cn(
              "inline-flex items-center gap-1.5 rounded-full border font-medium transition-colors hover:brightness-95 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
              tone.bg,
              tone.text,
              tone.border,
              compact ? "h-5 px-2 text-[11px]" : "h-6 px-2.5 text-xs",
            )}
            title={msg("Change status")}
          >
            {busy ? (
              <Loader2 className="size-3 animate-spin" />
            ) : (
              <span className={cn("size-1.5 shrink-0 rounded-full", tone.dot)} />
            )}
            <span className="max-w-[110px] truncate">{issue.status.name}</span>
            <ChevronDown className="size-3 shrink-0 opacity-60" />
          </button>
        </PopoverTrigger>
        <PopoverContent
          align="start"
          className="w-[210px] p-1"
          onClick={(e) => e.stopPropagation()}
        >
          <div className="px-2 py-1 text-[11px] font-medium text-muted-foreground">
            {msg("Move to status")}
          </div>
          {transitionsQuery.isLoading ? (
            <div className="flex items-center justify-center gap-1.5 py-4 text-xs text-muted-foreground">
              <Loader2 className="size-3.5 animate-spin" />
              {msg("Loading…")}
            </div>
          ) : transitionsQuery.error ? (
            <div className="px-2 py-2 text-xs text-destructive">
              {String(transitionsQuery.error)}
            </div>
          ) : (transitionsQuery.data?.length ?? 0) === 0 ? (
            <div className="px-2 py-2 text-xs text-muted-foreground">
              {msg("No transitions available")}
            </div>
          ) : (
            <div className="flex flex-col gap-0.5">
              {transitionsQuery.data!.map((tr) => {
                const trTone = jiraStatusTone(tr.to);
                const isCurrent = tr.to.id === issue.status.id;
                return (
                  <button
                    key={tr.id}
                    type="button"
                    disabled={busy}
                    onClick={() => handleSelectTransition(tr)}
                    className={cn(
                      "flex w-full items-center gap-2 rounded-sm px-2 py-1.5 text-left text-xs transition-colors hover:bg-accent",
                      isCurrent && "bg-accent/60 font-medium",
                    )}
                  >
                    <span className={cn("size-2 shrink-0 rounded-full", trTone.dot)} />
                    <span className="min-w-0 flex-1 truncate">
                      {tr.to.name || tr.name}
                    </span>
                    {isCurrent && <Check className="size-3.5 shrink-0 opacity-70" />}
                  </button>
                );
              })}
            </div>
          )}
        </PopoverContent>
      </Popover>

      {pendingTransition && (
        <Dialog
          open
          onOpenChange={(v) => {
            if (!v && !busy) setPendingTransition(null);
          }}
        >
          <DialogContent
            className="max-w-md"
            onClick={(e) => e.stopPropagation()}
          >
            <DialogTitle>
              {issue.key}: {pendingTransition.to.name || pendingTransition.name}
            </DialogTitle>
            <div className="flex flex-col gap-3 pt-1">
              {(pendingTransition.fields ?? [])
                .filter((f) => f.required)
                .map((field) => (
                  <label key={field.key} className="flex flex-col gap-1 text-xs">
                    <span className="font-medium text-foreground">
                      {field.name} <span className="text-destructive">*</span>
                    </span>
                    {field.allowedValues && field.allowedValues.length > 0 ? (
                      <SelectField
                        size="sm"
                        className="h-8 w-full text-xs"
                        aria-label={field.name}
                        value={fieldValues[field.key] ?? ""}
                        onValueChange={(value) =>
                          setFieldValues((prev) => ({ ...prev, [field.key]: value }))
                        }
                        options={[
                          { value: "", label: msg("Select…") },
                          ...allowedValueOptions(field.allowedValues),
                        ]}
                      />
                    ) : (
                      <input
                        value={fieldValues[field.key] ?? ""}
                        onChange={(e) =>
                          setFieldValues((prev) => ({ ...prev, [field.key]: e.target.value }))
                        }
                        className="h-8 rounded-md border border-input bg-background px-2.5 text-xs outline-none focus:ring-2 focus:ring-ring"
                      />
                    )}
                  </label>
                ))}
              <label className="flex flex-col gap-1 text-xs">
                <span className="font-medium text-muted-foreground">
                  {msg("Comment (optional)")}
                </span>
                <textarea
                  rows={2}
                  value={comment}
                  onChange={(e) => setComment(e.target.value)}
                  className="rounded-md border border-input bg-background p-2 text-xs outline-none focus:ring-2 focus:ring-ring"
                />
              </label>
              <div className="flex justify-end gap-2 pt-1">
                <Button
                  variant="ghost"
                  size="sm"
                  disabled={busy}
                  onClick={() => setPendingTransition(null)}
                >
                  {msg("Cancel")}
                </Button>
                <Button
                  size="sm"
                  disabled={busy}
                  onClick={() =>
                    void executeTransition(
                      pendingTransition,
                      buildTransitionFields(
                        (pendingTransition.fields ?? []).filter((f) => f.required),
                      ),
                      comment,
                    )
                  }
                >
                  {busy ? msg("Updating…") : msg("Confirm transition")}
                </Button>
              </div>
            </div>
          </DialogContent>
        </Dialog>
      )}
    </>
  );
}
