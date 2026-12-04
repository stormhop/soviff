

export interface Automation {
  id: string;
  name: string;
  projectId: string;
  workspaceId: string;
  agent: string;
  model: string;
  permissionMode: string;
  prompt: string;
  trigger: string;
  time: string;
  timezone: string;
  weekday: number;
  precheck: string;
  precheckTimeoutSec: number;
  workspaceMode: string;
  sessionMode: string;
  missedRunGraceSec: number;
  timeoutSec: number;
  enabled: boolean;
  createdAt: string;
  updatedAt: string;
  nextRun: string;
  lastRun?: AutomationRun;
}
export interface AutomationRun {
  id: string;
  automationId: string;
  workspaceId: string;
  threadId: string;
  status: string;
  reason: string;
  manual: boolean;
  scheduledAt: string;
  startedAt: string;
  endedAt: string;
  costUSD: number;
  costKnown: boolean;
}
