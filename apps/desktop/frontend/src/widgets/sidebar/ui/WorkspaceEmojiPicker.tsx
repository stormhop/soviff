import { lazy, Suspense, useState } from "react";
import { SmilePlus, X } from "lucide-react";
import { useLanguage } from "../../../shared/i18n/language";
import { msg } from "../../../shared/i18n/use-translate";
import { Button } from "../../../shared/ui/button";
import { Hint } from "../../../shared/ui/Hint";
import { Popover, PopoverContent, PopoverTrigger } from "../../../shared/ui/popover";
import "./workspace-emoji-picker.css";

const EmojiPicker = lazy(() => import("emoji-picker-react"));
const loadRussian = () => import("emoji-picker-react/data/emojis-ru");

export function WorkspaceEmojiPicker({ emoji, onChange, disabled }: {
  emoji: string;
  onChange: (emoji: string) => void;
  disabled: boolean;
}) {
  const language = useLanguage();
  const [open, setOpen] = useState(false);
  const label = msg("Choose emoji");
  const search = msg("Search emojis");
  const loading = msg("Loading emojis…");
  function choose(value: string) {
    onChange(value);
    setOpen(false);
  }

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <Hint label={label}>
        <PopoverTrigger asChild>
          <Button type="button" variant="outline" size="icon-sm" className="text-lg" aria-label={label} disabled={disabled}>
            {emoji || <SmilePlus className="text-muted-foreground" />}
          </Button>
        </PopoverTrigger>
      </Hint>
      <PopoverContent align="start" collisionPadding={8} tone="panel" aria-label={label}
        className="flex h-[min(360px,var(--radix-popover-content-available-height))] w-[min(336px,var(--radix-popover-content-available-width))] flex-col bg-popover">
        <div className="min-h-0 flex-1">
          <Suspense fallback={<div role="status" className="p-3 text-ui text-muted-foreground">{loading}</div>}>
            <EmojiPicker
              className="ws-emoji-picker"
              columns={9}
              width="100%"
              height="100%"
              previewConfig={{ showPreview: false }}
              emojiData={language === "ru" ? loadRussian : undefined}
              labels={{
                searchPlaceholder: search,
                searchLabel: search,
                searchClear: msg("Clear search"),
                searchResultsNone: msg("No results"),
                searchResultsOne: msg("1 emoji found"),
                searchResultsMany: msg("Emojis found: %n"),
                categoryNavigation: msg("Emoji categories"),
                loading,
                loadingError: msg("Failed to load emojis"),
                retryLoading: msg("Retry"),
                skinToneNeutral: msg("Default skin tone"),
                skinToneLight: msg("Light skin tone"),
                skinToneMediumLight: msg("Medium-light skin tone"),
                skinToneMedium: msg("Medium skin tone"),
                skinToneMediumDark: msg("Medium-dark skin tone"),
                skinToneDark: msg("Dark skin tone"),
              }}
              onEmojiClick={(selection) => choose(selection.emoji)}
            />
          </Suspense>
        </div>
        {emoji && (
          <div className="border-t border-border p-1">
            <Button type="button" variant="ghost-muted" size="sm" className="w-full text-ui" onClick={() => choose("")}>
              <X />{msg("Remove emoji")}
            </Button>
          </div>
        )}
      </PopoverContent>
    </Popover>
  );
}
