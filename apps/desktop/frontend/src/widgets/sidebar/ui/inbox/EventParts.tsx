import {
  ArrowRight,
  AtSign,
  CircleCheck,
  CircleHelp,
  CircleX,
  GitMerge,
  GitPullRequest,
  MessageSquareText,
  UserRoundCheck,
} from "lucide-react";
import type { Activity } from "../../../../shared/api/activity";
import { providerDisplayName, type Provider } from "../../../../entities/provider/model/types";
import { providerName } from "../../../../pages/settings/ui/stats/usage-summary";
import { queryClient, queryKeys } from "../../../../shared/api/query-client";
import { AgentIcon } from "../../../../shared/ui/agent-icon";
import { serviceIcons } from "../../../../features/spaces/connections";
import { msg } from "../../../../shared/i18n/use-translate";
import { serviceAction } from "../../../../pages/activity/events";

const activityIcons = {
  "service.assigned": UserRoundCheck,
  "service.comment": MessageSquareText,
  "service.review": GitPullRequest,
  "service.merged": GitMerge,
  "service.checks.failed": CircleX,
  "service.conflict": CircleX,
  "service.mention": AtSign,
  "service.status": ArrowRight,
  failed: CircleX,
  question: CircleHelp,
  approval: CircleHelp,
} as const;

export function eventAgent(item: Activity) {
  if (!item.provider) return msg("Agent");
  const agent = queryClient.getQueryData<Provider[]>(queryKeys.providers())?.find(({ id }) => id === item.provider);
  return agent ? providerDisplayName(agent.name) : providerName(item.provider);
}

export function statusParts(item: Activity) {
  if (item.service !== "Jira" || item.kind !== "service.status") return;
  const [from, to, ...rest] = item.body.split(" → ");
  if (!rest.length && from?.trim() && to?.trim()) return { from, to };
}

export function Transition({ item }: { item: Activity }) {
  const parts = statusParts(item);
  if (!parts) return null;
  return (
    <span className="inbox-status-transition" aria-label={item.body}>
      <span>{parts.from}</span>
      <ArrowRight aria-hidden="true" />
      <strong data-final={/^(closed|done|resolved|закрыт[ао]?|готов[оа]?)$/i.test(parts.to) || undefined}>
        {parts.to}
      </strong>
    </span>
  );
}

export function EventBrand({ item, boxed = false }: { item: Activity; boxed?: boolean }) {
  const ServiceIcon = item.service && serviceIcons[item.service];
  return (
    <span
      className={"inbox-brand" + (boxed ? " inbox-brand-boxed" : "")}
      data-inbox-source={item.service || item.provider || "agent"}
      aria-hidden="true"
    >
      {ServiceIcon ? (
        <ServiceIcon />
      ) : item.threadId ? (
        <AgentIcon agent={item.provider || "Agent"} />
      ) : (
        <CircleCheck />
      )}
    </span>
  );
}

export function eventSummary(item: Activity): string {
  if (item.service) return serviceAction(item, false);
  if (item.resolvedAt) return msg("Done");
  if (item.kind === "question" || item.kind === "approval") return msg("Needs you");
  if (item.kind.includes("failed")) return msg("Failed");
  if (item.kind === "completed") return msg("Agent finished");
  return msg("Activity");
}

export function eventGlyph(kind: string) {
  return activityIcons[kind as keyof typeof activityIcons] ?? CircleCheck;
}
