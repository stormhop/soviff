import type { Worker } from "../../../shared/api/orchestration";
import { useThreadsStore } from "../../../entities/session/model/threads-store";
import { cn } from "../../../shared/lib/utils";
import { MarkdownContent } from "../transcript/MarkdownContent";
import { msg } from "../../../shared/i18n/use-translate";

export function WorkerText({ worker, text, className }: { worker: Worker; text: string; className?: string }) {
  const loaded = useThreadsStore((s) => !!s.threadsById[worker.threadId]);
  return (
    <div
      data-chat-thread={loaded ? worker.threadId : worker.coordinator}
      className={cn("worker-report select-text", className)}
    >
      <MarkdownContent text={text} />
    </div>
  );
}

export function WorkerReport({ worker, className }: { worker: Worker; className?: string }) {
  if (worker.result) return <WorkerText worker={worker} text={worker.result} className={className} />;
  if (!worker.reason) return null;
  return (
    <p className={cn("worker-report select-text whitespace-pre-wrap break-words", className)}>
      {msg(worker.reason)}
    </p>
  );
}
