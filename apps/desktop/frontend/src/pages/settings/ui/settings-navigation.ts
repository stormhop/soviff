import { msg } from "../../../shared/i18n/use-translate";
import { formatKeys, osPlatform } from "../../../app/platform";

const allSections = [
  [
    "Application",
    "general",
    "General",
    "Soviff CLI|Preview tabs|Cycle tabs in|Confirm closing pinned tabs|Ask before closing running terminals|Interface language|Keep computer awake",
  ],
  [
    "Application",
    "appearance",
    "Appearance",
    "Interface font size|Theme|Dark theme|Status bar|Status bar providers|Codex usage|Claude usage|Antigravity usage|Agent activity|Ports|Resource Manager|Keep awake|Git blame|CLI updates|Usage format|Usage detail",
  ],
  [
    "Application",
    "notifications",
    "Notifications",
    "Enable notifications|Agent needs input|Agent task complete|Terminal bell|PR check failures|Jira, GitLab and GitHub inbox events|Suppress while focused|Notification sound|Custom audio|Notification volume|Send test notification",
  ],
  [
    "Application",
    "shortcuts",
    "Keyboard shortcuts",
    "Search command or keys|Shortcuts in terminal",
  ],
  [
    "Agents",
    "agents",
    "Providers",
    "Default agent|Agent permissions|Agent rules|Trust the folder when Soviff starts an agent|Check for agent CLI updates|Retry transient errors|Cache timer|Timer duration",
  ],
  [
    "Agents",
    "chat-ui",
    "Chat",
    "Chat font size|Chat width|Generated chat titles|Queue follow-ups|Send with Command or Ctrl + Enter|Continue when a usage limit resets|Next message suggestions|Undo agent turns|Speech language|Microphone for voice input|Words to recognize",
  ],
  [
    "Agents",
    "orchestration",
    "Orchestration",
    "Teams|Agent orchestration|Maximum parallel workers|Maximum nested worker depth|Auto-close finished workers|Workers inherit permissions|Let coordinators approve worker permission prompts|Orchestration skill|Agent coverage|How to use it",
  ],
  ["Agents", "skills", "Skills", "New skill|Install from link"],
  [
    "Agents",
    "mcp-servers",
    "MCP servers",
    "MCP configuration|Found in other agents|Server name|Server connection|Server address|Server command|Server arguments|Server environment|Server headers",
  ],
  [
    "Code",
    "input",
    "Editor",
    "Open files in|Auto save files|Auto save delay (ms)|Insert final newline|Editor word wrap|Editor minimap|Editor font family|Code font size|Markdown spellcheck|Default diff view|Wrap long lines|Show whitespace in diffs|Collapse unchanged regions|Default Markdown view",
  ],
  [
    "Code",
    "terminal",
    "Terminal",
    "Default shell|Running terminal limit|Scrollback rows|Shell arguments|Dark theme|Light theme|Import terminal theme|Font family|Font size|Font weight|Line height|Cursor shape|Blink cursor|GPU acceleration|Draw bold text in bright colors|Minimum contrast ratio|Inline images|Ligatures|Option as Alt|Copy on select|Right-click paste|Focus follows mouse|OSC 52 clipboard|Plain click|Middle click|Theme mode|Inactive pane opacity|Cursor opacity|Dark color overrides|Light color overrides|Manage sessions",
  ],
  [
    "Code",
    "git",
    "Git",
    "Push after commit|Commit message recipe|Compare against the upstream branch|Source control group order|Branch prefix|Refresh local base|Draft by default|Open review after creation|Use pull request template|Jira key casing",
  ],
  [
    "Code",
    "workspace-cleanup",
    "Worktrees",
    "Default new-worktree name|Workspace directory|Automatically delete merged workspaces|Inactive for days|Delete chats with deleted workspaces|Always force delete|Preview cleanup|Clean up workspaces",
  ],
  ["System settings", "updates", "Updates", "App updates|Update mode|What's new"],
  ["System settings", "remote", "Remote access", "Cloudflare tunnel"],
  [
    "System settings",
    "developer-permissions",
    "macOS Permissions",
    "Microphone|Camera|Screen recording|Accessibility|Full Disk Access|Automation|Local network|USB devices|Bluetooth",
  ],
  [
    "System settings",
    "maintenance",
    "Maintenance",
    "Rebuild search index|Export diagnostics|Report a problem|Reset onboarding",
  ],
  [
    "More",
    "accounts",
    "AI Provider Accounts",
    "Codex|Claude|Antigravity|Codex rate limits|Claude rate limits|Antigravity rate limits|Share Codex history across accounts|Skip Codex reset confirmation|Poll Claude usage",
  ],
  ["More", "quick-commands", "Quick Commands", "Add command|Saved commands"],
  ["More", "onboarding", "Onboarding checklist", "Reset onboarding"],
  [
    "More",
    "stats",
    "Stats & Usage",
    "Daily tokens|Recent sessions|By model|By project|Save summary as PNG",
  ],
] as const;

export const sections = allSections.filter(([, id]) =>
  osPlatform !== "win" || id !== "developer-permissions",
);

export const sectionDescriptions: Record<string, string> = {
  agents: osPlatform === "win" ? "Accounts, usage limits, and launch options on this PC." : "Accounts, usage limits, and launch options on this Mac.",
  maintenance: "Search index, diagnostics, and onboarding.",
  skills: "Instructions your agents load when a task needs them.",
  "mcp-servers": "Servers your agents can use. Changes apply to new sessions.",
  accounts:
    "Use system logins or add separate profiles for Codex, Claude and Antigravity.",
  orchestration: "Coordinate multiple coding agents through Soviff.",
  "workspace-cleanup": "Locations and cleanup rules for worktrees.",
  onboarding: "Finish the onboarding checklist for core Soviff workflows.",
  general: "Language, tabs, and app setup.",
  updates: "App version and how new releases are installed.",
  remote: "Open Soviff from a phone or another browser.",
  git: "Branch naming, base refs, and commit behavior.",
  terminal: "Shells, renderer, sessions, and terminal behavior.",
  "quick-commands": "Saved terminal commands, scoped globally or per project.",
  appearance: "Customize the app theme, sidebar, and status bar.",
  "chat-ui": "Choose how chats look and behave.",
  input: "File editing, diff display, and Markdown.",
  notifications: "Desktop notifications for agents, terminals and connected services.",
  shortcuts: "Keyboard shortcuts for common actions.",
  stats: "Token usage by session, project, and model.",
  "developer-permissions":
    "macOS privacy access for terminal-launched developer tools.",
};

export type SettingsTab =
  | (typeof allSections)[number][1]
  | "teams"
  | `repo-${string}`
  | `space-${string}`
  | "integrations"
  | "providers"
  | "harness"
  | "permissions"
  | "instructions"
  | "keyboard";
export const rowId = (name: string) =>
  name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "");
export const spaceRows = "Connections|Jira|GitLab|GitHub|Projects|Agent|Agent permissions|Notifications|Delete space";
export const projectRows =
  "Display name|Project icon|Icon image|Badge color|Agent Folder Trust|Default worktree base|Project branch prefix|Refresh local base|Worktree location|Worktree shared paths|Setup script|Archive script|When to run setup|Command source|Agent startup|Shared setup trust|soviff.yaml|Sparse checkout presets|MCP configs|Instruction files|Remove project";

const sectionKeywords: Record<string, string> = {
  agents:
    "provider antigravity agy codex claude subscription default model reasoning effort install launch options retries модель по умолчанию глубина рассуждений",
  shortcuts: "keyboard bindings conflict hotkeys горячие клавиши",
  terminal: "терминала",
  "chat-ui": "voice speech dictation microphone голос диктовка микрофон речь",
  appearance:
    "light dark graphite catppuccin mocha latte github one dark tokyo night nord everforest flexoki system colors font display theme sidebar dashboard",
  updates: "version upgrade release notes changelog обновление версия",
  remote: "phone mobile browser qr pair device телефон браузер устройство",
  general: "path command line shell language",
  maintenance: "diagnostics support export session search index onboarding",
  git: "git push commit branch",
  skills: "skill SKILL.md plugin slash command навык навыки плагин",
  "mcp-servers": "model context protocol command arguments environment stdio http import codex claude cursor",
  "developer-permissions":
    "macos privacy microphone camera accessibility disk access screen recording local network automation usb bluetooth",
  "workspace-cleanup": "idle merged archive inactive unchanged retention",
  notifications: "alerts approval completed звук оповещения пуши",
};
export type Section = readonly [string, SettingsTab, string, string];
export function searchSettings(
  items: readonly Section[],
  query: string,
  descriptions: Record<string, string> = {},
) {
  const term = query.trim().toLowerCase();
  return items.flatMap(([group, id, sourceTitle, keywords]) => {
    const title = id.startsWith("repo-") || id.startsWith("space-") ? sourceTitle : msg(sourceTitle);
    const context = [title, sourceTitle, sectionKeywords[id]].join(" ");
    const matches = term
      ? keywords
          .split("|")
          .filter(
            (name) =>
              name &&
              (matchesQuery(
                term,
                [name, msg(name), msg(descriptions[name] || "", { keys: formatKeys(["ctrl", "tab"]) })].join(" "),
              ) ||
                (matchesQuery(term, [context, name, msg(name)].join(" ")) &&
                  !matchesQuery(term, context))),
          )
      : [];
    return !term ||
      matches.length ||
      matchesQuery(term, title + " " + (sectionKeywords[id] || ""))
      ? [{ group: msg(group), id, title, matches }]
      : [];
  });
}

function matchesQuery(query: string, value: string) {
  const searchable = value.toLowerCase();
  return query.split(/\s+/).every((word) => searchable.includes(word));
}

export function rankSettingsResults(
  items: readonly Section[],
  query: string,
  descriptions: Record<string, string>,
) {
  const term = query.trim().toLowerCase();
  if (!term) return [];
  function score(title: string, row: boolean) {
    const name = title.toLowerCase();
    if (name === term) return row ? 0 : 1;
    if (name.startsWith(term)) return 2;
    if (matchesQuery(term, name)) return 3;
    return row ? 4 : 5;
  }
  return searchSettings(items, term, descriptions)
    .flatMap(({ id, title, group, matches }) => {
      const rows = [...new Set(matches)].map((name) => ({
        id,
        title: msg(name),
        subtitle: title,
        target: rowId(name),
        rank: score(msg(name), true),
      }));
      return [
        ...rows,
        ...(matchesQuery(term, title + " " + (sectionKeywords[id] || ""))
          ? [
              {
                id,
                title,
                subtitle: group,
                target: undefined,
                rank: score(title, false),
              },
            ]
          : []),
      ];
    })
    .sort((a, b) => a.rank - b.rank);
}
