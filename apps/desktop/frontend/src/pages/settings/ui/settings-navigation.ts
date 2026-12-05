import { msg } from "../../../shared/i18n/use-translate";

export const sections = [
  [
    "AI Capabilities",
    "agents",
    "Agents",
    "Default agent|Agent permissions|Keep computer awake|Trust the folder when Hunklo starts an agent|Check for agent CLI updates|Cache timer|Timer duration",
  ],
  ["AI Capabilities", "mcp-servers", "MCP servers", "MCP configuration"],
  [
    "AI Capabilities",
    "accounts",
    "AI Provider Accounts",
    "Codex|Claude|Antigravity|Codex rate limits|Claude rate limits|Antigravity rate limits|Share Codex history across accounts|Poll Claude usage",
  ],
  [
    "AI Capabilities",
    "orchestration",
    "Orchestration",
    "Agent orchestration|Maximum parallel workers|Maximum nested worker depth|Auto-close finished workers|Workers inherit permissions|Let coordinators approve worker permission prompts|Orchestration skill|Agent coverage|How to use it",
  ],
  ["Set Up", "onboarding", "Onboarding checklist", ""],
  [
    "Set Up",
    "general",
    "General",
    "Open files in|Default new-worktree name|Workspace directory|Hunklo CLI|Custom workspace statuses (comma-separated)|Preview tabs|Cycle tabs in|Confirm closing pinned tabs|Ask before closing running terminals",
  ],
  [
    "Set Up",
    "workspace-cleanup",
    "Workspace Cleanup",
    "Automatically delete merged workspaces|Inactive for days|Delete chats with deleted workspaces|Always force delete|Preview cleanup|Clean up workspaces",
  ],
  [
    "Set Up",
    "integrations",
    "Integrations",
    "GitHub CLI|GitLab CLI|Linear|Jira",
  ],
  [
    "Workflows",
    "automations",
    "Automations",
    "Show automations button|Open automations",
  ],
  [
    "Workflows",
    "session-history",
    "Agent Session Search",
    "Open in the sidebar|Rebuild search index",
  ],
  [
    "Workflows",
    "git",
    "Git & Source Control",
    "Push after commit|Commit message recipe|Compare against the upstream branch|Source control group order|Mark file viewed collapses it|Branch prefix|Refresh local base|Draft by default|Open review after creation|Use pull request template|Jira key casing|GitHub API budget",
  ],
  ["Workflows", "task-sources", "Task Sources", "GitHub|GitLab|Linear|Jira"],
  [
    "Workflows",
    "terminal",
    "Terminal",
    "Default shell|Running terminal limit|Scrollback rows|Shell arguments|Dark theme|Light theme|Import terminal theme|Font family|Font size|Font weight|Line height|Cursor shape|Blink cursor|GPU acceleration|Draw bold text in bright colors|Minimum contrast ratio|Inline images|Ligatures|Option as Alt|Copy on select|Right-click paste|Focus follows mouse|OSC 52 clipboard|Theme mode|Inactive pane opacity|Cursor opacity|Dark color overrides|Light color overrides|Manage sessions",
  ],
  [
    "Workflows",
    "quick-commands",
    "Quick Commands",
    "Add command|Saved commands",
  ],
  [
    "Workflows",
    "browser",
    "Browser",
    "Plain click|Middle click|Default home page|Default zoom|Default search engine|Localhost worktree labels|Link routing",
  ],
  [
    "Interface",
    "appearance",
    "Appearance",
    "Interface language|Theme|Dark theme|Status bar|Codex usage|Claude usage|Antigravity usage|Agent activity|Ports|Resource Manager|Keep awake|Git blame|CLI updates|Usage format|Usage detail",
  ],
  [
    "Interface",
    "chat-ui",
    "Chat UI",
    "Chat width|Generated chat titles|Queue follow-ups|Send with Command or Ctrl + Enter|Continue when a usage limit resets|Skip Codex reset confirmation",
  ],
  [
    "Interface",
    "input",
    "Input & Editing",
    "Auto save files|Auto save delay (ms)|Insert final newline|Editor word wrap|Editor minimap|Editor font family|Code font size|Markdown spellcheck|Default diff view|Wrap long lines|Show whitespace in diffs|Collapse unchanged regions|Default Markdown view",
  ],
  [
    "Interface",
    "notifications",
    "Notifications",
    "Enable notifications|Agent needs input|Agent task complete|Terminal bell|PR check failures|Suppress while focused|Notification sound|Custom audio|Notification volume|Send test notification",
  ],
  [
    "Interface",
    "shortcuts",
    "Shortcuts",
    "Search command or keys|Shortcuts in terminal",
  ],
  [
    "Interface",
    "stats",
    "Stats & Usage",
    "Daily tokens|Recent sessions|By model|By project|Share usage",
  ],
  [
    "Privacy & Security",
    "developer-permissions",
    "Developer Permissions",
    "macOS permissions|Permission rules|Allowed without asking|Always blocked",
  ],
  [
    "Privacy & Security",
    "privacy",
    "Privacy & Telemetry",
    "Export diagnostics",
  ],
  ["Advanced", "advanced", "Advanced", "Retry transient errors"],
  ["Advanced", "dev-tools", "Dev Tools", "Reset onboarding"],
  ["Experimental", "experimental", "Experimental", "Agent dashboard"],
] as const;

export const sectionDescriptions: Record<string, string> = {
  agents: "Manage AI agents, set a default, and customize commands.",
  "mcp-servers": "Servers your agents can use. Changes apply to new sessions.",
  accounts: "Use system logins or add separate profiles for Codex, Claude and Antigravity.",
  orchestration: "Coordinate multiple coding agents through Hunklo.",
  "dev-tools": "Manage the onboarding state.",
  "workspace-cleanup":
    "Review saved cleanup rules and preview eligible workspaces.",
  onboarding: "Finish the onboarding checklist for core Hunklo workflows.",
  general: "Workspace defaults, app setup, and maintenance.",
  integrations: "Connect GitHub, GitLab, Linear, and source-hosting services.",
  automations:
    "Schedule agent work and choose whether Automations appears in the sidebar.",
  "session-history": "Manage the local chat search index.",
  git: "Branch naming, base refs, and commit behavior.",
  "task-sources": "Choose which providers appear in Tasks.",
  terminal: "Shells, renderer, sessions, and terminal behavior.",
  "quick-commands": "Saved terminal commands, scoped globally or per project.",
  browser: "Home page, zoom, search engine, and link routing.",
  appearance: "Customize the app theme and status bar.",
  "chat-ui": "Choose how chats look and behave.",
  input: "File editing, diff display, and Markdown.",
  notifications: "Native desktop notifications for agent and terminal events.",
  shortcuts: "Keyboard shortcuts for common actions.",
  stats: "Token usage by session, project, and model.",
  "developer-permissions":
    "macOS privacy access for terminal-launched developer tools.",
  privacy: "Local usage data and diagnostics.",
  advanced: "Low-level compatibility settings for troubleshooting.",
  experimental: "New features that are still taking shape. Give them a try.",
};

export type SettingsTab =
  | (typeof sections)[number][1]
  | `repo-${string}`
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
export const projectRows =
  "Display name|Project icon|Icon image|Badge color|Agent Folder Trust|Default worktree base|Project branch prefix|Refresh local base|Worktree location|Worktree shared paths|Setup script|Archive script|When to run setup|Command source|Agent startup|Shared setup trust|hunklo.yaml|Sparse checkout presets|MCP configs|Instruction files|Remove project";

const sectionKeywords: Record<string, string> = {
  agents:
    "provider antigravity agy codex claude subscription model install launch options",
  shortcuts: "keyboard bindings conflict hotkeys",
  appearance: "light dark catppuccin mocha colors font display theme",
  general: "path command line shell",
  git: "git push commit viewed branch",
  "mcp-servers": "model context protocol command arguments environment stdio",
  integrations: "gh authentication status github",
  "developer-permissions":
    "macos privacy accessibility disk access screen recording local network automation rules tool defaults",
  privacy: "telemetry diagnostics support export",
  "workspace-cleanup": "idle merged archive inactive unchanged retention",
  notifications: "alerts approval completed",
  advanced: "provider temporary failures retries",
};
export type Section = readonly [string, SettingsTab, string, string];
export function searchSettings(
  items: readonly Section[],
  query: string,
  descriptions: Record<string, string> = {},
) {
  const term = query.trim().toLowerCase();
  return items.flatMap(([group, id, sourceTitle, keywords]) => {
    const title = id.startsWith("repo-") ? sourceTitle : msg(sourceTitle);
    const matches = term
      ? keywords
          .split("|")
          .filter(
            (name) =>
              name &&
              matchesQuery(term, [name, msg(name), msg(descriptions[name] || "")].join(" ")),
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
