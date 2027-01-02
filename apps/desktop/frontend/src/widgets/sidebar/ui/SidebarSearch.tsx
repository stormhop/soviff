import { useSettingsStore } from "../../../entities/settings/model/settings-store";
import { getCommandShortcut, runCommand } from "../../../shared/commands";
import { msg } from "../../../shared/i18n/use-translate";
import { SearchIcon } from "../../../shared/ui/rail-icons";
import { Hint } from "../../../shared/ui/Hint";

export function SidebarSearch() {
  const shortcuts = useSettingsStore((s) => s.settings.shortcutOverrides);
  const keys = "jump-palette" in shortcuts ? shortcuts["jump-palette"][0] : getCommandShortcut("jump-palette");
  return (
    <Hint label={msg("Search")} keys={keys?.join(",")}>
      <button
        type="button"
        className="ws-search"
        aria-label={msg("Search")}
        aria-haspopup="dialog"
        onClick={() => runCommand("jump-palette")}
      >
        <SearchIcon />
      </button>
    </Hint>
  );
}
