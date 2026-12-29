import { useEffect, useMemo, useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import {
  Bookmark,
  Pencil,
  Pin,
  Plus,
  Search,
  Trash2,
  X,
} from "lucide-react";
import { api } from "../../shared/api/client";
import { msg as translate } from "../../shared/i18n/use-translate";
import { osPlatform } from "../../app/platform";
import { Popover, PopoverContent, PopoverTrigger } from "../../shared/ui/popover";
import { Button } from "../../shared/ui/button";
import { Input } from "../../shared/ui/input";
import { Textarea } from "../../shared/ui/input";
import { SelectField } from "../../shared/ui/select";
import { Hint } from "../../shared/ui/Hint";
import {
  filterCommitTemplates,
  inferTemplateMode,
  isCommitMessageSaved,
  suggestTemplateLabel,
  templateFromMessage,
  type CommitTemplate,
  type CommitTemplateContext,
  type CommitTemplateMode,
} from "./commit-templates";

export type TemplatePopoverView =
  | { mode: "list" }
  | { mode: "form"; editingId?: string; prefillText?: string; closeOnSave?: boolean };

const TEMPLATE_VARIABLES = ["{{branch-tail}}", "{{ticket}}", "{{branch}}", "{{project}}"] as const;

export function CommitTemplatesPopover({
  open,
  onOpenChange,
  view,
  onViewChange,
  templates,
  projectId,
  projectName,
  spaceScope,
  spaceLabel,
  currentMessage,
  ctx,
  disabled,
  menuWidth,
  onApply,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  view: TemplatePopoverView;
  onViewChange: (view: TemplatePopoverView) => void;
  templates: CommitTemplate[];
  projectId: string;
  projectName: string;
  spaceScope: string;
  spaceLabel: string;
  currentMessage: string;
  ctx: CommitTemplateContext;
  disabled?: boolean;
  menuWidth: number;
  onApply: (template: CommitTemplate) => void;
}) {
  const client = useQueryClient();
  const [search, setSearch] = useState("");
  const [label, setLabel] = useState("");
  const [text, setText] = useState("");
  const [scope, setScope] = useState(projectId || "global");
  const [mode, setMode] = useState<CommitTemplateMode>("replace");
  const [pinned, setPinned] = useState(false);
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState("");
  const textRef = useRef<HTMLTextAreaElement>(null);

  const projectTemplates = useMemo(
    () => templates.filter((item) => item.scope !== "global" && item.scope !== spaceScope),
    [templates, spaceScope],
  );
  const spaceTemplates = useMemo(
    () => templates.filter((item) => item.scope === spaceScope),
    [templates, spaceScope],
  );
  const globalTemplates = useMemo(
    () => templates.filter((item) => item.scope === "global"),
    [templates],
  );

  const filteredProject = useMemo(
    () => filterCommitTemplates(projectTemplates, search),
    [projectTemplates, search],
  );
  const filteredSpace = useMemo(
    () => filterCommitTemplates(spaceTemplates, search),
    [spaceTemplates, search],
  );
  const filteredGlobal = useMemo(
    () => filterCommitTemplates(globalTemplates, search),
    [globalTemplates, search],
  );

  const editingTemplate = useMemo(
    () =>
      view.mode === "form" && view.editingId
        ? templates.find((item) => item.id === view.editingId) ?? null
        : null,
    [view, templates],
  );

  useEffect(() => {
    if (!open) {
      setSearch("");
      setFormError("");
      return;
    }
    if (view.mode === "form") {
      setFormError("");
      if (editingTemplate) {
        setLabel(editingTemplate.label);
        setText(editingTemplate.text);
        setScope(editingTemplate.scope);
        setMode(editingTemplate.mode);
        setPinned(editingTemplate.pinned);
      } else {
        const seed = view.prefillText ?? "";
        setLabel(suggestTemplateLabel(seed));
        setText(seed);
        setScope(projectId || "global");
        setMode(inferTemplateMode(seed));
        setPinned(false);
      }
    }
  }, [open, view, editingTemplate, projectId]);

  const trimmedDraft = currentMessage.trim();
  const canQuickSaveDraft =
    !!trimmedDraft &&
    !trimmedDraft.startsWith("/") &&
    !isCommitMessageSaved(currentMessage, templates, ctx);

  async function persist(op: "save" | "delete", item: CommitTemplate) {
    if (saving) return false;
    setSaving(true);
    setFormError("");
    try {
      await api("commit-templates/" + op, { commitTemplate: item });
      await client.invalidateQueries({ queryKey: ["commit-templates"] });
      return true;
    } catch (err) {
      setFormError(err instanceof Error ? err.message : String(err));
      return false;
    } finally {
      setSaving(false);
    }
  }

  async function handleFormSubmit(event: React.FormEvent) {
    event.preventDefault();
    const next: CommitTemplate = {
      id: editingTemplate?.id ?? crypto.randomUUID(),
      scope: scope || projectId || "global",
      label: label.trim(),
      text,
      mode,
      pinned,
      sortOrder: editingTemplate?.sortOrder ?? templates.length,
    };
    const ok = await persist("save", next);
    if (ok) {
      if (view.mode === "form" && view.closeOnSave) {
        onOpenChange(false);
      }
      onViewChange({ mode: "list" });
    }
  }

  function insertVariable(token: string) {
    const el = textRef.current;
    if (!el) {
      setText((prev) => prev + token);
      return;
    }
    const start = el.selectionStart ?? text.length;
    const end = el.selectionEnd ?? text.length;
    const next = text.slice(0, start) + token + text.slice(end);
    setText(next);
    requestAnimationFrame(() => {
      el.focus();
      const caret = start + token.length;
      el.setSelectionRange(caret, caret);
    });
  }

  const shortcutHint = osPlatform === "mac" ? "⌘/" : "Ctrl+/";
  const badgeCount = projectTemplates.length + spaceTemplates.length || globalTemplates.length;

  function renderTemplateRow(item: CommitTemplate) {
    return (
      <div
        key={item.id}
        className="scm-tpl-item"
        data-pinned={item.pinned || undefined}
      >
        <button
          type="button"
          className="scm-tpl-item-main"
          onClick={() => {
            onApply(item);
            onOpenChange(false);
          }}
        >
          <span className="scm-tpl-item-head">
            <span className="scm-tpl-item-label">{item.label}</span>
            {item.mode === "prefix" && (
              <span className="scm-tpl-mode">{translate("Prefix")}</span>
            )}
          </span>
          <span className="scm-tpl-item-text">{item.text}</span>
        </button>
        <span className="scm-tpl-item-actions">
          <Hint label={item.pinned ? translate("Unpin template") : translate("Pin template")}>
            <button
              type="button"
              className="scm-tpl-act"
              data-active={item.pinned || undefined}
              aria-label={
                (item.pinned ? translate("Unpin ") : translate("Pin ")) + item.label
              }
              disabled={saving}
              onClick={() => void persist("save", { ...item, pinned: !item.pinned })}
            >
              <Pin fill={item.pinned ? "currentColor" : "none"} />
            </button>
          </Hint>
          <Hint label={translate("Edit template")}>
            <button
              type="button"
              className="scm-tpl-act"
              aria-label={translate("Edit ") + item.label}
              disabled={saving}
              onClick={() => onViewChange({ mode: "form", editingId: item.id })}
            >
              <Pencil />
            </button>
          </Hint>
          <Hint label={translate("Delete template")}>
            <button
              type="button"
              className="scm-tpl-act danger"
              aria-label={translate("Delete ") + item.label}
              disabled={saving}
              onClick={() => void persist("delete", item)}
            >
              <Trash2 />
            </button>
          </Hint>
        </span>
      </div>
    );
  }

  return (
    <Popover open={open} onOpenChange={onOpenChange}>
      <Hint label={translate("Commit templates ({{shortcut}})", { shortcut: shortcutHint })}>
        <PopoverTrigger asChild>
          <button
            type="button"
            className="scm-tpl-trigger"
            aria-label={translate("Commit templates")}
            disabled={disabled}
            onClick={() => {
              if (!open) onViewChange({ mode: "list" });
            }}
          >
            <Bookmark className="size-3.5" />
            {badgeCount > 0 && <span className="scm-tpl-count">{badgeCount}</span>}
          </button>
        </PopoverTrigger>
      </Hint>
      <PopoverContent
        side="top"
        align="start"
        sideOffset={6}
        collisionPadding={8}
        tone="menu"
        className="scm-tpl-popover p-0"
        style={{ width: Math.max(256, menuWidth) }}
      >
        {view.mode === "form" ? (
          <form className="scm-tpl-form" onSubmit={(event) => void handleFormSubmit(event)}>
            <div className="scm-tpl-form-head">
              <span>
                {editingTemplate
                  ? translate("Edit commit template")
                  : translate("New commit template")}
              </span>
              <button
                type="button"
                className="scm-tpl-act"
                aria-label={translate("Back to templates")}
                onClick={() => onViewChange({ mode: "list" })}
              >
                <X />
              </button>
            </div>
            <label className="scm-tpl-field">
              <span>{translate("Label")}</span>
              <Input
                autoFocus
                required
                className="h-7 text-xs"
                placeholder={translate("e.g. UI feature")}
                value={label}
                onChange={(event) => setLabel(event.target.value)}
              />
            </label>
            <label className="scm-tpl-field">
              <span>{translate("Template text")}</span>
              <Textarea
                ref={textRef}
                variant="code"
                required
                rows={3}
                className="min-h-14 text-xs"
                placeholder={translate("feat(ui): ")}
                value={text}
                onChange={(event) => setText(event.target.value)}
              />
            </label>
            <div className="scm-tpl-vars" aria-label={translate("Template variables")}>
              {TEMPLATE_VARIABLES.map((token) => (
                <button
                  key={token}
                  type="button"
                  className="scm-tpl-var"
                  onClick={() => insertVariable(token)}
                >
                  +{token}
                </button>
              ))}
            </div>
            <div className="scm-tpl-form-grid">
              <div className="scm-tpl-field">
                <span>{translate("Scope")}</span>
                <SelectField
                  size="xs"
                  aria-label={translate("Scope")}
                  className="w-full min-w-0"
                  value={scope}
                  onValueChange={setScope}
                  options={[
                    ...(projectId
                      ? [
                          {
                            value: projectId,
                            label: projectName || translate("Project"),
                          },
                        ]
                      : []),
                    { value: spaceScope, label: `${translate("Space")}: ${spaceLabel}` },
                    { value: "global", label: translate("Global") },
                  ]}
                />
              </div>
              <div className="scm-tpl-field">
                <span>{translate("Insert mode")}</span>
                <SelectField
                  size="xs"
                  aria-label={translate("Insert mode")}
                  className="w-full min-w-0"
                  value={mode}
                  onValueChange={(value) =>
                    setMode(value === "prefix" ? "prefix" : "replace")
                  }
                  options={[
                    { value: "replace", label: translate("Replace") },
                    { value: "prefix", label: translate("Prefix") },
                  ]}
                />
              </div>
            </div>
            {formError && (
              <p role="alert" className="scm-tpl-error">
                {formError}
              </p>
            )}
            <div className="scm-tpl-form-actions">
              <Button
                type="button"
                size="xs"
                variant="outline"
                disabled={saving}
                onClick={() => onViewChange({ mode: "list" })}
              >
                {translate("Cancel")}
              </Button>
              <Button
                type="submit"
                size="xs"
                disabled={saving || !label.trim() || !text.trim()}
              >
                {translate("Save")}
              </Button>
            </div>
          </form>
        ) : (
          <div className="scm-tpl-menu">
            <div className="scm-tpl-search">
              <Search className="size-3.5 text-muted-foreground" />
              <input
                autoFocus
                type="search"
                aria-label={translate("Search commit templates")}
                placeholder={translate("Search templates…")}
                value={search}
                onChange={(event) => setSearch(event.target.value)}
              />
            </div>
            {canQuickSaveDraft && (
              <button
                type="button"
                className="scm-tpl-save-banner"
                onClick={() =>
                  onViewChange({ mode: "form", prefillText: templateFromMessage(currentMessage, ctx) })
                }
              >
                <Plus className="size-3.5" />
                <span className="scm-tpl-save-label">
                  {translate("Save current:")}
                </span>
                <span className="scm-tpl-save-preview">{trimmedDraft}</span>
              </button>
            )}
            <div className="scm-tpl-list scrollbar-sleek">
              {!filteredProject.length && !filteredSpace.length && !filteredGlobal.length ? (
                <div className="scm-tpl-empty">
                  <span>
                    {search.trim()
                      ? translate("No matching commit templates")
                      : translate("No saved commit templates yet")}
                  </span>
                </div>
              ) : (
                <>
                  {filteredProject.length > 0 && (
                    <div className="scm-tpl-group">
                      <div className="scm-tpl-group-label">
                        <span>{projectName || translate("Project")}</span>
                        <span>{filteredProject.length}</span>
                      </div>
                      {filteredProject.map(renderTemplateRow)}
                    </div>
                  )}
                  {filteredSpace.length > 0 && (
                    <div className="scm-tpl-group">
                      <div className="scm-tpl-group-label">
                        <span>{`${translate("Space")}: ${spaceLabel}`}</span>
                        <span>{filteredSpace.length}</span>
                      </div>
                      {filteredSpace.map(renderTemplateRow)}
                    </div>
                  )}
                  {filteredGlobal.length > 0 && (
                    <div className="scm-tpl-group">
                      <div className="scm-tpl-group-label">
                        <span>{translate("Global")}</span>
                        <span>{filteredGlobal.length}</span>
                      </div>
                      {filteredGlobal.map(renderTemplateRow)}
                    </div>
                  )}
                </>
              )}
              {formError && (
                <p role="alert" className="scm-tpl-error">
                  {formError}
                </p>
              )}
            </div>
            <div className="scm-tpl-footer">
              <button
                type="button"
                className="scm-tpl-new-btn"
                onClick={() =>
                  onViewChange({
                    mode: "form",
                    prefillText: trimmedDraft && !trimmedDraft.startsWith("/") ? templateFromMessage(currentMessage, ctx) : "",
                  })
                }
              >
                <Plus className="size-3.5" />
                <span>{translate("New template")}</span>
              </button>
              <span className="scm-tpl-hint">{shortcutHint}</span>
            </div>
          </div>
        )}
      </PopoverContent>
    </Popover>
  );
}

export function CommitTemplateSlashMenu({
  items,
  selectedIndex,
  projectName,
  onSelect,
}: {
  items: CommitTemplate[];
  selectedIndex: number;
  projectName: string;
  onSelect: (template: CommitTemplate) => void;
}) {
  if (!items.length) return null;
  return (
    <div
      className="scm-tpl-slash"
      role="listbox"
      aria-label={translate("Commit templates")}
    >
      <div className="scm-tpl-slash-head">
        <span>{projectName || translate("Commit templates")}</span>
        <span>↑↓ · Enter</span>
      </div>
      {items.map((item, index) => (
        <button
          key={item.id}
          type="button"
          role="option"
          aria-selected={index === selectedIndex}
          className="scm-tpl-slash-row"
          data-selected={index === selectedIndex || undefined}
          onMouseDown={(event) => {
            event.preventDefault();
            onSelect(item);
          }}
        >
          <span className="scm-tpl-slash-label">{item.label}</span>
          <span className="scm-tpl-slash-text">{item.text}</span>
        </button>
      ))}
    </div>
  );
}
