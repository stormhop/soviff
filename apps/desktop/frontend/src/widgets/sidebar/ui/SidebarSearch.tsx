import { formatKeys } from "../../../app/platform";
import { useSettingsStore } from "../../../entities/settings/model/settings-store";
import { getCommandShortcut, runCommand } from "../../../shared/commands";
import { msg } from "../../../shared/i18n/use-translate";
import { SearchIcon } from "../../../shared/ui/rail-icons";

export function SidebarSearch() {
  const shortcuts = useSettingsStore((s) => s.settings.shortcutOverrides);
  const keys = "jump-palette" in shortcuts ? shortcuts["jump-palette"][0] : getCommandShortcut("jump-palette");
  return (
    <button
      type="button"
      className="ws-search"
      aria-label={msg("Search")}
      aria-haspopup="dialog"
      onClick={() => runCommand("jump-palette")}
    >
      <SearchIcon />
      <span className="truncate">{msg("Search")}</span>
      {!!keys?.length && <kbd>{formatKeys(keys)}</kbd>}
    </button>
  );
}
