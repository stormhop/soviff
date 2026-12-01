import { useEffect, useMemo, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { api } from "../../../shared/api/client";
import type { Attachment } from "../../../entities/session/model/types";
import type { ReasoningOption, ServiceTier, useReadyProvidersModelsQueries } from "../../../shared/api/query-client";
import { isCLIProvider, type Provider } from "../../../entities/provider/model/types";
import { providerBadgeMeta, type Usage } from "../../../entities/session/model/types";
import {
  approvalModeInfo,
  effortLabel,
  effortDescriptions,
  SLASH_COMMANDS,
  availableModes,
  formatElapsed,
  normalizeMode,
  type ApprovalMode,
  type AttachmentChip,
  type QueuedPrompt,
} from "../../../entities/harness/model/types";
import { Icon } from "../../../shared/ui/Icon";
import { Kbd } from "../../../shared/ui/Kbd";
import { Popover } from "../../../shared/ui/Popover";
import {
  Button,
  EffortBars,
  ProviderBadge,
  StatusDot,
} from "../../../shared/ui/Primitives";

type ComposerPopover =
  | "attach"
  | "model"
  | "speed"
  | "effort"
  | "mode"
  | "worktree"
  | "ctx"
  | null;

function formatTokens(n: number): string {
  if (n >= 1000000) return `${(n / 1000000).toFixed(1)}M`;
  if (n >= 1000) return `${(n / 1000).toFixed(1)}k`;
  return String(n);
}

type ComposerProps = {
  repo: string;
  onAttach: (value: Attachment, mentionPrompt?: string) => void;
  onAttachmentError: (message: string) => void;
  value: string;
  onChange: (value: string) => void;
  onSend: (text: string) => void;
  onStop: () => void;
  running: boolean;
  waitingApproval?: boolean;
  disabled?: boolean;
  hasMessages?: boolean;
  providers: Provider[];
  providerId: string;
  model: string;
  onSelectModel: (providerId: string, model: string) => void;
  modelCatalog: ReturnType<typeof useReadyProvidersModelsQueries>;
  supportedEfforts: ReasoningOption[];
  tiers: ServiceTier[];
  serviceTier: string;
  onChangeTier: (tier: string) => void;
  effort?: string;
  onChangeEffort?: (effort: string) => void;
  usage?: Usage;
  onCompact?: () => void;
  mode: ApprovalMode;
  onChangeMode: (mode: ApprovalMode) => void;
  isolated: boolean;
  canIsolate: boolean;
  branchName: string;
  onChangeIsolated: (isolated: boolean) => void;
  elapsedSeconds?: number;
  attachments: AttachmentChip[];
  onRemoveAttachment: (id: string) => void;
  onAttachDiff?: () => void;
  onAttachComments?: () => void;
  diffFileCount?: number;
  commentCount?: number;
  queued: QueuedPrompt[];
  onQueue: (text: string) => void;
  onRemoveQueued: (id: string) => void;
  onOpenSettings?: (providerId?: string) => void;
  inputRef?: React.RefObject<HTMLTextAreaElement | null>;
};

export function Composer({
  value,
  onChange, repo, onAttach, onAttachmentError,
  onSend,
  onStop,
  running,
  waitingApproval = false,
  disabled = false,
  hasMessages = false,
  providers,
  providerId,
  model,
  onSelectModel,
  modelCatalog,
  supportedEfforts,
  tiers, serviceTier, onChangeTier,
  effort = "",
  onChangeEffort,
  usage,
  onCompact,
  mode,
  onChangeMode,
  isolated,
  canIsolate,
  branchName,
  onChangeIsolated,
  elapsedSeconds = 0,
  attachments,
  onRemoveAttachment,
  onAttachDiff,
  onAttachComments,
  diffFileCount = 0,
  commentCount = 0,
  queued,
  onQueue,
  onRemoveQueued,
  onOpenSettings,
  inputRef,
}: ComposerProps) {
  const [pop, setPop] = useState<ComposerPopover>(null);
  const [modelSearch, setModelSearch] = useState("");
  const { modelsByProvider, loadingModels, modelAuthNeeded } = modelCatalog;
  const [slashIdx, setSlashIdx] = useState(0);

  const localInputRef = useRef<HTMLTextAreaElement>(null);
  const taRef = inputRef ?? localInputRef;
  const imageInput = useRef<HTMLInputElement>(null);
  const mention = value.match(/(?:^|\s)@([^\s@]*)$/);
  const prefix = mention?.[1] || "";
  const mentionQuery = useQuery({
    queryKey: ["project-files", repo, prefix], enabled: Boolean(repo && mention),
    queryFn: ({ signal }) => api<string[]>("project/files", { repo, path: prefix }, signal),
  });
  const mentions = mention ? mentionQuery.data || [] : [];
  async function attachFile(path: string) {
    try {
      const file = await api<Attachment>("project/attachment", { repo, path });
      onAttach(file, value);
      taRef.current?.focus();
    } catch (error) {
      onAttachmentError(error instanceof Error ? error.message : String(error));
    }
  }
  async function attachImage(file?: File) {
    if (!file) return;
    if (file.size > 64000) { onAttachmentError("Image exceeds the 64,000-byte turn limit"); return; }
    const reader = new FileReader();
    reader.onload = () => onAttach({ kind: "image", label: file.name, mimeType: file.type, content: String(reader.result).split(",")[1] });
    reader.onerror = () => onAttachmentError("Could not read the image");
    reader.readAsDataURL(file);
  }
  const attachBtnRef = useRef<HTMLButtonElement>(null);
  const modelBtnRef = useRef<HTMLButtonElement>(null);
  const effortBtnRef = useRef<HTMLButtonElement>(null);
  const speedBtnRef = useRef<HTMLButtonElement>(null);
  const modeBtnRef = useRef<HTMLButtonElement>(null);
  const wtBtnRef = useRef<HTMLButtonElement>(null);
  const ctxBtnRef = useRef<HTMLButtonElement>(null);

  const currentProvider =
    providers.find((p) => p.id === providerId) ||
    providers.find((p) => p.ready) ||
    providers[0];
  const badge = currentProvider
    ? providerBadgeMeta(currentProvider)
    : { brand: "custom" as const, mono: "AI", tint: "#5b8def", kindLabel: "CLI" };
  const displayModel = model || currentProvider?.model || currentProvider?.name || "Select model";
  const modes = availableModes(currentProvider);
  const effectiveMode = normalizeMode(mode, currentProvider);
  const modeInfo = approvalModeInfo(effectiveMode, currentProvider);
  const speedOptions = [{ id: "default", name: "Standard", description: "" }, ...tiers.filter((tier) => tier.id !== "default")];
  const activeSpeed = speedOptions.find((tier) => tier.id === serviceTier) ?? speedOptions[0];
  const barLevel = (name: string) => name === "none" || name === "off" ? 0
    : supportedEfforts.findIndex((option) => option.reasoningEffort === name) + 1;
  const showContextRing = Boolean(
    currentProvider?.capabilities?.contextWindow && usage && (usage.contextWindow || 0) > 0,
  );
  const ctxUsed = usage?.contextTokens || 0;
  const ctxWindow = usage?.contextWindow || 0;
  const ctxPct = ctxWindow > 0 ? Math.min(100, Math.round((ctxUsed / ctxWindow) * 100)) : 0;
  const ctxCircumference = 2 * Math.PI * 6;
  const ctxDashOffset = ctxCircumference * (1 - ctxPct / 100);
  const canCompact = Boolean(currentProvider?.capabilities?.compact && onCompact && hasMessages);
  const busy = running;
  const showStop = running && !value.trim();

  const availableSlashCommands = useMemo(() => {
    const list: Array<{ cmd: string; desc: string }> = [];
    if (modes.includes("plan")) {
      list.push({ cmd: "/plan", desc: "Run this turn in plan mode" });
    }
    if (canCompact) {
      list.push({ cmd: "/compact", desc: "Compact conversation context" });
    }
    list.push(...SLASH_COMMANDS);
    if (providers.filter((p) => p.ready).length > 1) {
      list.push({ cmd: "/handoff", desc: "Hand off thread to another provider" });
    }
    return list;
  }, [modes, canCompact, providers]);

  const slashMatches = useMemo(() => {
    if (!value.startsWith("/") || value.includes(" ")) return [];
    const q = value.toLowerCase();
    return availableSlashCommands.filter((s) => s.cmd.startsWith(q));
  }, [value, availableSlashCommands]);

  useEffect(() => {
    const el = taRef.current;
    if (!el) return;
    if (!value) {
      el.style.height = "";
      return;
    }
    el.style.height = "auto";
    el.style.height = `${Math.min(220, el.scrollHeight)}px`;
  }, [value, taRef]);

  useEffect(() => {
    if (pop === "model") setModelSearch("");
  }, [pop]);

  function togglePop(next: Exclude<ComposerPopover, null>) {
    setPop((cur) => (cur === next ? null : next));
  }

  function applySlash(cmd: string) {
    if (cmd === "/compact") {
      onChange("");
      onCompact?.();
      return;
    }
    onChange(`${cmd} `);
    requestAnimationFrame(() => taRef.current?.focus());
  }

  function submit() {
    const trimmed = value.trim();
    if (!trimmed) return;
    if (busy) {
      onQueue(trimmed);
      return;
    }
    onSend(trimmed);
  }

  return (
    <div className="composer-dock">
      <div className="composer-inner">
        {running && (
          <div className="run-strip">
            <StatusDot status={waitingApproval ? "approval" : "running"} />
            <span className={waitingApproval ? "" : "shimmer"}>
              {waitingApproval ? "Waiting for approval" : "Working"}
            </span>
            <span className="sep" />
            <span>{formatElapsed(elapsedSeconds)}</span>
            <div className="grow" />
            <span className="kbd hide-680">esc to interrupt</span>
            <Button size="sm" variant="ghost" onClick={onStop}>
              Stop
            </Button>
          </div>
        )}

        <div className="composer">
          {mentions.length > 0 && <div className="pop slash-menu" aria-label="Project files">{mentions.map((path, i) =>
            <button type="button" className={`opt ${i === slashIdx % mentions.length ? "kb" : ""}`} key={path} onClick={() => void attachFile(path)}><Icon name="file" size={14} />{path}</button>)}</div>}
          {currentProvider?.capabilities?.images && <input type="file" accept="image/png,image/jpeg,image/gif,image/webp" hidden ref={imageInput} onChange={(e) => { void attachImage(e.target.files?.[0]); e.target.value = ""; }} />}
          {slashMatches.length > 0 && (
            <div className="pop slash-menu">
              {slashMatches.map((s, idx) => (
                <button
                  key={s.cmd}
                  type="button"
                  className={`opt ${idx === slashIdx % slashMatches.length ? "kb" : ""}`}
                  onMouseEnter={() => setSlashIdx(idx)}
                  onClick={() => applySlash(s.cmd)}
                >
                  <span className="mono composer-model-placeholder">
                    {s.cmd}
                  </span>
                  <span className="grow faint">{s.desc}</span>
                </button>
              ))}
            </div>
          )}

          {attachments.length > 0 && (
            <div className="composer-attach">
              {attachments.map((a) => (
                <span key={a.id} className="attach-chip">
                  <Icon name={a.icon} size={12} />
                  {a.label}
                  <button
                    type="button"
                    className="ib"
                    aria-label="Remove attachment"
                    onClick={() => onRemoveAttachment(a.id)}
                  >
                    <Icon name="x" size={12} />
                  </button>
                </span>
              ))}
            </div>
          )}

          {queued.length > 0 && (
            <div className="composer-attach">
              {queued.map((q) => (
                <span key={q.id} className="attach-chip">
                  <Icon name="clock" size={12} />
                  Queued: {q.text.length > 48 ? `${q.text.slice(0, 46)}…` : q.text}
                  <button
                    type="button"
                    className="ib"
                    aria-label="Remove from queue"
                    onClick={() => onRemoveQueued(q.id)}
                  >
                    <Icon name="x" size={12} />
                  </button>
                </span>
              ))}
            </div>
          )}

          <textarea
            ref={taRef}
            rows={1}
            disabled={disabled}
            value={value}
            autoComplete="off"
            autoCorrect="off"
            autoCapitalize="off"
            spellCheck={false}
            placeholder={
              busy
                ? "Queue a follow-up — sent when this step finishes"
                : `Ask ${displayModel} to change something…`
            }
            onChange={(e) => {
              onChange(e.target.value);
              setSlashIdx(0);
            }}
            onKeyDown={(e) => {
              if (mentions.length && !e.shiftKey && ["Tab", "Enter", "ArrowDown", "ArrowUp"].includes(e.key)) {
                e.preventDefault();
                if (e.key === "ArrowDown" || e.key === "ArrowUp") setSlashIdx((i) => (i + (e.key === "ArrowDown" ? 1 : mentions.length - 1)) % mentions.length);
                else void attachFile(mentions[slashIdx % mentions.length]);
                return;
              }
              if (slashMatches.length > 0) {
                if (e.key === "ArrowDown") {
                  e.preventDefault();
                  setSlashIdx((i) => (i + 1) % slashMatches.length);
                  return;
                }
                if (e.key === "ArrowUp") {
                  e.preventDefault();
                  setSlashIdx((i) => (i - 1 + slashMatches.length) % slashMatches.length);
                  return;
                }
                if (e.key === "Tab" || (e.key === "Enter" && !e.shiftKey)) {
                  e.preventDefault();
                  applySlash(slashMatches[slashIdx % slashMatches.length].cmd);
                  return;
                }
              }
              if (e.key === "Enter" && !e.shiftKey) {
                e.preventDefault();
                submit();
              } else if (e.key === "Escape" && running) {
                e.preventDefault();
                onStop();
              }
            }}
          />

          <div className="composer-bar">
            <button
              ref={attachBtnRef}
              type="button"
              className="ib nd"
              data-tip="Attach context"
              aria-label="Attach context"
              onClick={() => togglePop("attach")}
            >
              <Icon name="plus" size={16} />
            </button>

            <button
              ref={modelBtnRef}
              type="button"
              className={`pill nd ${pop === "model" ? "open" : ""}`}
              aria-label="Model"
              onClick={() => togglePop("model")}
            >
              <ProviderBadge brand={badge.brand} mono={badge.mono} tint={badge.tint} />
              <span className="lbl">{displayModel}</span>
              <Icon name="chevDown" size={12} className="chev" />
            </button>

            {supportedEfforts.length > 0 && (
              <button
                ref={effortBtnRef}
                type="button"
                className={`pill p-effort nd ${pop === "effort" ? "open" : ""}`}
                aria-label="Reasoning effort"
                aria-expanded={pop === "effort"}
                onClick={() => togglePop("effort")}
              >
                <EffortBars level={barLevel(effort)} count={supportedEfforts.length} />
                <span className="lbl">{effortLabel(effort)}</span>
              </button>
            )}

            {tiers.length > 0 && (
              <button type="button" ref={speedBtnRef} className={`pill nd ${pop === "speed" ? "open" : ""}`}
                aria-label={`Speed: ${activeSpeed.name}`} aria-expanded={pop === "speed"} onClick={() => togglePop("speed")}>
                <Icon name="zap" size={14} />
                <span className="lbl">{activeSpeed.name}</span>
              </button>
            )}

            <button
              ref={modeBtnRef}
              type="button"
              className={`pill p-mode nd ${pop === "mode" ? "open" : ""} ${effectiveMode === "full" ? "danger" : ""}`}
              aria-label={`Permissions: ${modeInfo.name}`}
              aria-expanded={pop === "mode"}
              onClick={() => togglePop("mode")}
            >
              <Icon name={modeInfo.icon} size={14} />
              <span className="lbl">{modeInfo.name}</span>
              <Icon name="chevDown" size={12} className="chev" />
            </button>

            <button
              ref={wtBtnRef}
              type="button"
              className={`pill p-wt nd ${pop === "worktree" ? "open" : ""}`}
              aria-label="Isolation"
              onClick={() => togglePop("worktree")}
            >
              <Icon name={isolated ? "layers" : "folder"} size={14} />
              <span className="lbl">{isolated ? "Worktree" : "Local"}</span>
            </button>

            <div className="grow" />

            {showContextRing && (
              <button
                ref={ctxBtnRef}
                type="button"
                className={`ctx-ring nd ${pop === "ctx" ? "open" : ""}`}
                aria-label={`Context window ${ctxPct}%`}
                onClick={() => togglePop("ctx")}
              >
                <svg viewBox="0 0 16 16" aria-hidden="true">
                  <circle
                    cx="8"
                    cy="8"
                    r="6"
                    fill="none"
                    stroke="var(--line-strong)"
                    strokeWidth="2"
                  />
                  <circle
                    cx="8"
                    cy="8"
                    r="6"
                    fill="none"
                    stroke={ctxPct >= 80 ? "var(--amber)" : "var(--accent)"}
                    strokeWidth="2"
                    strokeDasharray={ctxCircumference}
                    strokeDashoffset={ctxDashOffset}
                    strokeLinecap="round"
                  />
                </svg>
                <span>{ctxPct}%</span>
              </button>
            )}

            <button
              type="button"
              className={`send ${showStop ? "stop" : ""}`}
              disabled={!showStop && (!value.trim() || disabled)}
              aria-label={showStop ? "Stop" : busy ? "Queue" : "Send"}
              onClick={showStop ? onStop : submit}
            >
              <Icon name={showStop ? "stop" : "arrowUp"} size={14} />
            </button>
          </div>
        </div>

        <div className="composer-hint">
          <span>
            <Kbd keys={["enter"]} /> {busy ? "queue" : "send"} · <Kbd keys={["shift", "enter"]} />{" "}
            new line
          </span>
          <span>{canCompact ? "/plan · /compact" : "/plan mode"}</span>
        </div>
      </div>

      <Popover
        anchor={attachBtnRef.current}
        open={pop === "attach"}
        side="top"
        onClose={() => setPop(null)}
      >
        <button type="button" className="opt" onClick={() => { setPop(null); onChange(value + (value && !/\s$/.test(value) ? " @" : "@")); taRef.current?.focus(); }}><Icon name="file" size={14} />Project file <Kbd keys={["@"]} /></button>
        {currentProvider?.capabilities?.images && <button type="button" className="opt" onClick={() => { setPop(null); imageInput.current?.click(); }}><Icon name="file" size={14} />Image…</button>}
        <button
          type="button"
          className="opt menu-medium"
          disabled={!onAttachDiff}
          onClick={() => {
            setPop(null);
            onAttachDiff?.();
          }}
        >
          <Icon name="diff" size={14} />
          <span className="grow">Current diff</span>
          <span className="right">{diffFileCount} files</span>
        </button>
        <button
          type="button"
          className="opt"
          disabled={!onAttachComments || commentCount === 0}
          onClick={() => {
            setPop(null);
            onAttachComments?.();
          }}
        >
          <Icon name="message" size={14} />
          <span className="grow">Review comments</span>
          <span className="right">{commentCount}</span>
        </button>
      </Popover>

      <Popover
        anchor={modelBtnRef.current}
        open={pop === "model"}
        side="top"
        className="model-pop"
        onClose={() => setPop(null)}
      >
        <label className="pop-search">
          <Icon name="search" size={14} />
          <input
            value={modelSearch}
            autoComplete="off"
            autoCorrect="off"
            autoCapitalize="off"
            spellCheck={false}
            onChange={(e) => setModelSearch(e.target.value)}
            placeholder="Search models"
            autoFocus
          />
        </label>
        <div className="scroll model-list-scroll">
          {providers.length === 0 ? (
            <div className="skel-stack loading-section">
              <div className="skel-row">
                <span className="skel skel-provider-icon" />
                <span className="skel skel-model-name" />
              </div>
              <div className="skel-row">
                <span className="skel skel-model-long" />
              </div>
              <div className="skel-row">
                <span className="skel skel-model-medium" />
              </div>
            </div>
          ) : (
            providers.map((p) => {
              const pMeta = providerBadgeMeta(p);
              const isLoading = Boolean(loadingModels[p.id]);
              const authNeeded = Boolean(modelAuthNeeded[p.id]);
              const known = modelsByProvider[p.id] || (p.model ? [p.model] : []);
              const q = modelSearch.trim().toLowerCase();
              const filtered = known.filter(
                (m) => !q || `${p.name} ${m}`.toLowerCase().includes(q),
              );
              const providerMatchesQuery = !q || p.name.toLowerCase().includes(q);
              if (q && !filtered.length && !providerMatchesQuery) return null;

              const statusText = !p.ready
                ? isCLIProvider(p)
                  ? "not installed"
                  : "key needed"
                : authNeeded
                  ? "sign in required"
                  : pMeta.kindLabel;

              return (
                <div key={p.id}>
                  <div className="pv-group">
                    <ProviderBadge brand={pMeta.brand} mono={pMeta.mono} tint={pMeta.tint} />
                    <span className="grow">{p.name}</span>
                    <span className="st">{statusText}</span>
                  </div>
                  {isLoading && filtered.length === 0 ? (
                    <div className="skel-stack nested-options">
                      <span className="skel skel-line-medium" />
                      <span className="skel skel-line-short" />
                    </div>
                  ) : !p.ready || authNeeded ? (
                    <button
                      type="button"
                      className="opt"
                      onClick={() => {
                        setPop(null);
                        onOpenSettings?.(p.id);
                      }}
                    >
                      <Icon name="plug" size={14} />
                      <span className="grow muted">
                        {authNeeded
                          ? `Sign in to ${p.name}…`
                          : isCLIProvider(p)
                            ? `Configure ${p.name} CLI…`
                            : `Add API key for ${p.name}…`}
                      </span>
                    </button>
                  ) : filtered.length === 0 && isCLIProvider(p) && providerMatchesQuery ? (
                    <button type="button" className="opt" onClick={() => { setPop(null); onSelectModel(p.id, ""); }}>
                      <span className="grow">CLI default model</span>
                    </button>
                  ) : filtered.length === 0 ? (
                    <div className="faint model-metadata">
                      {q ? "No matching models" : "No models reported"}
                    </div>
                  ) : (
                    filtered.map((m) => {
                      const selected = p.id === currentProvider?.id && m === displayModel;
                      return (
                        <button
                          key={`${p.id}:${m}`}
                          type="button"
                          className={`opt ${selected ? "on" : ""}`}
                          onClick={() => {
                            setPop(null);
                            onSelectModel(p.id, m);
                          }}
                        >
                          <span className="grow">{m}</span>
                          {selected && <Icon name="check" size={14} className="tick" />}
                        </button>
                      );
                    })
                  )}
                </div>
              );
            })
          )}
        </div>
        {hasMessages && (
          <>
            <div className="pop-sep" />
            <div
              className="faint menu-description"
            >
              Switching provider mid-thread hands off recent messages, the current diff and pinned
              instructions.
            </div>
          </>
        )}
      </Popover>

      <Popover
        anchor={effortBtnRef.current}
        open={pop === "effort"}
        side="top"
        onClose={() => setPop(null)}
      >
        <div className="pop-title">Reasoning effort</div>
        {supportedEfforts.map(({reasoningEffort: name, description}) => {
          const selected = effort === name;
          const detail = description ?? (currentProvider?.kind === "claude" ? effortDescriptions[name] : undefined);
          return (
            <button
              key={name}
              type="button"
              className={`opt menu-effort ${selected ? "on" : ""}`}
              aria-pressed={selected}
              onClick={() => {
                setPop(null);
                onChangeEffort?.(name);
              }}
            >
              <EffortBars level={barLevel(name)} count={supportedEfforts.length} />
              <span className="grow">
                {effortLabel(name)}
                {detail && <span className="sub">{detail}</span>}
              </span>
              {selected && <Icon name="check" size={14} className="tick" />}
            </button>
          );
        })}
      </Popover>

      <Popover anchor={speedBtnRef.current} open={pop === "speed"} side="top" onClose={() => setPop(null)}>
        <div className="pop-title">Speed</div>
        {speedOptions.map((tier) => (
          <button key={tier.id} type="button" className={`opt menu-effort ${activeSpeed.id === tier.id ? "on" : ""}`}
            aria-pressed={activeSpeed.id === tier.id} onClick={() => { onChangeTier(tier.id); setPop(null); }}>
            <span className="grow">
              {tier.name}
              {tier.description && <span className="sub">{tier.description}</span>}
            </span>
            {activeSpeed.id === tier.id && <Icon name="check" size={14} className="tick" />}
          </button>
        ))}
      </Popover>

      <Popover
        anchor={ctxBtnRef.current}
        open={pop === "ctx"}
        side="top"
        align="right"
        onClose={() => setPop(null)}
      >
        <div className="ctx-pop">
          <div className="pop-title flush-padding">
            Context window · {formatTokens(ctxUsed)} / {formatTokens(ctxWindow)}
          </div>
          <div className="ctx-stack">
            <div style={{ width: `${ctxPct}%`, background: ctxPct >= 80 ? "var(--amber)" : "var(--accent)" }} />
          </div>
          <div className="ctx-legend">
            <i className="legend-accent" />
            <span>Context</span>
            <span>{formatTokens(ctxUsed)}</span>
            <i className="legend-muted" />
            <span>Input</span>
            <span>{formatTokens(usage?.inputTokens || 0)}</span>
            <i className="legend-green" />
            <span>Output</span>
            <span>{formatTokens(usage?.outputTokens || 0)}</span>
            {(usage?.cachedTokens || 0) > 0 && (
              <>
                <i className="legend-violet" />
                <span>Cached</span>
                <span>{formatTokens(usage?.cachedTokens || 0)}</span>
              </>
            )}
          </div>
          {canCompact && (
            <>
              <div className="pop-sep context-divider" />
              <Button
                size="sm"
                variant="outline"
                className="full-action"
                onClick={() => {
                  setPop(null);
                  onCompact?.();
                }}
              >
                Compact context
              </Button>
            </>
          )}
        </div>
      </Popover>

      <Popover
        anchor={modeBtnRef.current}
        open={pop === "mode"}
        className="permissions-popover"
        side="top"
        onClose={() => setPop(null)}
      >
        <div className="pop-title">Permissions</div>
        {modes.map((key) => {
          const info = approvalModeInfo(key, currentProvider);
          return (
            <button
              key={key}
              type="button"
              aria-pressed={effectiveMode === key}
              className={[`opt ${effectiveMode === key ? "on" : ""}`, "menu-wide"].filter(Boolean).join(" ")}
              onClick={() => {
                setPop(null);
                onChangeMode(key);
              }}
            >
              <Icon name={info.icon} size={14} />
              <span className="grow">
                {info.name}
                <span className="sub">{info.desc}</span>
              </span>
              {effectiveMode === key && <Icon name="check" size={14} className="tick" />}
            </button>
          );
        })}
      </Popover>

      <Popover
        anchor={wtBtnRef.current}
        open={pop === "worktree"}
        side="top"
        onClose={() => setPop(null)}
      >
        <div className="pop-title">Where the agent works</div>
        <button
          type="button"
          className={[`opt ${isolated ? "on" : ""}`, "menu-wide"].filter(Boolean).join(" ")}
          disabled={!canIsolate}
          onClick={() => {
            setPop(null);
            onChangeIsolated(true);
          }}
        >
          <Icon name="layers" size={14} />
          <span className="grow">
            New worktree
            <span className="sub">
              Isolated branch <span className="mono">hunklo/task-…</span> from{" "}
              {branchName || "HEAD"}. Safe for parallel threads.
            </span>
          </span>
          {isolated && <Icon name="check" size={14} className="tick" />}
        </button>
        <button
          type="button"
          className={`opt ${!isolated ? "on" : ""}`}
          disabled={!canIsolate}
          onClick={() => {
            setPop(null);
            onChangeIsolated(false);
          }}
        >
          <Icon name="folder" size={14} />
          <span className="grow">
            Local checkout
            <span className="sub">
              Edits your working tree on {branchName || "current branch"} directly.
            </span>
          </span>
          {!isolated && <Icon name="check" size={14} className="tick" />}
        </button>
        {!canIsolate && (
          <>
            <div className="pop-sep" />
            <div className="faint menu-description">
              Start a new thread to switch between local checkout and an isolated worktree.
            </div>
          </>
        )}
      </Popover>
    </div>
  );
}
