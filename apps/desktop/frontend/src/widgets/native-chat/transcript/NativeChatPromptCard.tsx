import { msg } from "../../../shared/i18n/use-translate";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  FileText,
  MessageSquare,
  Pencil,
  ShieldQuestion,
  X,
} from "lucide-react";
import type {
  Approval,
  ApprovalOption,
  QuestionAnswer,
  StructuredQuestion,
} from "../../../entities/session/model/types";
import { Button } from "../../../shared/ui/button";
import { Hint } from "../../../shared/ui/Hint";
import { ButtonKeyHint } from "../../../shared/ui/ButtonKeyHint";
import { MarkdownContent } from "./MarkdownContent";
import { markdownPreview } from "./lib/markdown-preview";
import { NativeChatQuestionOption } from "./NativeChatQuestionOption";
import { NativeChatQuestionConfirmButton } from "./NativeChatQuestionConfirmButton";
import { useSubagentPanelStore } from "../model/subagent-panel-store";

export type PromptRespondArgs = {
  id: string;
  decision: string;
  feedback?: string;
  answers?: QuestionAnswer[];
};

function normalizeQuestions(approval: Approval): StructuredQuestion[] {
  if (approval.questions && approval.questions.length > 0) {
    return approval.questions;
  }
  const opts: ApprovalOption[] = (approval.options || []).map((label, i) => ({
    id: label || `opt-${i}`,
    label,
  }));
  return [
    {
      id: "q-0",
      question: approval.summary,
      options: opts,
      freeText: true,
      placeholder: msg("Type your answer"),
    },
  ];
}

const QUIET_OPTION =
  "h-6 rounded-md px-2.5 text-xs font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:pointer-events-none disabled:opacity-50";

export function NativeChatPromptCard({
  approvals,
  focused,
  collapsed,
  onToggleCollapse,
  respond,
  onCancel,
}: {
  approvals: Approval[];
  focused: boolean;
  collapsed: boolean;
  onToggleCollapse: (next: boolean) => void;
  respond: (args: PromptRespondArgs) => Promise<void>;
  onCancel: (id: string) => Promise<void>;
}) {
  const openSubagent = useSubagentPanelStore((s) => s.openSubagent);
  const [activeIdx, setActiveIdx] = useState(0);
  const safeIdx = Math.min(activeIdx, Math.max(0, approvals.length - 1));
  const approval = approvals[safeIdx];

  const [stepIdx, setStepIdx] = useState(0);
  const [selectedByQ, setSelectedByQ] = useState<Record<string, string[]>>({});
  const [otherByQ, setOtherByQ] = useState<Record<string, string>>({});
  const [showDetails, setShowDetails] = useState(false);
  const [sending, setSending] = useState(false);
  const submitting = useRef(false);
  const autoAdvanceTimer = useRef<number | undefined>(undefined);
  const otherRef = useRef<HTMLTextAreaElement>(null);
  const optionsContainerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    setStepIdx(0);
    setSelectedByQ({});
    setOtherByQ({});
    setShowDetails(false);
    window.clearTimeout(autoAdvanceTimer.current);
  }, [approval?.id]);

  useEffect(() => () => window.clearTimeout(autoAdvanceTimer.current), []);

  const isQuestion = approval?.kind === "question";
  const isPlan = approval?.kind === "plan" || approval?.subject?.kind === "plan";
  const questions = useMemo(
    () => (approval && isQuestion ? normalizeQuestions(approval) : []),
    [approval, isQuestion],
  );
  const currentQ = questions[Math.min(stepIdx, Math.max(0, questions.length - 1))];
  const currentSelected = currentQ ? selectedByQ[currentQ.id] || [] : [];
  const currentOther = currentQ ? otherByQ[currentQ.id] || "" : "";

  const isStepAnswered = useCallback(
    (q: StructuredQuestion) =>
      (selectedByQ[q.id]?.length || 0) > 0 || Boolean((otherByQ[q.id] || "").trim()),
    [selectedByQ, otherByQ],
  );

  const currentAnswered = currentQ ? isStepAnswered(currentQ) : false;
  const allAnswered = questions.length > 0 && questions.every(isStepAnswered);
  const isLastStep = stepIdx >= questions.length - 1;

  const buildAnswers = useCallback(
    (overrideQ?: string, overrideOptIds?: string[], overrideOther?: string): QuestionAnswer[] =>
      questions.map((q) => ({
        questionId: q.id,
        optionIds: q.id === overrideQ && overrideOptIds !== undefined ? overrideOptIds : selectedByQ[q.id] || [],
        other:
          q.id === overrideQ && overrideOther !== undefined
            ? overrideOther.trim()
            : (otherByQ[q.id] || "").trim(),
      })),
    [questions, selectedByQ, otherByQ],
  );

  const submitPrompt = useCallback(
    async (args: PromptRespondArgs) => {
      if (submitting.current) return;
      window.clearTimeout(autoAdvanceTimer.current);
      submitting.current = true;
      setSending(true);
      try {
        await respond(args);
      } finally {
        submitting.current = false;
        setSending(false);
      }
    },
    [respond],
  );

  const submitQuestionAnswers = useCallback(
    async (overrideQ?: string, overrideOptIds?: string[], overrideOther?: string) => {
      if (!approval) return;
      const answers = buildAnswers(overrideQ, overrideOptIds, overrideOther);
      const hasMulti = approval.questions && approval.questions.length > 0;
      if (hasMulti) {
        await submitPrompt({ id: approval.id, decision: "answer", answers });
        return;
      }
      const first = answers[0];
      const optLabel =
        questions[0]?.options?.find((o) => first?.optionIds?.includes(o.id))?.label ||
        first?.other ||
        "";
      if (!optLabel) return;
      await submitPrompt({ id: approval.id, decision: "answer:" + optLabel, answers });
    },
    [approval, buildAnswers, questions, submitPrompt],
  );

  const handleOptionSelect = useCallback(
    (q: StructuredQuestion, opt: ApprovalOption) => {
      window.clearTimeout(autoAdvanceTimer.current);
      if (q.multiSelect) {
        setSelectedByQ((prev) => {
          const cur = prev[q.id] || [];
          const next = cur.includes(opt.id) ? cur.filter((id) => id !== opt.id) : [...cur, opt.id];
          return { ...prev, [q.id]: next };
        });
        return;
      }
      setSelectedByQ((prev) => ({ ...prev, [q.id]: [opt.id] }));
      setOtherByQ((prev) => ({ ...prev, [q.id]: "" }));
      if (!opt.preview && stepIdx < questions.length - 1) {
        autoAdvanceTimer.current = window.setTimeout(() => {
          setStepIdx((i) => Math.min(questions.length - 1, i + 1));
        }, 200);
      }
    },
    [stepIdx, questions.length, submitQuestionAnswers],
  );

  const handleConfirmStep = useCallback(() => {
    if (!currentQ || !approval) return;
    if (!isLastStep) {
      setStepIdx((i) => Math.min(questions.length - 1, i + 1));
      return;
    }
    if (allAnswered || currentAnswered) {
      void submitQuestionAnswers();
    }
  }, [currentQ, approval, isLastStep, questions.length, allAnswered, currentAnswered, submitQuestionAnswers]);

  const handleCancelPrompt = useCallback(async () => {
    if (!approval || submitting.current) return;
    window.clearTimeout(autoAdvanceTimer.current);
    submitting.current = true;
    setSending(true);
    try {
      await onCancel(approval.id);
    } finally {
      submitting.current = false;
      setSending(false);
    }
  }, [approval, onCancel]);

  useEffect(() => {
    if (!focused || collapsed || !approval) return;
    function handleKey(e: KeyboardEvent) {
      const target = e.target as HTMLElement;
      if (
        e.defaultPrevented ||
        e.repeat ||
        e.isComposing ||
        e.metaKey ||
        e.ctrlKey ||
        e.altKey ||
        e.shiftKey ||
        document.querySelector('[role=dialog], [role=alertdialog], [data-state=open][role=menu]')
      ) {
        return;
      }
      const inInput = Boolean(target.closest("input, textarea, [contenteditable=true]"));
      if (e.key === "Escape") {
        e.preventDefault();
        onToggleCollapse(true);
        return;
      }
      if (inInput) return;

      if (isQuestion && currentQ) {
        const opts = currentQ.options || [];
        if (/^[1-9]$/.test(e.key)) {
          const opt = opts[Number(e.key) - 1];
          if (opt) {
            e.preventDefault();
            handleOptionSelect(currentQ, opt);
          }
          return;
        }
        if (e.key === "ArrowLeft" && questions.length > 1 && stepIdx > 0) {
          e.preventDefault();
          setStepIdx((i) => Math.max(0, i - 1));
          return;
        }
        if (e.key === "ArrowRight" && questions.length > 1 && stepIdx < questions.length - 1) {
          e.preventDefault();
          setStepIdx((i) => Math.min(questions.length - 1, i + 1));
          return;
        }
        if (e.key === "ArrowDown" || e.key === "ArrowUp") {
          const buttons = Array.from(
            optionsContainerRef.current?.querySelectorAll<HTMLElement>("button[data-question-option]") || [],
          );
          const focusables: HTMLElement[] = [...buttons];
          if (otherRef.current) focusables.push(otherRef.current);
          if (focusables.length > 0) {
            e.preventDefault();
            const cur = focusables.indexOf(target);
            const delta = e.key === "ArrowDown" ? 1 : -1;
            const next = cur < 0 ? (delta > 0 ? 0 : focusables.length - 1) : (cur + delta + focusables.length) % focusables.length;
            focusables[next]?.focus();
          }
          return;
        }
        if (e.key === "Enter" && !target.closest("button") && currentAnswered) {
          e.preventDefault();
          handleConfirmStep();
          return;
        }
        return;
      }

      if (e.key === "Enter" && !target.closest("button")) {
        e.preventDefault();
        void submitPrompt({ id: approval.id, decision: "allow" });
      }
    }
    window.addEventListener("keydown", handleKey);
    return () => window.removeEventListener("keydown", handleKey);
  }, [
    focused,
    collapsed,
    approval,
    isQuestion,
    currentQ,
    questions.length,
    stepIdx,
    currentAnswered,
    handleOptionSelect,
    handleConfirmStep,
    submitPrompt,
    onToggleCollapse,
  ]);

  if (!approval) return null;

  if (collapsed) {
    return (
      <div data-joined-bottom className="native-chat-composer-gutter pt-1.5">
        <div className="mx-auto w-full max-w-(--chat-content-max-width)">
          <button
            type="button"
            data-native-chat-prompt-strip="true"
            onClick={() => onToggleCollapse(false)}
            className="native-chat-need flex w-full items-center gap-2 rounded-t-xl border border-b-0 border-input py-1.5 pr-2 pl-3 text-left text-xs text-chat-foreground"
          >
            {isQuestion ? (
              <MessageSquare className="size-3.5 shrink-0 text-primary" />
            ) : isPlan ? (
              <FileText className="size-3.5 shrink-0 text-primary" />
            ) : (
              <ShieldQuestion className="size-3.5 shrink-0 text-chat-foreground-faint" />
            )}
            <span className="min-w-0 flex-1 truncate font-medium">
              {approval.agent ? `${msg("Subagent · ")}${approval.agent}: ` : ""}
              {isQuestion ? markdownPreview(approval.summary) : approval.summary}
            </span>
            {approvals.length > 1 && (
              <span className="shrink-0 rounded-full bg-primary/15 px-1.5 py-0.5 text-3xs font-medium text-primary">
                {approvals.length}{msg(" pending")}</span>
            )}
            <ChevronUp className="size-3.5 shrink-0 text-muted-foreground" />
          </button>
        </div>
      </div>
    );
  }

  const queueSwitcher = approvals.length > 1 && (
    <div className="flex items-center gap-1 text-2xs text-muted-foreground">
      <Button
        size="icon-xs"
        variant="ghost"
        aria-label={msg("Previous prompt")}
        disabled={safeIdx === 0}
        onClick={() => setActiveIdx((i) => Math.max(0, i - 1))}
      >
        <ChevronLeft className="size-3" />
      </Button>
      <span className="tabular-nums">
        {safeIdx + 1}{msg(" of ")}{approvals.length}
      </span>
      <Button
        size="icon-xs"
        variant="ghost"
        aria-label={msg("Next prompt")}
        disabled={safeIdx >= approvals.length - 1}
        onClick={() => setActiveIdx((i) => Math.min(approvals.length - 1, i + 1))}
      >
        <ChevronRight className="size-3" />
      </Button>
    </div>
  );

  const approvalTitle = isPlan
    ? msg("Review proposed plan")
    : approval.tool
    ? msg("Allow {{v0}}?", { v0: approval.displayName || approval.tool })
    : approval.summary || msg("Approval needed");
  const approvalSubline =
    approval.tool && approval.summary && approval.summary.trim() !== (approval.command || "").trim()
      ? approval.summary
      : "";

  const detailContent = [
    approval.command || "",
    approval.paths?.length ? approval.paths.join("\n") : "",
  ]
    .filter(Boolean)
    .join("\n");

  return (
    <section
      role="region"
      aria-label={isQuestion ? msg("Agent question") : isPlan ? msg("Plan review") : msg("Approval request")}
      aria-busy={sending}
      data-joined-bottom
      className="native-chat-composer-gutter [--composer-atomic-width:calc(var(--spacing)*10)] flex max-h-[55%] min-h-0 shrink-0 flex-col bg-chat-pane pt-1.5"
    >
      <div className="scrollbar-sleek relative mx-auto min-h-0 w-full max-w-(--chat-content-max-width) overflow-y-auto rounded-t-xl">
        {isQuestion && currentQ ? (
          <div className="native-chat-question-card-surface relative flex min-h-0 flex-col overflow-hidden rounded-t-xl border border-b-0 border-input bg-chat-composer-surface">
            <div className="native-chat-need flex min-h-9 shrink-0 items-start gap-2.5 border-b border-border py-2 pr-1.5 pl-3 text-xs text-foreground">
              <span aria-hidden className="native-chat-need-mark mt-px">?</span>
              <div className="min-w-0 flex-1">
                {currentQ.header && (
                  <div className="mb-0.5 text-2xs font-medium text-chat-foreground-faint">
                    {currentQ.header}
                  </div>
                )}
                <div className="text-sm font-medium text-foreground">
                  <MarkdownContent text={currentQ.question} />
                </div>
              </div>
              <div className="flex shrink-0 items-center gap-1">
                {queueSwitcher}
                {questions.length > 1 && (
                  <div className="flex items-center gap-0.5 text-xs text-chat-foreground-faint">
                    {currentAnswered && <Check className="size-3.5 text-status-success" />}
                    <span className="tabular-nums px-1">
                      {stepIdx + 1}{msg(" of ")}{questions.length}
                    </span>
                    <Button
                      size="icon-xs"
                      variant="ghost"
                      aria-label={msg("Previous question")}
                      disabled={stepIdx === 0}
                      onClick={() => setStepIdx((i) => Math.max(0, i - 1))}
                    >
                      <ChevronLeft className="size-3.5" />
                    </Button>
                    <Button
                      size="icon-xs"
                      variant="ghost"
                      aria-label={msg("Next question")}
                      disabled={isLastStep}
                      onClick={() => setStepIdx((i) => Math.min(questions.length - 1, i + 1))}
                    >
                      <ChevronRight className="size-3.5" />
                    </Button>
                  </div>
                )}
                <Hint label={msg("Collapse")} keys="escape">
                  <Button
                    size="icon-xs"
                    variant="ghost"
                    aria-label={msg("Collapse prompt")}
                    onClick={() => onToggleCollapse(true)}
                  >
                    <ChevronDown className="size-3.5" />
                  </Button>
                </Hint>
                <Hint label={msg("Dismiss question")}>
                  <Button
                    size="icon-xs"
                    variant="ghost"
                    aria-label={msg("Dismiss question")}
                    disabled={sending}
                    onClick={() => void handleCancelPrompt()}
                  >
                    <X className="size-3.5" />
                  </Button>
                </Hint>
              </div>
            </div>

            <div
              ref={optionsContainerRef}
              className="flex flex-col gap-1.5 px-3.5 pt-2.5 pb-1"
              data-native-chat-question-options="true"
            >
              {(currentQ.options || []).map((opt, i) => {
                const selected = currentSelected.includes(opt.id);
                return (
                  <div key={opt.id} data-question-option-wrap="true">
                    <NativeChatQuestionOption
                      badge={String(i + 1)}
                      label={opt.label}
                      description={opt.description}
                      preview={selected ? opt.preview : undefined}
                      selected={selected}
                      disabled={sending}
                      onSelect={() => handleOptionSelect(currentQ, opt)}
                      onEnter={() => {
                        if (selected) handleConfirmStep();
                        else handleOptionSelect(currentQ, opt);
                      }}
                    />
                  </div>
                );
              })}
            </div>

            <div className="flex items-start gap-2 px-3.5 pt-2 pb-1">
              <div
                className={`flex min-w-0 flex-1 items-start gap-2 rounded-lg border px-2.5 py-1.5 text-sm transition-colors ${
                  currentOther.trim()
                    ? "border-foreground/45 bg-accent"
                    : "border-input bg-background/60"
                }`}
              >
                <span
                  className={`mt-0.5 flex size-5 shrink-0 items-center justify-center rounded-md ${
                    currentOther.trim()
                      ? "bg-primary text-primary-foreground"
                      : "text-muted-foreground"
                  }`}
                >
                  {currentOther.trim() ? <Check className="size-3" /> : <Pencil className="size-3" />}
                </span>
                <div
                  data-value={`${currentOther} `}
                  className="grid min-w-0 flex-1 text-sm after:invisible after:col-start-1 after:row-start-1 after:max-h-32 after:min-w-0 after:overflow-hidden after:whitespace-pre-wrap after:wrap-anywhere after:content-[attr(data-value)]"
                >
                  <textarea
                    ref={otherRef}
                    rows={1}
                    aria-label={msg("Your answer")}
                    placeholder={currentQ.placeholder || msg("Type your answer")}
                    className="col-start-1 row-start-1 max-h-32 min-w-0 resize-none bg-transparent text-sm outline-none"
                    value={currentOther}
                    disabled={sending}
                    onFocus={() => {
                      window.clearTimeout(autoAdvanceTimer.current);
                      if (!currentQ.multiSelect && currentOther) {
                        setSelectedByQ((prev) => ({ ...prev, [currentQ.id]: [] }));
                      }
                    }}
                    onChange={(e) => {
                      window.clearTimeout(autoAdvanceTimer.current);
                      const val = e.target.value;
                      setOtherByQ((prev) => ({ ...prev, [currentQ.id]: val }));
                      if (!currentQ.multiSelect && val.trim()) {
                        setSelectedByQ((prev) => ({ ...prev, [currentQ.id]: [] }));
                      }
                    }}
                    onKeyDown={(e) => {
                      if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
                        e.preventDefault();
                        if (currentAnswered) handleConfirmStep();
                      }
                    }}
                  />
                </div>
              </div>
            </div>

            <div className="flex shrink-0 items-center justify-between gap-2 px-3.5 pt-2 pb-3">
              <div className="flex items-center gap-1.5">
                {stepIdx > 0 && (
                  <Button
                    size="sm"
                    variant="ghost"
                    disabled={sending}
                    onClick={() => setStepIdx((i) => Math.max(0, i - 1))}
                  >
                    {msg("Back")}
                  </Button>
                )}
              </div>
              <div className="flex items-center gap-2">
                <Button
                  size="sm"
                  variant="ghost"
                  disabled={sending}
                  onClick={() => void handleCancelPrompt()}
                >
                  {msg("Skip")}
                </Button>
                <NativeChatQuestionConfirmButton
                  label={sending ? msg("Sending…") : isLastStep ? msg("Submit") : msg("Next")}
                  answered={currentAnswered}
                  disabled={(!isLastStep ? false : !allAnswered && !currentAnswered) || sending}
                  enterHint={currentAnswered && !currentQ.multiSelect}
                  onConfirm={handleConfirmStep}
                />
              </div>
            </div>
          </div>
        ) : isPlan ? (
          <div
            data-native-chat-approval-card="true"
            role="group"
            aria-label={approvalTitle}
            className="flex min-h-0 w-full flex-1 flex-col gap-2 overflow-hidden rounded-t-xl border border-b-0 border-input bg-chat-composer-surface px-4 py-3"
          >
            <div className="flex shrink-0 items-start gap-2">
              <ShieldQuestion className="mt-0.5 size-4 shrink-0 text-muted-foreground" />
              <p className="line-clamp-2 min-w-0 flex-1 break-words text-sm font-semibold text-foreground">
                {approvalTitle}
              </p>
              {queueSwitcher}
              <Hint label={msg("Collapse")} keys="escape">
                <button
                  type="button"
                  aria-label={msg("Collapse prompt")}
                  className="flex size-6 shrink-0 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-accent hover:text-accent-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                  onClick={() => onToggleCollapse(true)}
                >
                  <ChevronDown className="size-4" />
                </button>
              </Hint>
              <button
                type="button"
                aria-label={msg("Cancel")}
                disabled={sending}
                className="flex size-6 shrink-0 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-accent hover:text-accent-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                onClick={() => void handleCancelPrompt()}
              >
                <X className="size-4" />
              </button>
            </div>
            {(approval.subject?.text || approval.subject?.filePath) && (
              <div className="max-h-72 min-h-0 shrink space-y-2 overflow-auto text-sm text-muted-foreground scrollbar-sleek">
                {approval.subject?.text && (
                  <div data-native-chat-approval-plan="true" className="text-sm text-chat-foreground">
                    <MarkdownContent text={approval.subject.text} />
                  </div>
                )}
                {approval.subject?.filePath && (
                  <p className="break-all">
                    <span className="font-medium text-foreground">{msg("Plan file")}: </span>
                    <span className="font-mono">{approval.subject.filePath}</span>
                  </p>
                )}
              </div>
            )}
            <div data-native-chat-approval-actions="true" className="flex shrink-0 flex-wrap gap-2">
              <button
                type="button"
                data-native-chat-prompt-card-focus-target
                disabled={sending}
                className="rounded-md bg-primary px-4 py-1.5 text-sm font-semibold text-primary-foreground transition-colors hover:bg-primary/90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:pointer-events-none disabled:opacity-50"
                onClick={() => void submitPrompt({ id: approval.id, decision: "allow" })}
              >
                {msg("Approve plan")}
              </button>
              <button
                type="button"
                disabled={sending}
                className="rounded-md border border-border bg-background px-4 py-1.5 text-sm font-semibold text-foreground transition-colors hover:bg-accent hover:text-accent-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:pointer-events-none disabled:opacity-50"
                onClick={() =>
                  void submitPrompt({
                    id: approval.id,
                    decision: "deny",
                    feedback: "The user asked you to keep planning. Revise the plan and call ExitPlanMode again.",
                  })
                }
              >
                {msg("Keep planning")}
              </button>
            </div>
          </div>
        ) : (
          <div
            data-native-chat-approval-card="true"
            role="group"
            aria-label={approvalTitle}
            className="native-chat-need flex min-h-0 w-full flex-1 flex-col gap-1 overflow-hidden rounded-t-xl border border-b-0 border-input py-2 pr-2 pl-3"
          >
            {approval.agent && (
              <button
                type="button"
                data-native-chat-prompt-agent="true"
                disabled={!approval.agentItemId}
                onClick={() => approval.agentItemId && openSubagent(approval.threadId, approval.agentItemId)}
                className="ml-7 w-fit max-w-full truncate rounded px-1 text-left text-2xs font-medium text-agent-question-text hover:bg-accent"
              >
                {msg("Subagent · ")}
                {approval.agent}
              </button>
            )}
            <div className="flex min-w-0 flex-wrap items-center gap-x-2.5 gap-y-1.5">
              <span aria-hidden className="native-chat-need-mark">?</span>
              <div className="min-w-0 flex-1 basis-48">
                <p className="line-clamp-2 break-words text-xs text-[var(--tertiary-foreground)]">{approvalTitle}</p>
                {detailContent && (
                  <p
                    className={`whitespace-pre-wrap break-words font-mono text-xs text-chat-foreground-strong ${
                      showDetails ? "max-h-60 overflow-auto scrollbar-sleek" : "line-clamp-3"
                    }`}
                  >
                    {detailContent}
                  </p>
                )}
              </div>
              <div data-native-chat-approval-actions="true" className="ml-auto flex shrink-0 items-center gap-1">
                <button
                  type="button"
                  data-native-chat-prompt-card-focus-target
                  disabled={sending}
                  className={`${QUIET_OPTION} bg-primary text-primary-foreground hover:bg-primary/90`}
                  onClick={() => void submitPrompt({ id: approval.id, decision: "allow" })}
                >
                  <span className="inline-flex items-center gap-1.5">
                    {msg("Allow")}
                    <ButtonKeyHint />
                  </span>
                </button>
                <button
                  type="button"
                  disabled={sending}
                  className={`${QUIET_OPTION} text-chat-foreground hover:bg-chat-foreground/5`}
                  onClick={() => void submitPrompt({ id: approval.id, decision: "deny" })}
                >
                  {msg("Deny")}
                </button>
                {detailContent.split("\n").length > 3 && (
                  <button
                    type="button"
                    className="inline-flex h-6 items-center gap-0.5 rounded-md px-1.5 text-xs font-medium text-chat-foreground-faint transition-colors hover:bg-chat-foreground/5 hover:text-chat-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                    onClick={() => setShowDetails((v) => !v)}
                  >
                    {msg("Details")}
                    <ChevronDown className={`size-3.5 ${showDetails ? "rotate-180" : ""}`} aria-hidden />
                  </button>
                )}
                {queueSwitcher}
                <Hint label={msg("Collapse")} keys="escape">
                  <button
                    type="button"
                    aria-label={msg("Collapse prompt")}
                    className="flex size-6 shrink-0 items-center justify-center rounded-md text-[var(--tertiary-foreground)] transition-colors hover:bg-chat-foreground/5 hover:text-chat-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                    onClick={() => onToggleCollapse(true)}
                  >
                    <ChevronDown className="size-3.5" />
                  </button>
                </Hint>
                <button
                  type="button"
                  aria-label={msg("Cancel")}
                  disabled={sending}
                  className="flex size-6 shrink-0 items-center justify-center rounded-md text-[var(--tertiary-foreground)] transition-colors hover:bg-chat-foreground/5 hover:text-chat-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                  onClick={() => void handleCancelPrompt()}
                >
                  <X className="size-3.5" />
                </button>
              </div>
            </div>
            {(approvalSubline || approval.description || approval.decisionReason || approval.blockedPath) && (
              <div className="max-h-40 min-h-0 shrink space-y-1 overflow-auto pl-7 text-xs text-chat-foreground-faint scrollbar-sleek">
                {approvalSubline && <p className="whitespace-pre-wrap break-words">{approvalSubline}</p>}
                {approval.description && <p className="whitespace-pre-wrap break-words">{approval.description}</p>}
                {approval.decisionReason &&
                  approval.decisionReason.trim() !== approval.summary.trim() && (
                    <p className="whitespace-pre-wrap break-words">{msg("Reason: ")}{approval.decisionReason}</p>
                  )}
                {approval.blockedPath && (
                  <p className="break-words">
                    {msg("Needs access to: ")}
                    <span className="font-mono">{approval.blockedPath}</span>
                  </p>
                )}
              </div>
            )}
          </div>
        )}
      </div>
    </section>
  );
}
