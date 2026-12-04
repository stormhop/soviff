import { useEffect, useMemo, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { ArrowUp, CornerDownRight, File, ListEnd, PencilRuler, Plus, Square, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Hint } from "@/components/ui/Hint";
import { QueuedMessages } from "./QueuedMessages";
import { Popover, PopoverTrigger, PopoverContent } from "@/components/ui/popover";
import { chatCommands } from "./model/slash-commands";
import { useSettingsStore } from "../../../entities/settings/model/settings-store";
import { useThreadsStore } from "../../../entities/session/model/threads-store";
import type { MessagePayload, Attachment } from "../../../entities/session/model/types";
import { availableModes, normalizeMode } from "../../../entities/harness/model/types";
import { api } from "../../../shared/api/client";
import { formatNativeChatFileReference, mentionedFileTokens } from "./model/file-references";
import { NativeChatComposerToolbar, type NativeChatComposerControl } from "./NativeChatComposerToolbar";
import { NativeChatComposerPrimaryButton } from "./NativeChatComposerPrimaryButton";
import { NativeChatComposerModeChip } from "./NativeChatComposerModeChip";
import { NativeChatContextUsageRing } from "./NativeChatContextUsageRing";
import { NativeChatPromptEditor } from "./NativeChatPromptEditor";
import { NativeChatPromptPill } from "./NativeChatPromptPill";
import { SessionOptions } from "./SessionOptions";
import { NativeChatDictationButton } from "./NativeChatDictationButton";
import { PermissionPicker } from "./PermissionPicker";
import type { NativeChatComposerProps } from "./model/types";
import "./composer.css";

export function NativeChatComposer(props: NativeChatComposerProps) {
  const { threadId, repo, workspaceId, value, onChange, onAttach, onAttachmentError, onSend, onStop,
    running, disabled = false, hasMessages = false, providers, providerId, modelCatalog, usage, mode,
    onCompact, onConversationCommand, attachments, queued, onQueue, onRemoveQueued, onRemoveAttachment } = props;
  const sendWithModifier = useSettingsStore(s => s.settings.chatSendWithModifier);
  const historyIndex = useRef(-1);
  const servers = useSettingsStore(s => s.settings.mcpServers);
  async function updateQueue(data: {prompt?: string; ids?: string[]; id?: string}, route = "queue/update") {
    try {
      await api(route, {threadId, ...data});
      return true;
    } catch (error) {
      onAttachmentError(String(error));
      return false;
    }
  }
  function steerQueued(id: string) {
    void updateQueue({id}, "queue/steer");
  }
  const [attachOpen, setAttachOpen] = useState(false);
  const [mcpOpen, setMcpOpen] = useState(false);
  const [dismissed, setDismissed] = useState<string | null>(null);
  const [slashIdx, setSlashIdx] = useState(0);
  const localInputRef = useRef<HTMLElement>(null);
  const taRef = props.inputRef ?? localInputRef;
  const insertDictatedText = useRef<((text: string) => boolean) | null>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  const focusComposer = () => taRef.current?.focus();
  const mention = value.match(/(?:^|\s)@([^\s@]*)$/);
  const prefix = mention?.[1] || "";
  const mentionQuery = useQuery({
    queryKey: ["project-files", workspaceId,repo, prefix], enabled: Boolean(repo && mention),
    queryFn: ({ signal }) => api<string[]>("project/files", { repo, workspaceId,path: prefix }, signal),
  });
  const mentions = (mention && dismissed !== value) ? mentionQuery.data || [] : [];
  const files = new Map(attachments.filter(a => a.kind === "file" || a.kind === "folder")
    .map(a => [formatNativeChatFileReference(a.label), a.label]));
  const mentioned = mentionedFileTokens(value);
  const separateAttachments = attachments.filter(a => !files.has(formatNativeChatFileReference(a.label)) || !mentioned.has(formatNativeChatFileReference(a.label)));
  async function attachFile(path: string, fromMention = true) {
    try {
      const file = await api<Attachment>("project/attachment", { repo, workspaceId,path });
      onAttach(file, fromMention ? value : undefined);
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
  const currentProvider =
    providers.find((p) => p.id === providerId) ||
    providers.find((p) => p.ready) ||
    providers[0];
  const canSteer = ["codex","claude","fake"].includes(currentProvider?.kind || "");
  const permissionProvider = modelCatalog.catalogs[providerId]?.claudeAuto && currentProvider?.capabilities ? {...currentProvider,capabilities:{...currentProvider.capabilities,modes:["ask","accept-edits","auto","full-access","own"]}} : currentProvider;
  const modes = availableModes(permissionProvider);
  const effectiveMode = normalizeMode(mode, permissionProvider);
  const ctxWindow = usage?.contextWindow || 0;
  const canCompact = Boolean(currentProvider?.capabilities?.compact && onCompact && hasMessages);
  const busy = running;
  const showStop = running && !value.trim();

  const availableSlashCommands = useMemo(() => chatCommands(currentProvider?.kind || "", !!currentProvider?.capabilities?.plan,canCompact,hasMessages,running,providers.filter(p=>p.ready).length>1),[currentProvider,canCompact,hasMessages,running,providers]);

  const queueFollowups = useSettingsStore(s => s.settings.chatQueueFollowups);
  const skillAgent = currentProvider?.kind;
  const skillQuery = useQuery({
    queryKey: ["composer-skills", repo, workspaceId, skillAgent],
    enabled: Boolean(repo && (skillAgent === "claude" || skillAgent === "codex") && /[$/]/.test(value)),
    queryFn: ({signal}) => api<string[]>("project/skills", {repo, workspaceId, provider: skillAgent}, signal),
  });
  const skills = useMemo(() => (skillQuery.data || []).map(name => (skillAgent === "codex" ? "$" : "/") + name), [skillQuery.data, skillAgent]);
  const slashPrefix = value.match(/(?:^|\s)([$/][^\s/]*)$/)?.[1];
  const slashMatches = useMemo(() => {
    if (!slashPrefix || dismissed === value) return [];
    const commands = value === slashPrefix ? availableSlashCommands : [];
    const query = slashPrefix.slice(1).toLowerCase();
    return [...commands.filter(c => c.cmd.startsWith(slashPrefix.toLowerCase())),
      ...skills.filter(token => token.slice(1).toLowerCase().startsWith(query) && !commands.some(c => c.cmd === token))
        .map(cmd => ({cmd, desc: "Workspace skill"}))];
  }, [slashPrefix, dismissed, value, availableSlashCommands, skills]);

  async function attachLocal(file: File) {
    if (file.type.startsWith("image/")) {
      if (!currentProvider?.capabilities?.images) { onAttachmentError("This provider does not accept images"); return; }
      await attachImage(file);
      return;
    }
    try {
      if (file.size > 64000) throw new Error("Text attachments must fit within 64,000 bytes");
      const content = new TextDecoder("utf-8", {fatal:true}).decode(await file.arrayBuffer());
      if (content.includes("\0")) throw new Error("Choose a text file");
      onAttach({kind:"file", label:file.name, path:file.name, content});
    } catch (error) { onAttachmentError(String(error)); }
  }
  function applySlash(cmd: string) {
    if(cmd === "/mcp"){onChange("");setMcpOpen(true);return;}
    if(["/clear","/fork","/btw","/side","/handoff"].includes(cmd)){onChange("");onConversationCommand(cmd);return;}
    if (cmd === "/compact") {
      onChange("");
      onCompact?.();
      return;
    }
    onChange(value.slice(0, value.length - (slashPrefix?.length || 0)) + cmd + " ");
    requestAnimationFrame(() => taRef.current?.focus());
  }

  function submit(alternate = false) {
    const trimmed = value.trim();
    if (!trimmed) return;
    if (trimmed === "/handoff" && availableSlashCommands.some(c => c.cmd === trimmed)) { onChange(""); onConversationCommand(trimmed); return; }
    const side=trimmed.match(/^(\/side|\/btw)(?:\s+([\s\S]*))?$/i);
    if(side && availableSlashCommands.some(c=>c.cmd===side[1])){onChange("");onConversationCommand(side[1],side[2]);return;}
    if (busy) {
      onQueue(trimmed, canSteer && (alternate ? queueFollowups : !queueFollowups) ? "steer" : "queue");
      return;
    }
    onSend(trimmed);
  }


  const finishAttach = (action: () => void) => { setAttachOpen(false); action(); };
  const attach = <Popover open={attachOpen} onOpenChange={setAttachOpen}>
    <PopoverTrigger asChild><Button type="button" variant="ghost" size="icon-sm" aria-label="Attach file" disabled={disabled}><Plus className="size-4"/></Button></PopoverTrigger>
    <PopoverContent side="top" align="start" className="flex w-56 flex-col items-stretch p-1">
      <Button variant="ghost" size="menu" className="justify-start" onClick={() => finishAttach(() => fileInput.current?.click())}>Attach file…</Button>
      <Button variant="ghost" size="menu" className="justify-start" onClick={() => finishAttach(() => {onChange(value + (value && !/\s$/.test(value) ? " @" : "@")); focusComposer();})}>Project file</Button>
      {props.onAttachDiff && <Button variant="ghost" size="menu" className="justify-start" onClick={() => finishAttach(props.onAttachDiff!)}>Current diff</Button>}
      {!!props.commentCount && props.onAttachComments && <Button variant="ghost" size="menu" className="justify-start" onClick={() => finishAttach(props.onAttachComments!)}>Review comments</Button>}
    </PopoverContent>
  </Popover>;
  const left: NativeChatComposerControl[] = [
    {id:"attach", priority:6, content:attach},
    {id:"permissions", priority:5, content:<PermissionPicker mode={effectiveMode} modes={modes} onSelect={props.onChangeMode} focusComposer={focusComposer}/>},
  ];
  const planPrefix = currentProvider?.capabilities?.plan ? value.match(/^\/plan\s/)?.[0] || "" : "";
  if (planPrefix) left.push({id:"plan", priority:4, content:<NativeChatComposerModeChip icon={PencilRuler} label="Plan" exitLabel="Exit plan mode" onExit={() => {onChange(value.slice(planPrefix.length)); focusComposer();}}/>});
  const right: NativeChatComposerControl[] = [{id:"model", content:<SessionOptions {...props} focusComposer={focusComposer}/>}];
  if (currentProvider?.capabilities?.contextWindow && usage && ctxWindow > 0) right.push({id:"context", priority:0,
    content:<NativeChatContextUsageRing usage={usage} onCompact={canCompact ? onCompact : undefined}/>});
  right.push({id:"dictation", content:<NativeChatDictationButton inputRef={taRef} insertTextRef={insertDictatedText} disabled={disabled} onError={onAttachmentError}/>});
  const [modifier, setModifier] = useState(false);
  useEffect(() => {
    if (!running || !canSteer) return;
    const update = (event: KeyboardEvent) => setModifier(event.metaKey || event.ctrlKey);
    const clear = () => setModifier(false);
    window.addEventListener("keydown", update);
    window.addEventListener("keyup", update);
    window.addEventListener("blur", clear);
    return () => {
      window.removeEventListener("keydown", update);
      window.removeEventListener("keyup", update);
      window.removeEventListener("blur", clear);
      clear();
    };
  }, [running, canSteer]);
  const steerHead = showStop && modifier && canSteer && !!queued.length;
  const steering = running && canSteer && (modifier && !sendWithModifier ? queueFollowups : !queueFollowups);
  const action = steerHead ? "Steer queued" : showStop ? "Stop" : steering ? "Steer" : running ? "Queue" : "Send";
  const PrimaryIcon = steerHead ? CornerDownRight : showStop ? Square : steering ? CornerDownRight : running ? ListEnd : ArrowUp;
  const entries = mentions.length ? mentions.map(path => ({label:path, detail:"", select:() => void attachFile(path)}))
    : slashMatches.map(command => ({label:command.cmd, detail:command.desc, select:() => applySlash(command.cmd)}));

  return <section data-composer-field className="@container/composer-field shrink-0 bg-chat-pane">
    <div className="native-chat-composer-gutter pt-2 pb-4">
      <div className="relative mx-auto w-full max-w-(--chat-content-max-width)">
        <QueuedMessages queued={queued} onEdit={(id, prompt) => updateQueue({id, prompt})}
          onReorder={ids => void updateQueue({ids})} onRemove={onRemoveQueued}
          onSteer={canSteer ? steerQueued : undefined}/>
        <div className="native-chat-composer-card group/composer rounded-xl border border-chat-composer-border bg-chat-composer-surface p-1.5 shadow-xs"
            onDragOver={e => e.preventDefault()}
            onDropCapture={e => {
              const path = e.dataTransfer.getData("application/x-hunklo-path");
              if (!path && !e.dataTransfer.files.length) return;
              e.preventDefault(); e.stopPropagation();
              if (disabled) return;
              if (path) void attachFile(path, false);
              else Array.from(e.dataTransfer.files).forEach(file => void attachLocal(file));
            }}
        >
          <input type="file" ref={fileInput} hidden multiple onChange={event => {
            Array.from(event.target.files || []).forEach(file => void attachLocal(file));
            event.target.value = "";
          }}/>
          {separateAttachments.length > 0 && <div className="mb-2 flex flex-wrap gap-2 px-1 pt-1.5">{separateAttachments.map(a =>
            <NativeChatPromptPill key={a.id} icon={File} label={a.label} selected={false} trailing={<button type="button" aria-label={`Remove attachment ${a.label}`} onClick={() => onRemoveAttachment(a.id)}><X className="size-3"/></button>}/>
          )}</div>}
          {entries.length > 0 && <div role="listbox" aria-label={mention ? "Project files" : "Commands and skills"} className="absolute inset-x-0 bottom-full z-30 mb-1 flex max-h-60 flex-col gap-0.5 overflow-y-auto rounded-md border border-floating-border bg-floating-surface p-1 shadow-floating">
            {entries.map((entry,i) => <button key={entry.label} role="option" aria-selected={i === slashIdx % entries.length} type="button" onMouseDown={e => e.preventDefault()} onMouseEnter={() => setSlashIdx(i)} onClick={entry.select} className="flex items-center gap-2 rounded-sm px-2 py-1 text-left text-sm aria-selected:bg-accent">
              <span className="truncate font-mono">{entry.label}</span><span className="truncate text-xs text-muted-foreground">{entry.detail}</span>
            </button>)}
          </div>}
          {mcpOpen && <div role="dialog" aria-label="MCP servers" className="absolute bottom-full z-30 rounded-md border border-border bg-popover p-2 text-sm">
            <Button size="xs" variant="ghost" onClick={() => setMcpOpen(false)}>Close</Button>
            {servers.length ? servers.map(s => <div key={s.name}>{s.name} · {s.enabled ? "Enabled" : "Disabled"}</div>) : "No MCP servers configured"}
          </div>}
          <div
            onPasteCapture={e => {
              const file = Array.from(e.clipboardData.files).find(f=>f.type.startsWith("image/"));
              if (file) {e.preventDefault(); e.stopPropagation(); if (!disabled) void attachLocal(file);}
            }}
            onKeyDownCapture={(e) => {
              if(e.defaultPrevented || e.nativeEvent.isComposing || disabled) return;
              if (e.key === "Escape" && document.querySelector('[data-state="open"][role="dialog"], [data-state="open"][role="menu"]')) return;
              if(e.key === "Escape" && (mentions.length || slashMatches.length)) {
                e.preventDefault(); e.stopPropagation(); setDismissed(value); return;
              }
              if(e.key==="Enter" && (e.metaKey || e.ctrlKey) && !value && queued[0] && canSteer) {e.preventDefault(); e.stopPropagation(); void updateQueue({id:queued[0].id},"queue/steer"); return;}
              if((e.key==="ArrowUp" || e.key==="ArrowDown") && (!value || historyIndex.current>=0)) {
                const state=useThreadsStore.getState();
                const history=(state.itemIdsByThread[threadId] || []).map(id=>state.itemsById[id]).filter(it=>it.kind==="user_message").reverse();
                if(history.length) {
                  e.preventDefault(); e.stopPropagation();
                  historyIndex.current=Math.max(-1,Math.min(history.length-1,historyIndex.current+(e.key==="ArrowUp" ? 1 : -1)));
                  onChange((history[historyIndex.current]?.payload as MessagePayload | undefined)?.text || "");
                  return;
                }
              }
              if (entries.length && !e.shiftKey && ["Tab", "Enter", "ArrowDown", "ArrowUp"].includes(e.key)) {
                e.preventDefault();
                e.stopPropagation();
                if (e.key === "ArrowDown" || e.key === "ArrowUp") {
                  const delta = e.key === "ArrowDown" ? 1 : -1;
                  setSlashIdx(index => (index + delta + entries.length) % entries.length);
                } else {
                  entries[slashIdx % entries.length].select();
                }
                return;
              }
              if (e.key === "Enter" && !e.shiftKey && (!sendWithModifier || e.metaKey || e.ctrlKey)) {
                e.preventDefault(); e.stopPropagation();
                submit(!sendWithModifier && (e.ctrlKey || e.metaKey));
              } else if (e.key === "Escape" && running) {
                e.preventDefault(); e.stopPropagation();
                onStop();
              }
            }}
          >
            <NativeChatPromptEditor value={value.slice(planPrefix.length)} inputRef={taRef} insertTextRef={insertDictatedText} disabled={disabled} skills={skills} files={files} onChange={text => {historyIndex.current=-1; setSlashIdx(0); setDismissed(null); onChange(planPrefix + text);}}/>
          </div>
          <div className="flex flex-wrap items-center gap-2 pt-0.5">
            <NativeChatComposerToolbar left={left} right={right} focusComposer={focusComposer} primary={
              <Hint label={action}><NativeChatComposerPrimaryButton variant={action === "Stop" ? "secondary" : "default"} aria-label={action} disabled={!showStop && (!value.trim() || disabled)} focusComposer={focusComposer} onClick={event => { if (event.detail > 1) return; if (steerHead) void updateQueue({id:queued[0].id},"queue/steer"); else if (showStop) onStop(); else submit(!sendWithModifier && (event.ctrlKey || event.metaKey)); }}>
                <PrimaryIcon className={action === "Stop" ? "size-3.5 fill-current" : "size-4"}/>
              </NativeChatComposerPrimaryButton></Hint>
            }/>
          </div>
        </div>
      </div>
    </div>
  </section>;
}
