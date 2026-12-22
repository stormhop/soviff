import { ExternalLink } from "lucide-react";
import { nativeWindow } from "../../app/platform";
import { reportError } from "../../shared/api/activity";
import { api } from "../../shared/api/client";
import { msg } from "../../shared/i18n/use-translate";
import { tasksWindow } from "../../shared/router/hash-router";
import { Button } from "../../shared/ui/button";
import { Hint } from "../../shared/ui/Hint";

export function TasksWindowButton() {
  if (tasksWindow) return null;
  return (
    <Hint label={msg("Open in a separate window")}>
      <Button
        size="icon-toolbar"
        variant="ghost"
        aria-label={msg("Open in a separate window")}
        onClick={() => {
          if (nativeWindow) void api("window/tasks").catch(reportError);
          else window.open("/?popout=tasks#screen=tasks", "soviff-tasks");
        }}
      >
        <ExternalLink />
      </Button>
    </Hint>
  );
}
