import { useState } from "react";
import { useWorkspacesStore } from "../../entities/workspace/model/workspaces-store";
import { Dialog, DialogContent, DialogTitle } from "../../shared/ui/dialog";
import { findIssueWorkspaces } from "./jira/helpers";
import { useIssueChats } from "./jira/issue-data";
import { openJiraIssue } from "./jira/jira-target";
import { JiraIssuePanel } from "./jira/JiraIssuePanel";
import { useJiraMove } from "./jira/JiraMove";
import { JiraStartChat } from "./jira/JiraStartChat";
import { JiraWorkDialog, type WorkEntry } from "./jira/JiraWorkDialog";
import type { JiraIssue } from "./jira/types";

export function LinkedJiraIssue({ issueKey, siteId, close }: { issueKey: string; siteId: string; close: () => void }) {
  const workspaces = useWorkspacesStore((state) => state.byId);
  const chatsFor = useIssueChats();
  const move = useJiraMove();
  const [chat, setChat] = useState<JiraIssue | null>(null);
  const [entry, setEntry] = useState<WorkEntry | null>(null);
  const target = { key: issueKey, siteId };
  return (
    <Dialog open onOpenChange={(open) => { if (!open) close(); }}>
      <DialogContent className="flex h-[86vh] flex-col overflow-hidden p-0 sm:max-w-2xl" showCloseButton={false} aria-describedby={undefined}>
        <DialogTitle className="sr-only">{issueKey}</DialogTitle>
        <div className="linked-jira min-h-0 flex-1">
          <JiraIssuePanel
            target={target}
            chats={chatsFor(target)}
            reviews={findIssueWorkspaces({ key: issueKey, url: "" }, Object.values(workspaces)).filter((workspace) => workspace.review?.url)}
            move={move}
            actions={{
              select: () => undefined,
              open: (issue) => {
                close();
                openJiraIssue({ key: issue.key, siteId });
              },
              chat: setChat,
              log: (issue) => setEntry({ key: issue.key, title: issue.title }),
            }}
            onEntry={setEntry}
            onClose={close}
          />
        </div>
        {move.dialog}
        {chat && <JiraStartChat issue={chat} onClose={() => setChat(null)} />}
        {entry && <JiraWorkDialog siteId={siteId} entry={entry} onClose={() => setEntry(null)} />}
      </DialogContent>
    </Dialog>
  );
}
