import type { ReactNode } from "react";
import { useState } from "react";
import { msg } from "../../../shared/i18n/use-translate";
import { SettingsSegmentedControl } from "./SettingsSegmentedControl";

const panels = {
  shell: "Shell",
  appearance: "Appearance",
  rendering: "Rendering",
  interaction: "Interaction",
  sessions: "Sessions",
  commands: "Quick Commands",
};

type Panel = keyof typeof panels;

export function terminalPanel(target?: string): Panel {
  switch (target) {
    case "add-command":
    case "saved-commands":
    case "quick-commands":
      return "commands";
    case "manage-sessions":
      return "sessions";
    case "gpu-acceleration":
    case "draw-bold-text-in-bright-colors":
    case "minimum-contrast-ratio":
    case "inline-images":
    case "inactive-pane-opacity":
      return "rendering";
    case "option-as-alt":
    case "copy-on-select":
    case "right-click-paste":
    case "focus-follows-mouse":
    case "osc-52-clipboard":
    case "terminal-url-clicks":
    case "plain-click":
    case "middle-click":
      return "interaction";
    case undefined:
    case "default-shell":
    case "running-terminal-limit":
    case "scrollback-rows":
    case "shell-arguments":
      return "shell";
    default:
      return "appearance";
  }
}

export function TerminalSections({
  target,
  panels: contents,
}: {
  target?: string;
  panels: Record<Panel, ReactNode>;
}) {
  const [active, setActive] = useState(() => terminalPanel(target));
  return (
    <>
      <div className="mb-5">
        <SettingsSegmentedControl
          ariaLabel={msg("Terminal settings")}
          options={(Object.keys(panels) as Panel[]).map((value) => ({
            value,
            label: msg(panels[value]),
          }))}
          wrap
          size="sm"
          value={active}
          onChange={setActive}
        />
      </div>
      {contents[active]}
    </>
  );
}
