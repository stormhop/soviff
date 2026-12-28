import { useContext, useState } from "react";
import { msg } from "../../shared/i18n/use-translate";
import { TaskSpace, useTaskWorkspaces } from "./use-task-workspaces";
import { Dialog, DialogContent, DialogTitle } from "../../shared/ui/dialog";
import { findIssueWorkspaces } from "./jira/helpers";
import { useIssueChats } from "./jira/issue-data";
import { openJiraIssue } from "./jira/jira-target";
import type { JiraIssueActions } from "./jira/JiraBoard";
import { JiraIssuePage } from "./jira/JiraIssuePage";
import { JiraIssuePanel } from "./jira/JiraIssuePanel";
import { useJiraMove } from "./jira/JiraMove";
import { JiraStartChat } from "./jira/JiraStartChat";
import { JiraWorkDialog, type WorkEntry } from "./jira/JiraWorkDialog";
import type { JiraIssue } from "./jira/types";

export function LinkedJiraIssue({
  issueKey,
  siteId,
  close,
}: {
  issueKey: string;
  siteId: string;
  close: () => void;
}) {
  const workspaces = useTaskWorkspaces();
  const previewSpace = useContext(TaskSpace);
  const chatsFor = useIssueChats();
  const move = useJiraMove();
  const [chat, setChat] = useState<JiraIssue | null>(null);
  const [entry, setEntry] = useState<WorkEntry | null>(null);
  const [parents, setParents] = useState<string[]>([]);
  const target = { key: parents.at(-1) ?? issueKey, siteId };
  const actions: JiraIssueActions = {
    select: () => undefined,
    open: (issue) => {
      if (previewSpace) setParents((list) => [...list, issue.key]);
      else {
        close();
        openJiraIssue({ key: issue.key, siteId });
      }
    },
    chat: setChat,
    log: (issue) => setEntry({ key: issue.key, title: issue.title }),
  };
  const props = {
    target,
    move,
    actions,
    chats: chatsFor(target),
    reviews: findIssueWorkspaces({ key: target.key, url: "" }, workspaces).filter(
      (workspace) => workspace.review?.url,
    ),
  };
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) close();
      }}
    >
      <DialogContent
        className={
          previewSpace
            ? "flex h-[90vh] flex-col overflow-hidden p-0 sm:max-w-[min(1200px,94vw)]"
            : "flex h-[86vh] flex-col overflow-hidden p-0 sm:max-w-2xl"
        }
        showCloseButton={!!previewSpace}
        aria-describedby={undefined}
      >
        <DialogTitle className="sr-only">{target.key}</DialogTitle>
        {previewSpace ? (
          <JiraIssuePage
            key={target.key}
            {...props}
            backLabel={parents.length ? (parents.at(-2) ?? issueKey) : msg("Inbox")}
            onBack={() => (parents.length ? setParents((list) => list.slice(0, -1)) : close())}
          />
        ) : (
          <div className="linked-jira min-h-0 flex-1">
            <JiraIssuePanel {...props} onEntry={setEntry} onClose={close} />
          </div>
        )}
        {move.dialog}
        {chat && <JiraStartChat issue={chat} onOpen={close} onClose={() => setChat(null)} />}
        {entry && <JiraWorkDialog siteId={siteId} entry={entry} onClose={() => setEntry(null)} />}
      </DialogContent>
    </Dialog>
  );
}
