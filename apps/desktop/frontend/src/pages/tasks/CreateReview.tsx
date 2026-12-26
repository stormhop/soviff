import { msg } from "../../shared/i18n/use-translate";
import { Checkbox } from "@/components/ui/checkbox";
import { getReviewPreferences } from "./preferences";
import { useEffect, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "../../shared/api/client";
import { useWorkspacesStore } from "../../entities/workspace/model/workspaces-store";
import { useGitStateQuery } from "../../shared/api/query-client";
import { browse } from "./data";
import { Dialog, DialogContent, DialogFooter, DialogTitle } from "../../shared/ui/dialog";
import { Button } from "../../shared/ui/button";
import { Field } from "../../shared/ui/field";
import { Input } from "../../shared/ui/input";
import { TaskDescription } from "./TaskDescription";

export default function CreateReview({
  id,
  kind,
  close,
  account,
}: {
  id: string;
  kind: "MR" | "PR";
  close: () => void;
  account?: { siteId: string; project: string };
}) {
  const w = useWorkspacesStore((s) => s.byId[id]),
    git = useGitStateQuery(w?.path ?? "", !!w),
    [base, setBase] = useState((w?.baseRef || "main").replace(/^origin\//, "")),
    [title, name] = useState(""),
    [body, describe] = useState(""),
    [draft, asDraft] = useState(getReviewPreferences().draft),
    [busy, wait] = useState(false),
    [error, fail] = useState("");
  const client = useQueryClient();
  async function save() {
    const s = git.data;
    if (!w || !s || busy) return;
    wait(true);
    try {
      const url = await api<string>("hosted/create-pr", {
        workspaceId: id,
        ...(account && { provider: kind === "PR" ? "GitHub" : "GitLab", account: { siteId: account.siteId } }),
        title,
        text: body,
        baseRef: base,
        draft,
        expectedBranch: s.branch,
        expectedHead: s.head,
        expectedRemoteURLs: s.remoteURLs.origin,
      });
      await Promise.all([
        client.invalidateQueries({ queryKey: ["hosted-reviews", w.projectId] }),
        client.invalidateQueries({ queryKey: ["review-inbox", "queue"] }),
      ]);
      close();
      if (getReviewPreferences().open) await browse(url);
    } catch (e) {
      fail(String(e));
    } finally {
      wait(false);
    }
  }
  const [lookup, findBase] = useState(base);
  useEffect(() => {
    const timer = setTimeout(() => findBase(base), 350);
    return () => clearTimeout(timer);
  }, [base]);
  const baseReview = useQuery({
    queryKey: ["base-review", id, lookup],
    enabled: !!w && !!lookup,
    queryFn: ({ signal }) =>
      api<{ number: number; title: string } | null>("hosted/base", { workspaceId: id, baseRef: lookup }, signal),
  });
  return (
    <Dialog
      open
      onOpenChange={(v) => {
        if (!v && !busy) close();
      }}
    >
      <DialogContent scrollable aria-describedby={undefined}>
        <DialogTitle>
          {msg("Create ")}
          {kind}
        </DialogTitle>
        {account && (
          <div className="break-all text-xs text-muted-foreground">
            {account.project} · {git.data?.branch ?? w?.branch}
          </div>
        )}
        <div className="grid grid-cols-2 gap-3">
          <Field label={msg("Base")}>
            <Input value={base} onChange={(e) => setBase(e.target.value)} />
          </Field>
          <Field label={msg("Head")}>
            <Input readOnly value={git.data?.branch ?? ""} />
          </Field>
        </div>
        {baseReview.data && (
          <span>
            {msg("Stack this ")}
            {kind}
            {msg(" above ")}
            {kind === "MR" ? "!" : "#"}
            {baseReview.data.number} · {baseReview.data.title}
          </span>
        )}
        <Button
          variant="outline"
          className="justify-self-start"
          disabled={busy || !base}
          onClick={async () => {
            wait(true);
            try {
              const raw = await api<string>("hosted/generate", {
                workspaceId: id,
                baseRef: base,
                always: getReviewPreferences().template,
              });
              const draft = JSON.parse(raw.replace(/^```(?:json)?\s*|\s*```$/g, ""));
              if (typeof draft.title !== "string" || typeof draft.body !== "string")
                throw new Error(msg("Invalid generated draft"));
              name(draft.title);
              describe(draft.body);
            } catch (e) {
              fail(String(e));
            } finally {
              wait(false);
            }
          }}
        >
          {msg("Generate with AI")}
        </Button>
        <Field label={msg("Title")}>
          <Input value={title} onChange={(e) => name(e.target.value)} />
        </Field>
        <TaskDescription value={body} change={describe} />
        <label className="flex items-center gap-2 justify-self-start text-xs font-medium">
          <Checkbox checked={draft} onCheckedChange={(checked) => asDraft(checked === true)} />
          {msg("Draft")}
        </label>
        {git.error && (
          <p role="alert" className="text-xs text-destructive">
            {String(git.error)}
          </p>
        )}
        {error && (
          <p role="alert" className="text-xs text-destructive [overflow-wrap:anywhere]">
            {error}
          </p>
        )}
        <DialogFooter>
          <Button type="button" variant="outline" disabled={busy} onClick={close}>
            {msg("Cancel")}
          </Button>
          <Button
            disabled={!w || !git.data?.branch || git.data.branch === base || !base.trim() || !title.trim() || busy}
            onClick={() => void save()}
          >
            {msg("Push & Create ")}
            {kind}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
