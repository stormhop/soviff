import { useState } from "react";
import { Bookmark, Check, X } from "lucide-react";
import { msg } from "../../../shared/i18n/use-translate";
import { Button } from "../../../shared/ui/button";
import { Hint } from "../../../shared/ui/Hint";
import { Input } from "../../../shared/ui/input";
import { Popover, PopoverContent, PopoverTrigger } from "../../../shared/ui/popover";
import { TaskIconButton } from "../TaskMarkdown";
import { parseSearches, type MergeQuery, type SavedSearch } from "./filters";

export function SavedSearches({
  scope,
  text,
  options,
  apply,
}: {
  scope: string;
  text: string;
  options: MergeQuery;
  apply: (entry: SavedSearch) => void;
}) {
  const [open, show] = useState(false);
  const [name, rename] = useState("");
  const [saved, setSaved] = useState<SavedSearch[]>([]);
  const [error, fail] = useState(false);
  const key = "soviff.gitlab.saved-searches." + scope;
  const title = name.trim();
  const match = (entry: SavedSearch) =>
    entry.text === text.trim() && JSON.stringify(entry.options) === JSON.stringify(options);
  const existing = saved.find((entry) => entry.name === title);
  function refresh(visible: boolean) {
    show(visible);
    if (!visible) return;
    rename("");
    try {
      setSaved(parseSearches(localStorage.getItem(key)));
      fail(false);
    } catch {
      fail(true);
    }
  }
  function save(list: SavedSearch[]) {
    try {
      localStorage.setItem(key, JSON.stringify(list));
      setSaved(list);
      rename("");
      fail(false);
    } catch {
      fail(true);
    }
  }
  return (
    <Popover open={open} onOpenChange={refresh}>
      <Hint label={msg("Saved searches")}>
        <PopoverTrigger asChild>
          <Button size="icon-toolbar" variant="ghost-muted" aria-label={msg("Saved searches")}>
            <Bookmark />
          </Button>
        </PopoverTrigger>
      </Hint>
      <PopoverContent tone="menu" className="gl-filter-panel w-[320px] max-w-[94vw] p-0" align="end">
        <h3 className="p-3 text-ui font-medium">{msg("Saved searches")}</h3>
        {saved.length > 0 && (
          <div className="scrollbar-sleek max-h-[34vh] overflow-auto px-2 pb-2">
            {saved.map((entry) => (
              <div className="flex items-center" key={entry.name}>
                <Button
                  size="toolbar"
                  variant="ghost"
                  className="min-w-0 flex-1 justify-start"
                  onClick={() => {
                    apply(entry);
                    show(false);
                  }}
                >
                  <span className="truncate">{entry.name}</span>
                  {match(entry) && <Check className="ml-auto" />}
                </Button>
                <TaskIconButton
                  label={msg("Remove saved search {{name}}", { name: entry.name })}
                  onClick={() => save(saved.filter((item) => item !== entry))}
                >
                  <X />
                </TaskIconButton>
              </div>
            ))}
          </div>
        )}
        <form
          className="grid gap-2 border-t p-3"
          onSubmit={(event) => {
            event.preventDefault();
            if (title)
              save([{ name: title, text: text.trim(), options }, ...saved.filter((entry) => entry !== existing)]);
          }}
        >
          <label className="grid gap-2 text-xs text-muted-foreground">
            {msg("Save this search locally for this account and scope.")}
            <Input
              placeholder={msg("Search name")}
              aria-label={msg("Search name")}
              maxLength={70}
              value={name}
              density="compact"
              autoComplete="off"
              onChange={(e) => rename(e.target.value)}
            />
          </label>
          {error && (
            <span role="alert" className="text-xs text-destructive">
              {msg("Could not access saved searches.")}
            </span>
          )}
          <Button type="submit" size="toolbar" disabled={!title || (!!existing && match(existing))}>
            {existing ? msg("Update saved search") : msg("Save search")}
          </Button>
        </form>
      </PopoverContent>
    </Popover>
  );
}
