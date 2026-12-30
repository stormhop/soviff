import { Download, Sparkles, TriangleAlert } from "lucide-react";
import { msg } from "../../../shared/i18n/english";
import { relativeTime } from "../../../shared/lib/relative-time";
import { Button } from "../../../shared/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuTrigger,
} from "../../../shared/ui/dropdown-menu";
import { Hint } from "../../../shared/ui/Hint";
import { browse } from "../data";
import { PipelineStatus, runStatus } from "./GitLabBits";
import { fileSize, type CardPipeline } from "./merge-card";
import type { AgentMaterial } from "./ReviewAgent";
import { reviewWords } from "./words";

export function PipelineCard({ pipeline, status, show, ask }: { pipeline: CardPipeline; status?: string; show: () => void; ask: (material: AgentMaterial) => void }) {
  const words = reviewWords("GitLab");
  const failed = runStatus(status || pipeline.status).tone === "failed";
  const age = pipeline.updatedAt && relativeTime(pipeline.updatedAt, Date.now(), "en");
  return (
    <div className="gl-summary-row gl-pipeline-card">
      <PipelineStatus compact status={status || pipeline.status} />
      <div className="gl-pipeline-text">
        <button type="button" className="gl-pipeline-title" onClick={show}>
          <b>{words.runNumber(String(pipeline.id))}</b>
          <span>{runStatus(status || pipeline.status).label.toLowerCase()}</span>
        </button>
        <span className="gl-pipeline-source">
          <code>{pipeline.sha.slice(0, 8)}</code>
          <code>{pipeline.ref}</code>
          {age && <span>{age}</span>}
        </span>
      </div>
      {!!pipeline.stages.length && (
        <span className="gl-stage-line" role="group" aria-label={msg("Stages")}>
          {pipeline.stages.map((stage) => {
            const optional = stage.status === "warning";
            const state = optional ? msg("Passed with warnings") : runStatus(stage.status).label;
            return (
              <Hint key={stage.name} label={`${stage.name}: ${state}`}>
                <button type="button" aria-label={`${stage.name}: ${state}`} data-stage={stage.name} onClick={show}>
                  <PipelineStatusIcon status={optional ? "failed" : stage.status} optional={optional} />
                </button>
              </Hint>
            );
          })}
        </span>
      )}
      {failed && (
        <Button
          size="xs"
          variant="ghost-muted"
          onClick={() => ask({
            label: words.runNumber(String(pipeline.id)),
            context: [words.runNumber(String(pipeline.id)), pipeline.webUrl, pipeline.sha, ...pipeline.stages.map((stage) => stage.name + ": " + stage.status)].join("\n"),
            prompt: msg("Find out why this pipeline failed and suggest a fix."),
          })}
        >
          <Sparkles />
          {msg("Fix with agent")}
        </Button>
      )}
      {!!pipeline.artifacts.length && (
        <DropdownMenu>
          <Hint label={msg("Download artifacts")}>
            <DropdownMenuTrigger asChild>
              <Button size="icon-sm" variant="outline" aria-label={msg("Download artifacts")}>
                <Download />
              </Button>
            </DropdownMenuTrigger>
          </Hint>
          <DropdownMenuContent align="end">
            <DropdownMenuLabel>{msg("Download artifacts")}</DropdownMenuLabel>
            {pipeline.artifacts.map((artifact) => (
              <DropdownMenuItem key={artifact.url} onSelect={() => void browse(artifact.url)}>
                {artifact.job}
                <span className="ml-auto pl-4 text-xs text-muted-foreground tabular-nums">{fileSize(artifact.size)}</span>
              </DropdownMenuItem>
            ))}
          </DropdownMenuContent>
        </DropdownMenu>
      )}
    </div>
  );
}

function PipelineStatusIcon({ status, optional }: { status: string; optional: boolean }) {
  const { Icon, tone } = runStatus(status);
  return (
    <span className="gl-state gl-icon" data-tone={optional ? "warning" : tone}>
      {optional ? <TriangleAlert aria-hidden="true" /> : <Icon aria-hidden="true" />}
    </span>
  );
}
