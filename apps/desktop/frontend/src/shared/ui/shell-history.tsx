import { ArrowLeft, ArrowRight } from "lucide-react";
import { useTranslate } from "../i18n/use-translate";
import { tasksWindow, useRouterStore } from "../router/hash-router";
import { DropdownMenuItem } from "./dropdown-menu";
import { Hint } from "./Hint";

export function ShellHistory({ menu = false }: { menu?: boolean }) {
  const { msg } = useTranslate();
  const index = useRouterStore(s => s.historyIndex);
  const end = useRouterStore(s => s.historyEnd);
  if (tasksWindow) return null;
  const actions = [
    { label: msg("Go back"), Icon: ArrowLeft, disabled: index === 0, run: () => window.history.back() },
    { label: msg("Go forward"), Icon: ArrowRight, disabled: index >= end, run: () => window.history.forward() },
  ];
  if (menu) return actions.map(({ label, Icon, disabled, run }) => (
    <DropdownMenuItem key={label} disabled={disabled} onSelect={run}>
      <Icon />{label}
    </DropdownMenuItem>
  ));
  return (
    <div className="shell-history">
      {actions.map(({ label, Icon, disabled, run }) => (
        <Hint key={label} label={label}>
          <button type="button" aria-label={label} disabled={disabled} onClick={run}>
            <Icon size={16} />
          </button>
        </Hint>
      ))}
    </div>
  );
}
