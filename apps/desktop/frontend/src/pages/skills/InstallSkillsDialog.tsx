import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { api } from "../../shared/api/client";
import { msg } from "../../shared/i18n/use-translate";
import { Button } from "../../shared/ui/button";
import { Checkbox } from "../../shared/ui/checkbox";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogTitle } from "../../shared/ui/dialog";
import { Input } from "../../shared/ui/input";
import { SkillTargets, useSkillTargets } from "./SkillTargets";
import { refreshSkills, type SkillInstallResult, type SkillPreview, type SkillSource } from "./skills";

export function InstallSkillsDialog({ sources, onClose }: { sources: SkillSource[]; onClose: () => void }) {
  const [url, setUrl] = useState("");
  const [preview, setPreview] = useState<SkillPreview>();
  const [selected, setSelected] = useState<string[]>([]);
  const [failed, setFailed] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState<"find" | "install">();
  const [error, setError] = useState("");
  const targets = useSkillTargets(sources);
  const request = useRef<AbortController>(null);
  const pending = useRef<string>(undefined);

  useEffect(() => () => {
    request.current?.abort();
    if (pending.current) void api("skills/preview/cancel", { id: pending.current }).catch(() => undefined);
  }, []);

  async function find() {
    if (!url.trim() || busy) return;
    const controller = new AbortController();
    request.current = controller;
    setBusy("find");
    setError("");
    try {
      const result = await api<SkillPreview>("skills/preview", { url }, controller.signal);
      pending.current = result.id;
      setPreview(result);
      setSelected(result.skills.length === 1 ? [result.skills[0].id] : []);
    } catch (reason) {
      if (controller.signal.aborted) return;
      setError(msg((reason as Error).message));
    }
    setBusy(undefined);
  }

  async function install() {
    if (!preview || !selected.length || !targets.ids.length || busy) return;
    setBusy("install");
    setError("");
    try {
      const result = await api<SkillInstallResult>("skills/install", { id: preview.id, paths: selected, ids: targets.ids });
      await refreshSkills();
      if (result.installed.length) toast.success(msg("Skills installed: {{count}}", { count: result.installed.length }));
      setFailed(result.failed);
      setSelected(Object.keys(result.failed));
      if (!Object.keys(result.failed).length) {
        pending.current = undefined;
        onClose();
        return;
      }
    } catch (reason) {
      setError(msg((reason as Error).message));
    }
    setBusy(undefined);
  }

  const all = preview !== undefined && selected.length === preview.skills.length;
  return (
    <Dialog open onOpenChange={(open) => { if (!open) onClose(); }}>
      <DialogContent size="form" className="max-w-[560px]" busy={busy === "install"}>
        <DialogTitle>{msg("Install skills from a link")}</DialogTitle>
        <DialogDescription>
          {msg("Agents follow the instructions and scripts in a skill. Install skills only from authors you trust.")}
        </DialogDescription>
        {!preview ? (
          <form
            className="grid gap-3"
            onSubmit={(event) => {
              event.preventDefault();
              void find();
            }}
          >
            <Input
              autoFocus
              aria-label={msg("Repository or skill link")}
              placeholder="https://github.com/owner/repo/tree/main/skills/name"
              value={url}
              disabled={busy !== undefined}
              onChange={(event) => setUrl(event.target.value)}
            />
            {error && <p role="alert" className="text-xs whitespace-pre-line text-destructive [overflow-wrap:anywhere]">{error}</p>}
            <DialogFooter>
              <Button type="button" variant="outline" onClick={onClose}>{msg("Cancel")}</Button>
              <Button type="submit" disabled={!url.trim() || busy !== undefined}>
                {busy ? msg("Downloading…") : msg("Find skills")}
              </Button>
            </DialogFooter>
          </form>
        ) : (
          <div className="grid gap-3">
            <div className="overflow-hidden rounded-md border border-border">
              {preview.skills.length > 1 && (
                <label className="flex items-center gap-2 border-b border-border px-3 py-2 text-xs text-muted-foreground">
                  <Checkbox
                    checked={all ? true : selected.length ? "indeterminate" : false}
                    onCheckedChange={() => setSelected(all ? [] : preview.skills.map((skill) => skill.id))}
                  />
                  {msg("Selected {{selected}} of {{total}}", { selected: selected.length, total: preview.skills.length })}
                </label>
              )}
              <ul aria-label={msg("Skills")} className="scrollbar-sleek max-h-64 divide-y divide-border overflow-y-auto overscroll-none">
                {preview.skills.map((skill) => (
                  <li key={skill.id} className="px-3 py-2">
                    <div className="flex items-start gap-2">
                      <Checkbox
                        aria-label={skill.name}
                        className="mt-0.5"
                        checked={selected.includes(skill.id)}
                        onCheckedChange={(checked) => setSelected((current) => checked === true
                          ? [...current, skill.id]
                          : current.filter((id) => id !== skill.id))}
                      />
                      <details className="min-w-0 flex-1">
                        <summary className="cursor-pointer list-none">
                          <span className="block truncate font-medium">{skill.name}</span>
                          <span className="line-clamp-2 text-xs text-muted-foreground">{skill.description}</span>
                        </summary>
                        <pre className="scrollbar-sleek mt-2 max-h-48 overflow-auto rounded-md bg-muted p-2 font-mono text-2xs whitespace-pre-wrap select-text [overflow-wrap:anywhere]">
                          {skill.content}
                        </pre>
                      </details>
                    </div>
                    {failed[skill.id] && (
                      <p role="alert" className="mt-1 pl-6 text-xs text-destructive [overflow-wrap:anywhere]">{msg(failed[skill.id])}</p>
                    )}
                  </li>
                ))}
              </ul>
            </div>
            <SkillTargets sources={sources} targets={targets} disabled={busy !== undefined} />
            {error && <p role="alert" className="text-xs text-destructive [overflow-wrap:anywhere]">{error}</p>}
            <DialogFooter>
              <Button variant="outline" disabled={busy !== undefined} onClick={onClose}>{msg("Cancel")}</Button>
              <Button disabled={!selected.length || !targets.ids.length || busy !== undefined} onClick={() => void install()}>
                {msg("Install")}
              </Button>
            </DialogFooter>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
