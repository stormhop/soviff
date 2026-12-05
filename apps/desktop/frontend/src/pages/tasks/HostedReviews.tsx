import { msg } from "../../shared/i18n/use-translate";
import { Checkbox } from "@/components/ui/checkbox";
import { getReviewPreferences } from "./preferences";
import { useVisibleReviews } from "./visible";
import { useMemo, useEffect, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { create } from "zustand";
import { api } from "../../shared/api/client";
import { useProjectIds } from "../../entities/project/model/projects-store";
import { useWorkspacesStore } from "../../entities/workspace/model/workspaces-store";
import { useRouterStore } from "../../shared/router/hash-router";
import { useWorkspaceStore } from "../../entities/ui-layout/model/ui-layout-store";
import { useGitStateQuery } from "../../shared/api/query-client";
import { source, browse } from "./data";
import { Dialog, DialogContent, DialogTitle } from "../../shared/ui/dialog";
import Markdown from "react-markdown";
import type { ChecksProps } from "../../widgets/right-sidebar/Checks";

type Connection = NonNullable<ChecksProps["connection"]>;
type Review = NonNullable<Connection["review"]> & { url: string };
const useHosted = create(() => ({
  create: "",
  checks: "",
  errors: {} as Record<string, string>,
  byWorkspace: {} as Record<string, Review | undefined>,
}));
const createReview = (id: string) => useHosted.setState({ create: id });
export function HostedReviews() {
  const projects = useProjectIds(),
    screen = useRouterStore((s) => s.route.screen),
    id = useHosted((s) => s.create);
  return (
    <>
      {screen === "workspaces" &&
        projects.map((p) => <Watch key={p} project={p} />)}
      {id && <CreateReview key={id} id={id} />}
    </>
  );
}
function Watch({ project }: { project: string }) {
  const visible = useVisibleReviews((s) => s.ids),
    checks = useHosted((s) => s.checks),
    route = useRouterStore((s) => s.route),
    workspaces = useWorkspacesStore((s) => s.byId);
  const keys = [
    ...new Set([
      ...visible,
      route.screen === "workspaces" ? route.workspaceId : "",
      checks,
    ]),
  ]
    .filter((id): id is string => !!id && workspaces[id]?.projectId === project)
    .sort()
    .join(",");
  const ids = useMemo(() => (keys ? keys.split(",") : []), [keys]);
  const connected = useQuery({
    queryKey: ["hosted-source", project],
    enabled: ids.length > 0,
    queryFn: ({ signal }) => source(project, signal),
    staleTime: 60000,
  });
  const [focused, setFocused] = useState(document.hasFocus());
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
  const q = useQuery({
    queryKey: [
      "hosted-reviews",
      project,
      ids,
      ids.includes(checks) ? checks : "",
    ],
    enabled: ids.length > 0 && !!connected.data,
    queryFn: ({ signal }) =>
      api<Record<string, Review>>(
        "hosted/reviews",
        { projectId: project, ids, entityId: checks },
        signal,
      ),
    retry: false,
    refetchInterval: () =>
      !focused ? 300000 : ids.includes(checks) ? 15000 : 60000,
    refetchIntervalInBackground: true,
  });
  useEffect(() => {
    if (!q.data && !q.error) return;
    useHosted.setState((s) => {
      const byWorkspace = { ...s.byWorkspace },
        errors = { ...s.errors };
      for (const id of ids) {
        const w = useWorkspacesStore.getState().byId[id];
        errors[id] = q.error ? String(q.error) : "";
        if (w && q.data) byWorkspace[id] = q.data[id];
      }
      return { byWorkspace, errors };
    });
  }, [q.data, q.error, ids]);
  return null;
}
export function useHostedConnection(
  id: string,
  active: boolean,
): ChecksProps["connection"] {
  const w = useWorkspacesStore((s) => s.byId[id]),
    review = useHosted((s) => s.byWorkspace[id]),
    error = useHosted((s) => s.errors[id]),
    loaded = useHosted((s) => id in s.byWorkspace),
    client = useQueryClient();
  const q = useQuery({
    queryKey: ["hosted-source", w?.projectId],
    enabled: !!w,
    queryFn: () => source(w!.projectId),
    staleTime: 60000,
  });
  useEffect(() => {
    if (active && id) {
      useHosted.setState({ checks: id });
      return () => useHosted.setState({ checks: "" });
    }
  }, [active, id]);
  if (!q.data || !w) return;
  const report = (e: unknown) =>
    useWorkspaceStore.getState().setToast(String(e));
  const refresh = () =>
    client.invalidateQueries({
      queryKey: ["hosted-reviews", w.projectId],
    });
  const action = (action: string, id: string, text = "") =>
    void api("hosted/thread", {
      projectId: w.projectId,
      id,
      text,
      action,
      offset: review?.number,
    })
      .then(refresh)
      .catch(report);
  return {
    review,
    error,
    loading: !loaded && !error,
    createLabel: q.data === "GitLab" ? "Create MR" : "Create PR",
    create: () => createReview(id),
    actions: {
      setLink: (n: number) =>
        api("hosted/link", { workspaceId: id, offset: n }).then(refresh),
      open: () => {
        if (review) void browse(review.url).catch(report);
      },
      refresh,
      log: async (c) =>
        c.run
          ? api<string>("hosted/log", { workspaceId: id, id: c.run })
          : c.log || "",
      details: (c) => {
        if (c.url && !c.run) void browse(c.url).catch(report);
      },
      reply: (c, text) => action("reply", c.id, text),
      resolve: (c) => action("resolve", c.id),
      react: (c, r) => action("react", c.commentId ?? c.id, r),
    },
  };
}
function CreateReview({ id }: { id: string }) {
  const w = useWorkspacesStore((s) => s.byId[id]),
    git = useGitStateQuery(w?.path ?? "", !!w),
    [base, setBase] = useState((w?.baseRef || "main").replace(/^origin\//, "")),
    [title, name] = useState(""),
    [body, describe] = useState(""),
    [draft, asDraft] = useState(getReviewPreferences().draft),
    [preview, show] = useState(false),
    [busy, wait] = useState(false),
    [error, fail] = useState("");
  const client = useQueryClient(),
    close = () => useHosted.setState({ create: "" });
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
      api<Review | null>(
        "hosted/base",
        { workspaceId: id, baseRef: lookup },
        signal,
      ),
  });
  const mr =
      w && git.data?.remoteURLs.origin?.some((u) => u.includes("gitlab.com")),
    kind = mr ? "MR" : "PR";
  return (
    <Dialog
      open
      onOpenChange={(v) => {
        if (!v && !busy) close();
      }}
    >
      <DialogContent className="task-dialog">
        <DialogTitle>{msg("Create ")}{kind}</DialogTitle>
        <div className="task-branches">
          <label>{msg("Base")}<input value={base} onChange={(e) => setBase(e.target.value)} />
          </label>
          <label>{msg("Head")}<input readOnly value={git.data?.branch ?? ""} />
          </label>
        </div>
        {baseReview.data && (
          <span>{msg("Stack this ")}{kind}{msg(" above ")}{mr ? "!" : "#"}
            {baseReview.data.number} · {baseReview.data.title}
          </span>
        )}
        <button
          className="btn"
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
        </button>
        <label>{msg("Title")}<input value={title} onChange={(e) => name(e.target.value)} />
        </label>
        <button onClick={() => show(!preview)}>
          {preview ? msg("Edit description") : msg("Preview description")}
        </button>
        {preview ? (
          <Markdown>{body}</Markdown>
        ) : (
          <label>{msg("Description")}<textarea value={body} onChange={(e) => describe(e.target.value)} />
          </label>
        )}
        <label>
          <Checkbox
            checked={draft}
            onCheckedChange={(checked) => asDraft(checked === true)}
          />{" "}{msg("Draft")}</label>
        {error && <p role="alert">{error}</p>}
        <footer>
          <button
            className="btn primary"
            disabled={
              !git.data?.branch ||
              git.data.branch === base ||
              !base.trim() ||
              !title.trim() ||
              busy
            }
            onClick={() => void save()}
          >{msg("Push & Create ")}{kind}
          </button>
        </footer>
      </DialogContent>
    </Dialog>
  );
}
