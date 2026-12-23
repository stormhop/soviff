import { useState } from "react";
import { toast } from "sonner";
import { api } from "../../shared/api/client";
import { msg } from "../../shared/i18n/use-translate";
import { Button } from "../../shared/ui/button";
import { Dialog, DialogContent, DialogFooter, DialogTitle } from "../../shared/ui/dialog";
import { Input, Textarea } from "../../shared/ui/input";
import { SkillTargets, useSkillTargets } from "./SkillTargets";
import { refreshSkills, type SkillSource } from "./skills";

export function NewSkillDialog({ sources, onClose }: { sources: SkillSource[]; onClose: () => void }) {
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [content, setContent] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const targets = useSkillTargets(sources);
  const invalid = name !== "" && !/^[a-z0-9][a-z0-9._-]{0,63}$/.test(name);
  const ready = name !== "" && !invalid && description.trim() !== "" && targets.ids.length > 0;

  async function create() {
    if (!ready || busy) return;
    setBusy(true);
    setError("");
    try {
      await api<string>("skills/create", { name, text: description, content, ids: targets.ids });
      await refreshSkills();
      toast.success(msg("Skill “{{name}}” created", { name }));
      onClose();
    } catch (reason) {
      setError(msg((reason as Error).message));
      setBusy(false);
    }
  }

  return (
    <Dialog open onOpenChange={(open) => { if (!open) onClose(); }}>
      <DialogContent size="form" busy={busy} aria-describedby={undefined}>
        <DialogTitle>{msg("New skill")}</DialogTitle>
        <form
          className="grid gap-3"
          onSubmit={(event) => {
            event.preventDefault();
            void create();
          }}
        >
          <label className="grid gap-1.5">
            <span className="text-xs font-medium">{msg("Name")}</span>
            <Input
              autoFocus
              value={name}
              disabled={busy}
              aria-invalid={invalid || undefined}
              placeholder="release-notes"
              onChange={(event) => setName(event.target.value)}
            />
            {invalid && (
              <span role="alert" className="text-xs text-destructive">
                {msg("Use lowercase letters, numbers and hyphens in the skill name")}
              </span>
            )}
          </label>
          <label className="grid gap-1.5">
            <span className="text-xs font-medium">{msg("When to use")}</span>
            <Textarea
              value={description}
              disabled={busy}
              placeholder={msg("Agents read this to decide when the skill applies")}
              onChange={(event) => setDescription(event.target.value)}
            />
          </label>
          <label className="grid gap-1.5">
            <span className="text-xs font-medium">{msg("Skill instructions")}</span>
            <Textarea
              variant="code"
              className="min-h-32 text-xs"
              value={content}
              disabled={busy}
              onChange={(event) => setContent(event.target.value)}
            />
          </label>
          <SkillTargets sources={sources} targets={targets} disabled={busy} />
          {error && <p role="alert" className="text-xs text-destructive [overflow-wrap:anywhere]">{error}</p>}
          <DialogFooter>
            <Button type="button" variant="outline" disabled={busy} onClick={onClose}>{msg("Cancel")}</Button>
            <Button type="submit" disabled={!ready || busy}>{msg("Create")}</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
