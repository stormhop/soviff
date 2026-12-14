import { currentLanguage } from "../../../../shared/i18n/language";
import { msg } from "../../../../shared/i18n/use-translate";
import type {
  CommandPayload,
  FileChangePayload,
  Item,
  MCPToolPayload,
  ReadPayload,
  SearchPayload,
  WebPayload,
  WebSearchResult,
} from "../../../../entities/session/model/types";
import { formatDurationMs } from "./activity-summary";
import { isFailedTool } from "./tool-activity";

export type ToolCategory =
  | "read"
  | "search"
  | "listFiles"
  | "unknown"
  | "fileChange"
  | "webSearch"
  | "mcpToolCall"
  | "other";

export type ToolIconName =
  | "eye"
  | "search"
  | "folder"
  | "square-terminal"
  | "pencil"
  | "globe"
  | "plug"
  | "wrench";

export type ToolEntry = {
  id: string;
  itemId: string;
  status?: string;
  category: ToolCategory;
  rawKind: string;
  changeKind?: string;
  error?: string;
  mcpServer?: string;
  mcpTool?: string;
  command?: string;
  arg: string;
  cwd?: string;
  input?: string;
  output: string;
  diff?: string;
  added?: number;
  deleted?: number;
  path?: string;
  url?: string;
  results?: WebSearchResult[];
  exitCode?: number;
  durationMs?: number;
  background?: boolean;
};

const CATEGORY_ICONS: Record<ToolCategory, ToolIconName> = {
  read: "eye",
  search: "search",
  listFiles: "folder",
  unknown: "square-terminal",
  fileChange: "pencil",
  webSearch: "globe",
  mcpToolCall: "plug",
  other: "wrench",
};

const LOWERCASE_CONTINUATION_LANGUAGES = new Set(["en", "es", "fr", "pt", "ru", "tr"]);

function formatMcpServer(server?: string): string {
  return (server || "MCP")
    .replace(/[_-]+/g, " ")
    .replace(/\b\w/g, (c) => c.toUpperCase());
}

function formatMcpTool(tool?: string): string {
  return (tool || "").replace(/[_-]+/g, " ");
}

export function formatMcpName(server?: string, tool?: string): string {
  const s = formatMcpServer(server);
  const t = formatMcpTool(tool);
  return t ? `${s} / ${t}` : s;
}

export function singleLineCommand(command: string): string {
  return command.replace(/\s+/g, " ").trim();
}

function commandActionCategory(action?: string): ToolCategory {
  if (action === "read" || action === "search" || action === "listFiles") return action;
  return "unknown";
}

export function itemToToolEntries(item: Item): ToolEntry[] {
  const payload = (item.payload || {}) as Record<string, unknown>;
  switch (item.kind) {
    case "file_change": {
      const fc = payload as unknown as FileChangePayload;
      const changes = fc.changes || [];
      if (changes.length === 0) {
        return [
          {
            id: item.id,
            itemId: item.id,
            status: item.status,
            category: "fileChange",
            error: fc.error,
            rawKind: item.kind,
            arg: "workspace",
            output: "",
          },
        ];
      }
      return changes.map((ch, idx) => {
        const diff = ch.diff || "";
        let added = ch.added || 0;
        let deleted = ch.deleted || 0;
        if (!added && !deleted && diff) {
          for (const line of diff.split("\n")) {
            if (line.startsWith("+") && !line.startsWith("+++")) added++;
            else if (line.startsWith("-") && !line.startsWith("---")) deleted++;
          }
        }
        return {
          id: `${item.id}:${idx}`,
          itemId: item.id,
          status: item.status,
          category: "fileChange",
          rawKind: item.kind,
          changeKind: ch.kind,
          error: fc.error,
          arg: ch.path || ch.kind,
          output: "",
          diff,
          added,
          deleted,
          path: ch.path || undefined,
        };
      });
    }
    case "command": {
      const cmd = payload as unknown as CommandPayload;
      const category = commandActionCategory(cmd.action);
      const target = category === "unknown" ? "" : (cmd.target || "").trim();
      return [
        {
          id: item.id,
          itemId: item.id,
          status: item.status,
          category,
          rawKind: item.kind,
          command: cmd.command || "",
          arg: target || cmd.command || "",
          path: category === "read" && target && !target.startsWith("/") ? target : undefined,
          cwd: cmd.cwd,
          output: cmd.output || "",
          exitCode: cmd.exitCode,
          durationMs: cmd.durationMs,
          background: cmd.background,
        },
      ];
    }
    case "read": {
      const rd = payload as unknown as ReadPayload;
      return [
        {
          id: item.id,
          itemId: item.id,
          status: item.status,
          category: "read",
          rawKind: item.kind,
          arg: rd.path || "",
          output: rd.output || rd.summary || "",
          path: rd.path || undefined,
          durationMs: rd.durationMs,
        },
      ];
    }
    case "search": {
      const sr = payload as unknown as SearchPayload;
      return [
        {
          id: item.id,
          itemId: item.id,
          status: item.status,
          category: "search",
          rawKind: item.kind,
          arg: [sr.query, sr.path].filter(Boolean).join(" "),
          output: sr.output || "",
          durationMs: sr.durationMs,
        },
      ];
    }
    case "mcp_tool": {
      const mcp = payload as unknown as MCPToolPayload;
      return [
        {
          id: item.id,
          itemId: item.id,
          status: item.status,
          category: "mcpToolCall",
          rawKind: item.kind,
          mcpServer: formatMcpServer(mcp.server),
          mcpTool: formatMcpTool(mcp.tool),
          arg: "",
          input: mcp.input || "",
          output: mcp.output || "",
          durationMs: mcp.durationMs,
        },
      ];
    }
    case "web": {
      const web = payload as unknown as WebPayload;
      return [
        {
          id: item.id,
          itemId: item.id,
          status: item.status,
          category: "webSearch",
          rawKind: item.kind,
          arg: web.url || web.query || "",
          url: web.url || undefined,
          results: web.results,
          output: web.output || "",
          durationMs: web.durationMs,
        },
      ];
    }
    default:
      return [
        {
          id: item.id,
          itemId: item.id,
          status: item.status,
          category: "other",
          rawKind: item.kind,
          arg: "",
          output: "",
        },
      ];
  }
}

export function toolCategoryIcon(category: ToolCategory): ToolIconName {
  return CATEGORY_ICONS[category];
}

export function toolRunIconName(items: readonly ToolEntry[]): ToolIconName | null {
  if (items.length === 0) return null;
  let shared: ToolCategory | null = null;
  for (const item of items) {
    if (shared !== null && shared !== item.category) return CATEGORY_ICONS.other;
    shared = item.category;
  }
  return CATEGORY_ICONS[shared ?? "other"];
}

function continueClause(clause: string, locale: string): string {
  const base = locale.split("-")[0].toLowerCase();
  if (!LOWERCASE_CONTINUATION_LANGUAGES.has(base) || clause.length === 0) return clause;
  return `${clause.charAt(0).toLocaleLowerCase(locale)}${clause.slice(1)}`;
}

function categoryClause(category: ToolCategory, count: number, live: boolean): string {
  if (live) {
    switch (category) {
      case "read":
        return msg("Reading {{count}} files", { count, defaultValue_one: "Reading {{count}} file" });
      case "search":
        return msg("Searching {{count}} times", { count, defaultValue_one: "Searching {{count}} time" });
      case "listFiles":
        return msg("Listing {{count}} directories", { count, defaultValue_one: "Listing {{count}} directory" });
      case "unknown":
        return msg("Running {{count}} commands", { count, defaultValue_one: "Running {{count}} command" });
      case "fileChange":
        return msg("Editing {{count}} files", { count, defaultValue_one: "Editing {{count}} file" });
      case "webSearch":
        return msg("Searching the web {{count}} times", { count, defaultValue_one: "Searching the web {{count}} time" });
      case "mcpToolCall":
        return msg("Using {{count}} integrations", { count, defaultValue_one: "Using {{count}} integration" });
      case "other":
        return msg("Using {{count}} tools", { count, defaultValue_one: "Using {{count}} tool" });
    }
  }
  switch (category) {
    case "read":
      return msg("Read {{count}} files", { count, defaultValue_one: "Read {{count}} file" });
    case "search":
      return msg("Searched {{count}} times", { count, defaultValue_one: "Searched {{count}} time" });
    case "listFiles":
      return msg("Listed {{count}} directories", { count, defaultValue_one: "Listed {{count}} directory" });
    case "unknown":
      return msg("Ran {{count}} commands", { count, defaultValue_one: "Ran {{count}} command" });
    case "fileChange":
      return msg("Edited {{count}} files", { count, defaultValue_one: "Edited {{count}} file" });
    case "webSearch":
      return msg("Searched the web {{count}} times", { count, defaultValue_one: "Searched the web {{count}} time" });
    case "mcpToolCall":
      return msg("Used {{count}} integrations", { count, defaultValue_one: "Used {{count}} integration" });
    case "other":
      return msg("Used {{count}} tools", { count, defaultValue_one: "Used {{count}} tool" });
  }
}

export function toolRunSentence(items: readonly ToolEntry[], live: boolean): string | null {
  if (items.length === 0) return null;
  if (items.length === 1 && !live && items[0].category === "unknown") {
    const command = singleLineCommand(items[0].command || items[0].arg);
    if (command.length > 0) return command;
  }
  const counts = new Map<ToolCategory, number>();
  for (const item of items) {
    if (item.status === "declined" || isInterruptedTool(item)) continue;
    if (item.category === "fileChange" && isFailedTool(item)) continue;
    counts.set(item.category, (counts.get(item.category) ?? 0) + 1);
  }
  if (!counts.size) return null;
  const locale = currentLanguage();
  const clauses = [...counts].map(([category, count], index) => {
    const text = categoryClause(category, count, live);
    return index === 0 ? text : continueClause(text, locale);
  });
  if (clauses.length === 1) return clauses[0];
  if (clauses.length === 2) {
    return msg("{{value0}} and {{value1}}", { value0: clauses[0], value1: clauses[1] });
  }
  return msg("{{value0}}, and {{value1}}", {
    value0: clauses.slice(0, -1).join(", "),
    value1: clauses.at(-1) ?? "",
  });
}

export function toolLatestCallLabel(items: readonly ToolEntry[], live: boolean): string | null {
  if (!live || items.length === 0) return null;
  const target = [...items].reverse().find((it) => it.status === "in_progress") ?? items.at(-1);
  if (!target) return null;
  if (target.category === "unknown") {
    const cmd = singleLineCommand(target.command || target.arg);
    return cmd || null;
  }
  if (target.category === "mcpToolCall") {
    return formatMcpName(target.mcpServer, target.mcpTool);
  }
  const raw = target.arg.trim();
  return raw || null;
}

export function toolLiveActivityText(item: ToolEntry): string {
  const verb = toolLineVerb(item, true);
  const raw = item.category === "unknown" ? singleLineCommand(item.command || item.arg) : item.arg.trim();
  const shortArg = raw.length > 46 ? `${raw.slice(0, 44)}…` : raw;
  return shortArg ? `${verb} ${shortArg}` : verb;
}

export function isInterruptedTool(item: { status?: string }): boolean {
  return item.status === "stopped" || item.status === "interrupted" || item.status === "cancelled";
}

export function toolRunOutcome(items: readonly ToolEntry[], live: boolean): {
  declinedCount: number;
  failedCount: number;
  interruptedCount: number;
  succeeded: boolean;
} {
  let declinedCount = 0;
  let failedCount = 0;
  let interruptedCount = 0;
  for (const item of items) {
    if (item.status === "declined") declinedCount++;
    else if (isFailedTool(item)) failedCount++;
    else if (isInterruptedTool(item)) interruptedCount++;
  }
  return {
    declinedCount,
    failedCount,
    interruptedCount,
    succeeded: !live && items.length > 0 && declinedCount === 0 && failedCount === 0 && interruptedCount === 0,
  };
}

export function toolLineVerb(item: ToolEntry, forceLive = false): string {
  if (item.status === "declined") return msg("Declined");
  if (isInterruptedTool(item)) return msg("Interrupted");
  const live = forceLive || item.status === "in_progress";
  const failed = !live && isFailedTool(item);
  switch (item.category) {
    case "unknown":
      return live ? msg("Running") : msg("Ran");
    case "read":
      return live ? msg("Reading") : failed ? msg("Tried to read") : msg("Read");
    case "fileChange":
      if (live) return msg("Editing");
      if (failed) return msg("Tried to edit");
      if (item.changeKind === "add") return msg("Added");
      if (item.changeKind === "delete") return msg("Deleted");
      return msg("Edited");
    case "search":
      return live ? msg("Searching") : failed ? msg("Tried to search") : msg("Searched");
    case "listFiles":
      return live ? msg("Listing") : failed ? msg("Tried to list") : msg("Listed");
    case "webSearch":
      if (item.url) return live ? msg("Fetching") : failed ? msg("Tried to fetch") : msg("Fetched");
      return live ? msg("Searching the web") : failed ? msg("Tried to search the web") : msg("Searched the web");
    case "mcpToolCall":
      return formatMcpName(item.mcpServer, item.mcpTool);
    case "other":
      return item.rawKind;
  }
}

export function formatToolEntryDuration(ms?: number): string {
  return formatDurationMs(ms);
}
