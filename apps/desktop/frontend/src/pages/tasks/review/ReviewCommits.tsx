import { useCallback, useMemo, useState } from "react";
import { useInfiniteQuery } from "@tanstack/react-query";
import { ArrowLeft, ExternalLink } from "lucide-react";
import { api } from "../../../shared/api/client";
import { reportError } from "../../../shared/api/activity";
import { msg as en } from "../../../shared/i18n/english";
import { isoDate } from "../../../shared/lib/calendar";
import { Button } from "../../../shared/ui/button";
import { Hint } from "../../../shared/ui/Hint";
import { SkeletonRows } from "../../../shared/ui/skeleton";
import { browse, type Task } from "../data";
import { GitLabAvatar, PipelineStatus } from "../gitlab/GitLabBits";
import type { Pipeline } from "../gitlab/pipelines";
import type { AgentMaterial } from "../gitlab/ReviewAgent";
import { formatRelativeDate } from "../jira/helpers";
import type { ReviewRequest } from "../ReviewInbox";
import type { Thread } from "../ReviewDiscussion";
import { TaskCopyButton, TaskIconButton } from "../TaskMarkdown";
import { useEscapeBack } from "../use-escape-back";
import { commitStatus, type Commit } from "./commit-list";
import { ReviewChanges } from "./ReviewChanges";
import { LoadError } from "./LoadError";

const noThreads: Thread[] = [];

function person(commit: Commit, task: Task) {
  const name = commit.author || commit.login || en("Unknown");
  const match = Object.entries(task.participants ?? {}).filter(([user, profile]) =>
    user.toLowerCase() === (commit.login || name).toLowerCase() || profile.name === name);
  const login = match.length === 1 ? match[0][0] : commit.login || "";
  return { name, login, avatar: commit.avatarUrl || task.participants?.[login]?.avatarUrl };
}

function Byline({ name, date }: { name: string; date: string }) {
  return (
    <span className="review-commit-by">
      {name} {date ? <>{en("authored")} <Hint label={new Date(date).toLocaleString("en")}><time dateTime={date}>{formatRelativeDate(date, "en")}</time></Hint></> : null}
    </span>
  );
}

export function Commits({ request, task, runs, ask }: {
  request: ReviewRequest;
  task: Task;
  runs: readonly Pipeline[];
  ask: (material: AgentMaterial) => void;
}) {
  const [opened, open] = useState<Commit>();
  const query = useInfiniteQuery({
    queryKey: ["review-inbox", "commits", request, task.headSha, task.targetBranch],
    initialPageParam: 1,
    queryFn: ({ pageParam, signal }) =>
      api<{ commits: Commit[]; hasMore: boolean }>("hosted/inbox/commits", { ...request, commitPage: pageParam }, signal),
    getNextPageParam: (last, _, page) => (last.hasMore ? page + 1 : undefined),
    retry: false,
  });
  const days = useMemo(() => {
    const groups: { day: string; commits: Commit[] }[] = [];
    for (const commit of query.data?.pages.flatMap((page) => page.commits) ?? []) {
      const date = new Date(commit.date);
      const day = commit.date && Number.isFinite(date.getTime()) ? isoDate(date) : "";
      if (groups.at(-1)?.day === day) groups.at(-1)!.commits.push(commit);
      else groups.push({ day, commits: [commit] });
    }
    return groups;
  }, [query.data]);
  const back = useCallback(() => open(undefined), []);
  return (
    <>
      {opened && <CommitView commit={opened} task={task} request={request} runs={runs} back={back} ask={ask} />}
      <div className="review-scroll scrollbar-sleek" hidden={!!opened}>
        {query.isPending && <SkeletonRows rows={6} icon detail />}
        {query.error && <LoadError request={request} error={query.error} retry={() => void query.refetch()} />}
        {query.isSuccess && !days.length && <p>{en("No commits")}</p>}
        <div className="review-commits">
          {days.map(({ day, commits }) => (
            <section key={day + commits[0].sha}>
              {day && <h3>{new Date(day + "T12:00").toLocaleDateString("en", { month: "short", day: "numeric", year: "numeric" })}</h3>}
              <ol>
                {commits.map((commit) => {
                  const { name, login, avatar } = person(commit, task);
                  const status = commitStatus(runs, commit.sha);
                  return (
                    <li key={commit.sha}>
                      <GitLabAvatar user={login} name={name} url={task.url} avatar={avatar} />
                      <span className="min-w-0 flex-1">
                        <button type="button" className="review-commit-title" onClick={() => open(commit)}>
                          {commit.message.split("\n")[0] || commit.sha.slice(0, 8)}
                        </button>
                        <Byline name={name} date={commit.date} />
                      </span>
                      {status && <PipelineStatus status={status} compact />}
                      <span className="review-commit-sha">
                        <code>{commit.sha.slice(0, 8)}</code>
                        <TaskCopyButton text={commit.sha} />
                      </span>
                    </li>
                  );
                })}
              </ol>
            </section>
          ))}
        </div>
        {query.hasNextPage && (
          <Button size="xs" variant="outline" className="mx-auto mt-3 flex" disabled={query.isFetching} onClick={() => void query.fetchNextPage()}>
            {en("More commits")}
          </Button>
        )}
      </div>
    </>
  );
}

function CommitView({ commit, task, request, runs, back, ask }: {
  commit: Commit;
  task: Task;
  request: ReviewRequest;
  runs: readonly Pipeline[];
  back: () => void;
  ask: (material: AgentMaterial) => void;
}) {
  useEscapeBack(back, true);
  const [subject, ...rest] = commit.message.split("\n");
  const body = rest.join("\n").trim();
  const { name, login, avatar } = person(commit, task);
  const status = commitStatus(runs, commit.sha);
  return (
    <section className="review-commit" aria-label={en("Commit {{sha}}", { sha: commit.sha.slice(0, 8) })}>
      <header>
        <TaskIconButton label={en("Back to commits")} onClick={back}><ArrowLeft /></TaskIconButton>
        <GitLabAvatar user={login} name={name} url={task.url} avatar={avatar} />
        <span className="min-w-0 flex-1">
          <h3>{subject || commit.sha.slice(0, 8)}</h3>
          <Byline name={name} date={commit.date} />
        </span>
        {status && <PipelineStatus status={status} compact />}
        <span className="review-commit-sha">
          <code>{commit.sha.slice(0, 8)}</code>
          <TaskCopyButton text={commit.sha} />
        </span>
        <TaskIconButton
          label={en("Open commit in {{provider}}", { provider: request.provider })}
          disabled={!commit.url}
          onClick={() => void browse(commit.url).catch(reportError)}
        >
          <ExternalLink />
        </TaskIconButton>
        {body && <p className="scrollbar-sleek">{body}</p>}
      </header>
      <ReviewChanges key={commit.sha} commit={commit.sha} task={task} request={request} threads={noThreads} ask={ask} />
    </section>
  );
}
