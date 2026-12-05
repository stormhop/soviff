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
  Shield,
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
import { MarkdownContent } from "./MarkdownContent";
import { NativeChatCardFrame } from "./NativeChatCardFrame";
import { NativeChatQuestionOption } from "./NativeChatQuestionOption";
import { NativeChatQuestionConfirmButton } from "./NativeChatQuestionConfirmButton";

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
  const [activeIdx, setActiveIdx] = useState(0);
  const safeIdx = Math.min(activeIdx, Math.max(0, approvals.length - 1));
  const approval = approvals[safeIdx];

  const [stepIdx, setStepIdx] = useState(0);
  const [selectedByQ, setSelectedByQ] = useState<Record<string, string[]>>({});
  const [otherByQ, setOtherByQ] = useState<Record<string, string>>({});
  const [showDetails, setShowDetails] = useState(false);
  const [showDenyFeedback, setShowDenyFeedback] = useState(false);
  const [denyFeedback, setDenyFeedback] = useState("");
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
    setShowDenyFeedback(false);
    setDenyFeedback("");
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
        if (showDenyFeedback) {
          setShowDenyFeedback(false);
          return;
        }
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
    showDenyFeedback,
    handleOptionSelect,
    handleConfirmStep,
    submitPrompt,
    onToggleCollapse,
  ]);

  if (!approval) return null;

  if (collapsed) {
    return (
      <div className="native-chat-composer-gutter pt-1.5">
        <div className="mx-auto w-full max-w-(--chat-content-max-width)">
          <button
            type="button"
            data-native-chat-prompt-strip="true"
            onClick={() => onToggleCollapse(false)}
            className="flex w-full items-center gap-2 rounded-lg border border-input bg-card py-1.5 pr-2 pl-3 text-left text-xs text-chat-foreground shadow-xs hover:bg-accent/60"
          >
            {isQuestion ? (
              <MessageSquare className="size-3.5 shrink-0 text-primary" />
            ) : isPlan ? (
              <FileText className="size-3.5 shrink-0 text-primary" />
            ) : (
              <Shield className="size-3.5 shrink-0 text-amber-500" />
            )}
            <span className="min-w-0 flex-1 truncate font-medium">
              {approval.summary}
            </span>
            {approvals.length > 1 && (
              <span className="shrink-0 rounded-full bg-primary/15 px-1.5 py-0.5 text-[10px] font-medium text-primary">
                {approvals.length}{msg(" pending")}</span>
            )}
            <ChevronUp className="size-3.5 shrink-0 text-muted-foreground" />
          </button>
        </div>
      </div>
    );
  }

  const queueSwitcher = approvals.length > 1 && (
    <div className="flex items-center gap-1 text-[11px] text-muted-foreground">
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

  const canAlwaysAllow =
    !isPlan &&
    !isQuestion &&
    (approval.options || []).includes("always") &&
    Boolean(approval.command || approval.paths?.length);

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
      className="native-chat-composer-gutter [--composer-atomic-width:calc(var(--spacing)*10)] flex max-h-[55%] min-h-0 shrink-0 flex-col bg-chat-pane pb-3 pt-1.5"
    >
      <div className="scrollbar-sleek relative mx-auto min-h-0 w-full max-w-(--chat-content-max-width) overflow-y-auto rounded-xl">
        {isQuestion && currentQ ? (
          <div className="native-chat-question-card-surface relative flex min-h-0 flex-col overflow-hidden rounded-xl border border-primary/28 bg-chat-canvas bg-[linear-gradient(var(--color-chat-composer-surface),var(--color-chat-composer-surface))] shadow-sm">
            <div className="flex items-start justify-between gap-2 bg-primary/9 px-3.5 py-2.5">
              <div className="min-w-0 flex-1">
                {currentQ.header && (
                  <div className="mb-0.5 text-[11px] font-medium text-chat-foreground-faint">
                    {currentQ.header}
                  </div>
                )}
                <div className="text-sm font-semibold text-chat-foreground-strong">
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
                <textarea
                  ref={otherRef}
                  rows={1}
                  aria-label={msg("Your answer")}
                  placeholder={currentQ.placeholder || msg("Type your answer")}
                  className="min-w-0 flex-1 resize-none bg-transparent text-sm outline-none [field-sizing:content] max-h-32"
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
          <NativeChatCardFrame
            avatar={<FileText className="size-4 text-primary" />}
            heading={msg("Review proposed plan")}
            title={approval.subject?.filePath ? msg("Plan file: {{v0}}", { v0: approval.subject.filePath }) : undefined}
            footer={
              <div className="flex flex-col gap-2">
                {showDenyFeedback && (
                  <form
                    className="flex items-center gap-2"
                    onSubmit={(e) => {
                      e.preventDefault();
                      void submitPrompt({
                        id: approval.id,
                        decision: "deny",
                        feedback: denyFeedback.trim() || "Please revise the plan.",
                      });
                    }}
                  >
                    <input
                      autoFocus
                      aria-label={msg("Feedback for plan revision")}
                      placeholder={msg("Describe what to change in the plan…")}
                      value={denyFeedback}
                      onChange={(e) => setDenyFeedback(e.target.value)}
                      className="min-w-0 flex-1 rounded-md border border-input bg-background px-2.5 py-1 text-xs"
                    />
                    <Button size="xs" type="submit" disabled={sending}>{msg("Send revision")}</Button>
                    <Button
                      size="xs"
                      variant="ghost"
                      type="button"
                      onClick={() => setShowDenyFeedback(false)}
                    >
                      {msg("Cancel")}
                    </Button>
                  </form>
                )}
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap gap-2">
                    <Button
                      size="sm"
                      disabled={sending}
                      onClick={() => void submitPrompt({ id: approval.id, decision: "allow" })}
                    >
                      {msg("Approve & implement ↵")}
                    </Button>
                    <Button
                      size="sm"
                      variant="outline"
                      disabled={sending}
                      onClick={() => setShowDenyFeedback((v) => !v)}
                    >
                      {msg("Refine plan")}
                    </Button>
                    <Button
                      size="sm"
                      variant="ghost"
                      disabled={sending}
                      onClick={() => void submitPrompt({ id: approval.id, decision: "deny" })}
                    >
                      {msg("Reject")}
                    </Button>
                  </div>
                  <div className="flex items-center gap-1">
                    {queueSwitcher}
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
                  </div>
                </div>
              </div>
            }
          >
            {approval.subject?.text ? (
              <div
                data-native-chat-approval-plan="true"
                className="max-h-72 overflow-y-auto pr-1 text-xs"
              >
                <MarkdownContent text={approval.subject.text} />
              </div>
            ) : (
              <p className="text-xs text-chat-foreground-faint">{msg("Approve to proceed with implementation, or refine the plan with feedback.")}</p>
            )}
          </NativeChatCardFrame>
        ) : (
          <NativeChatCardFrame
            avatar={<Shield className="size-4 text-amber-500" />}
            heading={approval.tool ? msg("Allow {{v0}}?", { v0: approval.displayName || approval.tool }) : msg("Approval needed")}
            title={approval.summary}
            footer={
              <div className="flex flex-col gap-2">
                {showDenyFeedback && (
                  <form
                    className="flex items-center gap-2"
                    onSubmit={(e) => {
                      e.preventDefault();
                      void submitPrompt({
                        id: approval.id,
                        decision: "deny",
                        feedback: denyFeedback.trim(),
                      });
                    }}
                  >
                    <input
                      autoFocus
                      aria-label={msg("Reason for declining")}
                      placeholder={msg("Tell the agent what to do instead…")}
                      value={denyFeedback}
                      onChange={(e) => setDenyFeedback(e.target.value)}
                      className="min-w-0 flex-1 rounded-md border border-input bg-background px-2.5 py-1 text-xs"
                    />
                    <Button size="xs" variant="destructive" type="submit" disabled={sending}>{msg("Deny & send")}</Button>
                    <Button
                      size="xs"
                      variant="ghost"
                      type="button"
                      onClick={() => setShowDenyFeedback(false)}
                    >
                      {msg("Cancel")}
                    </Button>
                  </form>
                )}
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap gap-2">
                    <Button
                      size="sm"
                      disabled={sending}
                      onClick={() => void submitPrompt({ id: approval.id, decision: "allow" })}
                    >
                      {msg("Allow ↵")}
                    </Button>
                    {canAlwaysAllow && (
                      <Button
                        size="sm"
                        variant="outline"
                        disabled={sending}
                        onClick={() => void submitPrompt({ id: approval.id, decision: "always" })}
                      >
                        {msg("Always allow")}
                      </Button>
                    )}
                    <Button
                      size="sm"
                      variant="ghost"
                      disabled={sending}
                      onClick={() => void submitPrompt({ id: approval.id, decision: "deny" })}
                    >
                      {msg("Deny")}
                    </Button>
                    <Button
                      size="sm"
                      variant="ghost"
                      disabled={sending}
                      onClick={() => setShowDenyFeedback((v) => !v)}
                    >
                      {msg("Deny with feedback")}
                    </Button>
                  </div>
                  <div className="flex items-center gap-1">
                    {queueSwitcher}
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
                  </div>
                </div>
              </div>
            }
          >
            <div className="flex flex-col gap-1.5">
              {approval.description && (
                <p className="text-xs text-chat-foreground-faint">{approval.description}</p>
              )}
              {approval.decisionReason &&
                approval.decisionReason.trim() !== approval.summary.trim() && (
                  <p className="text-xs text-chat-foreground-faint">{msg("Reason: ")}{approval.decisionReason}
                  </p>
                )}
              {approval.blockedPath && (
                <p className="font-mono text-xs text-chat-foreground-faint">{msg("Needs access to: ")}{approval.blockedPath}
                </p>
              )}
              {detailContent && (
                <div>
                  <pre
                    className={`whitespace-pre-wrap break-words rounded-md bg-chat-code-surface p-2 font-mono text-xs ${
                      showDetails ? "max-h-56 overflow-auto" : "line-clamp-3"
                    }`}
                  >
                    {detailContent}
                  </pre>
                  {detailContent.split("\n").length > 3 && (
                    <button
                      type="button"
                      className="mt-1 text-[11px] text-chat-foreground-faint hover:text-chat-foreground"
                      onClick={() => setShowDetails((v) => !v)}
                    >
                      {showDetails ? msg("Hide details") : msg("Show full details")}
                    </button>
                  )}
                </div>
              )}
            </div>
          </NativeChatCardFrame>
        )}
      </div>
    </section>
  );
}
