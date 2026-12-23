import { msg } from "../../shared/i18n/use-translate";
import { Checkbox } from "@/components/ui/checkbox";
import { getReviewPreferences } from "./preferences";
import { useVisibleReviews } from "./visible";
import { useMemo, useEffect, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { create } from "zustand";
import { api } from "../../shared/api/client";
import { useWorkspacesStore } from "../../entities/workspace/model/workspaces-store";
import { underlyingRoute, useRouterStore } from "../../shared/router/hash-router";
import { useGitStateQuery } from "../../shared/api/query-client";
import { source, browse } from "./data";
import { Dialog, DialogContent, DialogFooter, DialogTitle } from "../../shared/ui/dialog";
import { Button } from "../../shared/ui/button";
import { Field } from "../../shared/ui/field";
import { Input } from "../../shared/ui/input";
import { TaskDescription } from "./TaskDescription";

type ReviewDraft = { id: string; kind: "MR" | "PR" };
const useHosted = create(() => ({ create: null as ReviewDraft | null }));
export function resetHostedReviews() {
  useHosted.setState({ create: null });
}

export function HostedReviews() {
  const route = useRouterStore(underlyingRoute);
  const visible = useVisibleReviews(s => s.ids);
  const workspaces = useWorkspacesStore(s => s.byId);
  const creating = useHosted(s => s.create);
  const [focused, setFocused] = useState(() => document.hasFocus() && !document.hidden);
  useEffect(() => {
    const update = () => setFocused(document.hasFocus() && !document.hidden);
    window.addEventListener("focus", update);
    window.addEventListener("blur", update);
    document.addEventListener("visibilitychange", update);
    return () => {
      window.removeEventListener("focus", update);
      window.removeEventListener("blur", update);
      document.removeEventListener("visibilitychange", update);
    };
  }, []);
  const projects = new Map<string, string[]>();
  if (route.screen === "workspaces") {
    for (const id of new Set([...visible, route.workspaceId])) {
      if (!id) continue;
      const w = workspaces[id];
      if (!w || w.isArchived || w.kind === "folder") continue;
      const group = projects.get(w.projectId) ?? [];
      group.push(id);
      projects.set(w.projectId, group);
    }
  }
  return (
    <>
      {[...projects].map(([project, ids]) => (
        <Watch key={project} project={project} keys={ids.sort().join(",")} focused={focused} />
      ))}
      {creating && <CreateReview key={creating.id} {...creating} />}
    </>
  );
}

function Watch({ project, keys, focused }: { project: string; keys: string; focused: boolean }) {
  const ids = useMemo(() => (keys ? keys.split(",") : []), [keys]);
  const connected = useQuery({
    queryKey: ["hosted-source", project],
    enabled: ids.length > 0,
    queryFn: ({ signal }) => source(project, signal),
    staleTime: 60000,
  });
  useQuery({
    queryKey: ["hosted-reviews", project, ids],
    enabled: ids.length > 0 && !!connected.data,
    queryFn: ({ signal }) => api("hosted/reviews", { projectId: project, ids }, signal),
    retry: false,
    refetchInterval: focused ? 60000 : 300000,
    refetchIntervalInBackground: true,
  });
  return null;
}

export function useHostedConnection(id: string) {
  const w = useWorkspacesStore((s) => s.byId[id]);
  const { data } = useQuery({
    queryKey: ["hosted-source", w?.projectId],
    enabled: !!w && w.kind !== "folder",
    queryFn: ({ signal }) => source(w!.projectId, signal),
    staleTime: 60000,
  });
  if (!w || w.kind === "folder" || !data) return;
  const kind = data === "GitLab" ? "MR" : "PR";
  return {
    createLabel: kind === "MR" ? "Create MR" : "Create PR",
    create: () => useHosted.setState({ create: { id, kind } }),
  };
}

function CreateReview({ id, kind }: ReviewDraft) {
  const w = useWorkspacesStore((s) => s.byId[id]),
    git = useGitStateQuery(w?.path ?? "", !!w),
    [base, setBase] = useState((w?.baseRef || "main").replace(/^origin\//, "")),
    [title, name] = useState(""),
    [body, describe] = useState(""),
    [draft, asDraft] = useState(getReviewPreferences().draft),
    [busy, wait] = useState(false),
    [error, fail] = useState("");
  const client = useQueryClient(),
    close = () => useHosted.setState({ create: null });
  async function save() {
    const s = git.data;
    if (!s) return;
    wait(true);
    try {
      const url = await api<string>("hosted/create-pr", {
        workspaceId: id,
        title,
        text: body,
        baseRef: base,
        draft,
        expectedBranch: s.branch,
        expectedHead: s.head,
        expectedRemoteURLs: s.remoteURLs.origin,
      });
      await client.invalidateQueries({
        queryKey: ["hosted-reviews", w.projectId],
      });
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
    enabled: !!lookup,
    queryFn: ({ signal }) =>
      api<{ number: number; title: string } | null>(
        "hosted/base",
        { workspaceId: id, baseRef: lookup },
        signal,
      ),
  });
  return (
    <Dialog
      open
      onOpenChange={(v) => {
        if (!v && !busy) close();
      }}
    >
      <DialogContent scrollable aria-describedby={undefined}>
        <DialogTitle>{msg("Create ")}{kind}</DialogTitle>
        <div className="grid grid-cols-2 gap-3">
          <Field label={msg("Base")}>
            <Input value={base} onChange={(e) => setBase(e.target.value)} />
          </Field>
          <Field label={msg("Head")}>
            <Input readOnly value={git.data?.branch ?? ""} />
          </Field>
        </div>
        {baseReview.data && (
          <span>{msg("Stack this ")}{kind}{msg(" above ")}{kind === "MR" ? "!" : "#"}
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
              const draft = JSON.parse(
                raw.replace(/^```(?:json)?\s*|\s*```$/g, ""),
              );
              if (
                typeof draft.title !== "string" ||
                typeof draft.body !== "string"
              )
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
        {error && <p role="alert" className="text-xs text-destructive [overflow-wrap:anywhere]">{error}</p>}
        <DialogFooter>
          <Button type="button" variant="outline" disabled={busy} onClick={close}>
            {msg("Cancel")}
          </Button>
          <Button
            disabled={
              !git.data?.branch ||
              git.data.branch === base ||
              !base.trim() ||
              !title.trim() ||
              busy
            }
            onClick={() => void save()}
          >
            {msg("Push & Create ")}{kind}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
