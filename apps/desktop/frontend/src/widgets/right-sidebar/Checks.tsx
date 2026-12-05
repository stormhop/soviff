import { msg } from "../../shared/i18n/use-translate";
import { RefreshIcon, useRefresh } from "@/components/ui/refresh-icon";
import { useShallow } from "zustand/react/shallow";
import { useThreadsStore } from "../../entities/session/model/threads-store";
import { useRouterStore } from "../../shared/router/hash-router";
import { api } from "../../shared/api/client";
import { Button } from "../../shared/ui/button";
import { Input } from "../../shared/ui/input";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "../../shared/ui/dialog";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "../../shared/ui/select";
import { useState, type ReactNode } from "react";
import {
  CheckCircle2,
  Circle,
  GitPullRequest, Ellipsis, ListChecks,
  Sparkles,
  XCircle,
} from "lucide-react";
import { openSettingsScreen } from "../../entities/workspace/model/workspace-actions";

type Check = {
  id: string;
  name: string;
  status: "passed" | "failed" | "pending";
  run?: string;
  url?: string;
  duration?: string;
  log?: string;
};
type Comment = {
  id: string;
  path: string;
  commentId?: string;
  context: string;
  text: string;
  reactions: string[];
};
type Review = {
  number: number;
  state: "Draft" | "Open" | "Merged" | "Closed";
  title: string;
  reviewers: string[];
  approvals: number;
  checks: Check[];
  comments: Comment[];
};
export type CheckActions = {
  setLink?: (number: number) => Promise<void>;
  open: () => void;
  log?: (check: Check) => Promise<string>;
  link?: () => void;
  unlink?: () => void;
  refresh: () => void;
  details: (check: Check) => void;

  reply: (comment: Comment, text: string) => void;
  resolve: (comment: Comment) => void;
  react: (comment: Comment, reaction: string) => void;
};
export type ChecksProps = {
  workspaceId: string;
  onDefaultBranch?: boolean;
  connection?: {
    review?: Review;
    error?: string;
    loading?: boolean;
    actions: CheckActions;
    createLabel: string;
    create: () => void;
  };
};
export function Checks({ connection, workspaceId, onDefaultBranch }: ChecksProps) {
  const { refresh, refreshing } = useRefresh(() => connection?.actions.refresh());
  const [menu, setMenu] = useState(false),
    [reply, setReply] = useState<Record<string, string>>({});
  const [expanded, expand] = useState("");
  const [busy, setBusy] = useState(false),
    [error, fail] = useState("");
  const [logs, setLogs] = useState<Record<string, string>>({});
  const chats = useThreadsStore(
    useShallow((s) =>
      Object.values(s.threadsById).filter(
        (t) => t.workspaceId === workspaceId && !t.archived,
      ),
    ),
  );
  const [action, setAction] = useState<"checks" | "comments" | null>(null);
  const [chat, setChat] = useState("new");

  function openAction(which: "checks" | "comments") {
    setChat("new");
    fail("");
    setAction(which);
  }

  async function sendToChat() {
    if (!action || !connection?.review || busy) return;
    const { review, actions } = connection;
    setBusy(true);
    fail("");
    try {
      let prompt: string;
      if (action === "checks") {
        const logs = await Promise.all(review.checks.filter(c => c.status === "failed").map(async c => {
          const log = actions.log ? await actions.log(c) : c.log;
          return c.name + "\n" + (log ?? "");
        }));
        prompt = "Fix these failed checks.\n" + logs.join("\n");
      } else {
        const comments = review.comments.map(c => [c.path, c.context, c.text].join("\n"));
        prompt = "Address these unresolved review comments.\n" + comments.join("\n");
      }
      const threadId = await api<string>("git/agent-action", {
        ...(connection?.actions.log
          ? {
              attachments: [
                {
                  kind: "review_comments",
                  label: msg("Review context"),
                  content: new TextDecoder().decode(
                    new TextEncoder().encode(prompt).slice(-63996),
                  ),
                },
              ],
            }
          : {}),
        ...(chat !== "new" ? { threadId: chat } : {}),
        workspaceId,
        action: "fix",
        prompt: connection?.actions.log
          ? prompt.split("\n")[0]
          : new TextDecoder().decode(
              new TextEncoder().encode(prompt).slice(0, 60000),
            ),
      });
      setAction(null);
      if (connection?.actions.log && threadId)
        useRouterStore.getState().navigate({
          screen: "workspaces",
          workspaceId,
          tabId: "chat:" + threadId,
          threadId,
        });
    } catch (e) {
      fail(String(e));
    } finally {
      setBusy(false);
    }
  }
  const [linking, link] = useState(false),
    [number, numberValue] = useState("");
  const linkForm = linking && (
    <form
      className="mt-3 flex flex-col gap-2 rounded-md border border-border bg-card/50 p-2.5"
      onSubmit={async (e) => {
        e.preventDefault();
        try {
          await connection?.actions.setLink?.(Number(number));
          link(false);
          numberValue("");
        } catch (err) {
          fail(String(err));
        }
      }}
    >
      <label className="text-[11px] font-medium text-muted-foreground" htmlFor="checks-link-number">
        {connection?.createLabel === "Create MR" ? msg("Merge request number") : msg("Pull request number")}
      </label>
      <div className="flex items-center gap-1.5">
        <Input
          id="checks-link-number"
          type="number"
          min="1"
          required
          placeholder="#123"
          className="h-7 flex-1 text-xs"
          value={number}
          onChange={(e) => numberValue(e.target.value)}
        />
        <Button type="submit" size="xs">{msg("Link")}</Button>
        <Button type="button" size="xs" variant="ghost" onClick={() => link(false)}>{msg("Cancel")}</Button>
      </div>
    </form>
  );
  const reviewLabel = connection?.createLabel === "Create MR" ? "merge request" : "pull request";
  const empty = (title: string, description: string, buttons?: ReactNode, extra?: ReactNode) => (
    <div className="px-4 py-6">
      <div className="text-sm font-medium text-foreground">{title}</div>
      <div className="mt-1 text-xs text-muted-foreground">{description}</div>
      {buttons && <div className="mt-3 flex flex-wrap gap-2">{buttons}</div>}
      {extra}
    </div>
  );
  if (onDefaultBranch && !connection?.review)
    return empty(
      msg("You're on the default branch"),
      msg("Switch to a feature branch before creating a {{review}}.", { review: reviewLabel }),
    );
  if (!connection)
    return empty(
      msg("No hosting connected"),
      msg("Connect GitHub or GitLab to see checks and reviews for this branch."),
      <Button size="xs" variant="outline" onClick={() => openSettingsScreen("integrations")}>{msg("Connect GitHub in Settings")}</Button>,
    );
  const { review, actions } = connection;
  if (!review && (connection.error || connection.loading))
    return connection.error
      ? empty(
          msg("Could not load {{review}}", { review: reviewLabel }),
          connection.error,
          <Button size="xs" variant="outline" aria-busy={refreshing} disabled={refreshing} onClick={() => void refresh()}>{msg("Retry")}</Button>,
        )
      : empty(msg("Checking {{review}} status", { review: reviewLabel }), msg("Looking for a {{review}} on this branch.", { review: reviewLabel }));
  if (!review)
    return empty(
      msg("No {{review}} found", { review: reviewLabel }),
      msg("Create a {{review}} to start checks and review.", { review: reviewLabel }),
      <>
        <Button size="xs" onClick={connection.create}>
          <GitPullRequest className="size-3.5" /> {msg(connection.createLabel)}
        </Button>
        <Button size="xs" variant="outline" aria-busy={refreshing} disabled={refreshing} onClick={() => void refresh()}>
          <RefreshIcon busy={refreshing} />{msg(" Refresh")}</Button>
        {connection.actions.setLink && (
          <Button size="xs" variant="outline" onClick={() => link(!linking)}>{msg("Link review")}</Button>
        )}
      </>,
      <>
        {linkForm}
        {error && <p role="alert">{error}</p>}
      </>,
    );
  const failures = review.checks.filter((c) => c.status === "failed"),
    passed = review.checks.filter((c) => c.status === "passed").length;
  return (
    <div className="rs-scroll">
      <div className="flex items-center gap-2 border-b border-border px-3 py-2">
        <GitPullRequest className="size-4 shrink-0 text-muted-foreground" />
        <button className="rounded px-0.5 text-xs font-semibold underline decoration-border underline-offset-2 hover:decoration-foreground" aria-label={msg("Open hosted review")} onClick={actions.open}>
          {connection.createLabel === "Create MR" ? "!" : "#"}{review.number}
        </button>
        <span className="rounded border border-border px-1.5 py-0.5 text-[9px] font-semibold uppercase tracking-wider">{msg(review.state)}</span>
        <div className="flex-1"/>
        <button aria-label={msg("Refresh checks")} className="rs-icon" aria-busy={refreshing} disabled={refreshing} onClick={() => void refresh()}><RefreshIcon busy={refreshing} /></button>
        <button aria-label={msg("Review actions")} className="rs-icon" onClick={() => setMenu(!menu)}><Ellipsis/></button>
      </div>
      {error && !action && <p role="alert">{error}</p>}
      {connection.error && <p role="alert">{connection.error}</p>}
      {menu && (
        <div className="rs-menu">
          {actions.setLink && (
            <>
              <button onClick={() => link(!linking)}>{msg("Link another review")}</button>
              <button
                onClick={() =>
                  void actions.setLink!(-1).catch((e) => fail(String(e)))
                }
              >
                {msg("Unlink")}
              </button>
            </>
          )}
          {linkForm}
          {actions.link && (
            <button onClick={actions.link}>{msg("Link another PR")}</button>
          )}
          {actions.unlink && <button onClick={actions.unlink}>{msg("Unlink")}</button>}
          <button aria-busy={refreshing} disabled={refreshing} onClick={() => void refresh()}>
            <RefreshIcon busy={refreshing} />{msg("Refresh")}</button>
        </div>
      )}
      <div className="rs-compose">
        <strong>{review.title}</strong>
        <span>
          {review.reviewers.join(", ")} · {review.approvals}{msg(" approvals")}</span>
      </div>
      {failures.length > 0 && (
        <div className="border-b border-border px-3 py-2">
          <div className="flex min-w-0 items-center gap-2">
            <XCircle className="size-3.5 shrink-0 text-rose-500" />
            <div className="min-w-0 flex-1">
              <div className="truncate text-[11px] font-medium text-foreground">
                {failures.length}{msg(" failing ")}{failures.length === 1 ? msg("check") : msg("checks")}
              </div>
              <div className="truncate text-[10px] text-muted-foreground">{msg("Inspect details or start an AI fix pass.")}</div>
            </div>
            <Button variant="outline" size="xs" onClick={() => openAction("checks")}>
              <Sparkles className="size-3" />{msg(" Fix")}</Button>
          </div>
        </div>
      )}
      <header>
        <b>{msg("Checks · ")}{passed}/{review.checks.length}</b>
      </header>
      {review.checks.map((c) => (
        <div key={c.id}>
          <button
            className="flex w-full min-w-0 items-center gap-2 border-b border-border px-3 py-1.5 text-left transition-colors hover:bg-accent/40"
            aria-expanded={expanded === c.id}
            onClick={() => {
              expand(expanded === c.id ? "" : c.id);
              actions.details(c);
              if (actions.log && expanded !== c.id)
                void actions
                  .log(c)
                  .then((log) => setLogs((s) => ({ ...s, [c.id]: log })))
                  .catch((e) => fail(String(e)));
            }}
          >
            {c.status === "passed" ? (
              <CheckCircle2 className="size-3.5 text-emerald-500" />
            ) : c.status === "failed" ? (
              <XCircle className="size-3.5 text-rose-500" />
            ) : (
              <Circle className="size-3.5 text-amber-500" />
            )}
            <span className="min-w-0 flex-1 truncate text-xs text-foreground">{c.name}</span>
            <small>{c.duration}</small>
          </button>
          {expanded === c.id && (
            <pre className="rs-check-log">{logs[c.id] ?? c.log}</pre>
          )}
        </div>
      ))}
      <header>
        <b>{msg("Unresolved comments · ")}{review.comments.length}</b>
      </header>
      {review.comments.length > 0 && (
        <button
          disabled={busy}
          className="mx-3"
          onClick={() => openAction("comments")}
        >{msg("Resolve ")}{review.comments.length}{msg(" Comments With AI")}</button>
      )}
      {review.comments.map((c) => (
        <section className="rs-compose" key={c.id}>
          <b>{c.path}</b>
          <pre>{c.context}</pre>
          <span>{c.text}</span>
          <div>
            {[...new Set([...c.reactions, "👍"])].map((r) => (
              <button key={r} onClick={() => actions.react(c, r)}>
                {r}
              </button>
            ))}
          </div>
          <input
            aria-label={msg("Reply")}
            value={reply[c.id] ?? ""}
            onChange={(e) => setReply({ ...reply, [c.id]: e.target.value })}
          />
          <button
            disabled={!reply[c.id]?.trim()}
            onClick={() => actions.reply(c, reply[c.id])}
          >
            {msg("Reply")}
          </button>
          <button onClick={() => actions.resolve(c)}>{msg("Resolve")}</button>
        </section>
      ))}
      <Dialog open={action !== null} onOpenChange={(open) => { if (!open && !busy) setAction(null); }}>
        <DialogContent className="flex max-h-[min(82vh,42rem)] min-w-0 flex-col overflow-hidden sm:max-w-2xl">
          <DialogHeader className="shrink-0">
            <DialogTitle className="text-sm">{action === "checks" ? msg("Fix With AI") : msg("Resolve comments")}</DialogTitle>
            <DialogDescription className="text-xs">
              {action === "checks" ? msg("Send failed check logs to a chat.") : msg("Send unresolved review comments to a chat.")}
            </DialogDescription>
          </DialogHeader>
          <div className="grid grid-cols-[5.5rem_1fr] items-center gap-2">
            <span className="text-xs text-muted-foreground">{msg("Send to chat")}</span>
            <Select value={chat} onValueChange={setChat} disabled={busy}>
              <SelectTrigger aria-label={msg("Send to chat")} size="sm" className="h-8 w-full text-xs"><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="new">{msg("New chat")}</SelectItem>
                {chats.map((t) => <SelectItem value={t.id} key={t.id}>{t.title}</SelectItem>)}
              </SelectContent>
            </Select>
          </div>
          {error && <p role="alert">{error}</p>}
          <DialogFooter className="flex-wrap gap-2 sm:justify-end">
            <Button variant="secondary" size="sm" disabled={busy} onClick={() => setAction(null)}>{msg("Cancel")}</Button>
            <Button size="sm" disabled={busy} onClick={() => void sendToChat()}><Sparkles className="size-4" />{msg("Send to chat")}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
