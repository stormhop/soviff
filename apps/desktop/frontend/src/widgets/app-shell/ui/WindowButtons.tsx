import { Minus, Square, X } from "lucide-react";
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
          <Icon size={action === "maximize" ? 11 : 15} strokeWidth={1.5} />
        </button>
      ))}
    </div>
  );
}
