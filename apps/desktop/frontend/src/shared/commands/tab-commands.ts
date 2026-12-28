import { closeProjectless, openProjectless } from "../../entities/session/model/projectless";
import type { CommandDefinition } from "./types";
import { reopenFromWelcome, workspaceToReopen } from "../../widgets/tab-group/tab-navigation";

const bindings: [string, string, string[]][] = [
  ["create", "New tab", ["mod", "T"]],
  ["close", "Close tab", ["mod", "W"]],
  ["reopen", "Reopen closed tab", ["mod", "shift", "T"]],
  ["next", "Next tab", ["mod", "shift", "]"]],
  ["previous", "Previous tab", ["mod", "shift", "["]],
  ["next-type", "Next tab of same type", ["mod", "alt", "]"]],
  ["previous-type", "Previous tab of same type", ["mod", "alt", "["]],
  ["recent", "Previous recent tab", ["ctrl", "Tab"]],
  ["close-editors", "Close all editor tabs", ["mod", "alt", "W"]],
  ["split", "Split chat right", ["mod", "\\"]],
  ...["Left", "Right", "Up", "Down"].map(
    (direction): [string, string, string[]] => [
      "focus-" + direction,
      "Focus pane " + direction.toLowerCase(),
      ["mod", "alt", "Arrow" + direction],
    ],
  ),
];
export const tabCommands: CommandDefinition[] = bindings.map(
  ([action, title, shortcut]) => ({
    id: "tab-" + action,
    title,
    shortcut,
    group: "View",
    enabled: (ctx) =>
      !ctx.dialogOpen &&
      (ctx.screen === "projectless" ? action === "close" || action === "create" :
       ctx.screen === "welcome"
        ? action === "reopen" && Boolean(workspaceToReopen())
        : ctx.screen === "workspaces" && Boolean(document.querySelector("[data-workspace-layout]"))),
    run: (ctx) => {
      if (ctx.screen === "projectless") return action === "close" ? closeProjectless() : openProjectless();
      if (ctx.screen === "welcome") return reopenFromWelcome();
      window.dispatchEvent(
        new CustomEvent("workspace-tab-command", { detail: action }),
      );
    },
  }),
);
