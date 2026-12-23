import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Copy, FolderOpen, Pencil, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { api } from "../../shared/api/client";
import { copyText } from "../../shared/lib/clipboard";
import { relativeTime } from "../../shared/lib/relative-time";
import { msg } from "../../shared/i18n/use-translate";
import { Button } from "../../shared/ui/button";
import { confirmAction } from "../../shared/ui/confirm-dialog";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "../../shared/ui/dialog";
import { Textarea } from "../../shared/ui/input";
import { agentNames, refreshSkills, skillFileQuery, type Skill, type SkillFile } from "./skills";

export function skillOrigin(skill: Skill) {
  if (skill.plugin) return msg("Plugin") + " · " + skill.plugin;
  if (skill.kind === "project") return [msg("Project"), skill.project].filter(Boolean).join(" · ");
  return skill.managed ? msg("Built in") : msg("Personal skill");
}

function report(error: unknown) {
  toast.error(msg((error as Error).message));
}

export function SkillDialog({ skill, onClose }: { skill: Skill; onClose: () => void }) {
  const client = useQueryClient();
  const query = skillFileQuery(skill.path);
  const file = useQuery(query);
  const [draft, setDraft] = useState<{ content: string; mtime: string }>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const dirty = draft !== undefined && draft.content !== file.data?.content;

  async function leave(done: () => void) {
    if (dirty && !await confirmAction({
      title: msg("Discard your changes to this skill?"),
      confirmLabel: msg("Discard edits"),
      destructive: true,
    })) return;
    setError("");
    done();
  }

  async function save() {
    if (!draft || busy) return;
    setBusy(true);
    setError("");
    try {
      const saved = await api<SkillFile>("skills/save", {
        path: skill.path,
        content: draft.content,
        expectedMtime: draft.mtime,
      });
      client.setQueryData(query.queryKey, saved);
      setDraft(undefined);
      await refreshSkills();
    } catch (reason) {
      setError(msg((reason as Error).message));
    } finally {
      setBusy(false);
    }
  }

  async function remove() {
    if (!await confirmAction({
      title: msg("Delete skill “{{name}}”?", { name: skill.name }),
      description: msg("The skill folder moves to the Trash and links to it are removed. If the skill itself is a link, only the link is removed.") +
        "\n\n" + skill.locations.join("\n"),
      confirmLabel: msg("Delete"),
      destructive: true,
    })) return;
    setBusy(true);
    try {
      await api("skills/delete", { path: skill.path });
      onClose();
    } catch (reason) {
      report(reason);
      setBusy(false);
    }
    await refreshSkills();
  }

  return (
    <Dialog open onOpenChange={(open) => { if (!open) void leave(onClose); }}>
      <DialogContent
        surface="panel"
        busy={busy}
        className="flex h-[min(86dvh,760px)] max-w-2xl flex-col overflow-hidden"
      >
        <DialogHeader className="border-b border-border px-5 py-4 pr-12">
          <DialogTitle className="select-text">{skill.name}</DialogTitle>
          <DialogDescription size="compact">{skillOrigin(skill)}</DialogDescription>
        </DialogHeader>
        {draft ? (
          <div className="flex min-h-0 flex-1 flex-col gap-2 p-5">
            <Textarea
              autoFocus
              variant="code"
              spellCheck={false}
              aria-label="SKILL.md"
              className="min-h-0 flex-1 resize-none text-xs leading-5"
              value={draft.content}
              disabled={busy}
              onChange={(event) => {
                setDraft({ ...draft, content: event.target.value });
                setError("");
              }}
              onKeyDown={(event) => {
                if (event.key !== "s" || !(event.metaKey || event.ctrlKey)) return;
                event.preventDefault();
                event.stopPropagation();
                if (dirty) void save();
              }}
            />
            {error && <p role="alert" className="text-xs text-destructive [overflow-wrap:anywhere]">{error}</p>}
          </div>
        ) : (
          <div className="scrollbar-sleek flex min-h-0 flex-1 flex-col overflow-y-auto overscroll-none px-5 py-4 select-text">
            {skill.description && <p className="leading-5 [overflow-wrap:anywhere]">{skill.description}</p>}
            <dl className="mt-4 grid grid-cols-[max-content_minmax(0,1fr)] gap-x-5 gap-y-2 border-t border-border pt-4 text-xs">
              <dt className="text-muted-foreground">{msg("Agents")}</dt>
              <dd>{agentNames(skill.agents)}</dd>
              {skill.updated && (
                <>
                  <dt className="text-muted-foreground">{msg("Updated")}</dt>
                  <dd>{relativeTime(skill.updated)}</dd>
                </>
              )}
              <dt className="text-muted-foreground">{msg("File location")}</dt>
              <dd className="flex items-start gap-2">
                <span className="min-w-0 flex-1 font-mono [overflow-wrap:anywhere]">{skill.path}</span>
                <Button
                  size="xs"
                  variant="ghost-muted"
                  className="-my-1"
                  onClick={() => void copyText(skill.path).then(() => toast.success(msg("Copied")), report)}
                >
                  <Copy />
                  {msg("Copy")}
                </Button>
              </dd>
            </dl>
            {file.error ? (
              <div role="alert" className="mt-4 flex flex-wrap items-center gap-2 text-xs text-destructive">
                {msg(file.error.message)}
                <Button size="xs" variant="outline" onClick={() => void file.refetch()}>{msg("Retry")}</Button>
              </div>
            ) : (
              <pre
                aria-label="SKILL.md"
                className="mt-4 min-h-24 flex-1 shrink-0 basis-auto rounded-md border border-border bg-muted/50 p-3 font-mono text-xs leading-5 whitespace-pre-wrap [overflow-wrap:anywhere]"
              >
                {file.data?.content}
              </pre>
            )}
          </div>
        )}
        {draft ? (
          <DialogFooter variant="bar">
            <Button variant="outline" disabled={busy} onClick={() => void leave(() => setDraft(undefined))}>{msg("Cancel")}</Button>
            <Button disabled={!dirty || busy} onClick={() => void save()}>{msg("Save")}</Button>
          </DialogFooter>
        ) : (
          <DialogFooter
            variant="bar"
            start={
              <>
                <Button variant="ghost" onClick={() => void api("skills/reveal", { path: skill.path }).catch(report)}>
                  <FolderOpen className="size-3.5" />
                  {msg("Show file")}
                </Button>
                {!skill.managed && (
                  <Button variant="ghost-muted-destructive" disabled={busy} onClick={() => void remove()}>
                    <Trash2 className="size-3.5" />
                    {msg("Delete")}
                  </Button>
                )}
              </>
            }
          >
            {skill.managed ? (
              <span className="text-xs text-muted-foreground">{msg("Updated by its plugin or agent")}</span>
            ) : (
              <Button
                disabled={!file.data || busy}
                onClick={() => file.data && setDraft({ content: file.data.content, mtime: file.data.mtime })}
              >
                <Pencil className="size-3.5" />
                {msg("Edit")}
              </Button>
            )}
          </DialogFooter>
        )}
      </DialogContent>
    </Dialog>
  );
}
