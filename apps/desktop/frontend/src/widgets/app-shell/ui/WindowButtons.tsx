import { Copy, Minus, Square, X } from "lucide-react";
import { api } from "../../../shared/api/client";
import { msg } from "../../../shared/i18n/use-translate";

const commands = [
  ["minimize", "Minimize window", Minus],
  ["maximize", "Maximize or restore window", Square],
  ["close", "Close window", X],
] as const;

export function WindowButtons() {
  return (
    <div className="windows-caption">
      {commands.map(([action, label, Icon]) => (
        <button
          key={action}
          type="button"
          aria-label={msg(label)}
          data-caption={action}
          onClick={() => void api("window/action", { action })}
        >
          <Icon size={10} strokeWidth={2} />
          {action === "maximize" && <Copy className="caption-restore" size={10} strokeWidth={2} />}
        </button>
      ))}
    </div>
  );
}
