import { useState } from "react";
import { Check, LoaderCircle, RefreshCw } from "lucide-react";
import type { MCPServer } from "../../../entities/settings/model/settings-store";
import { msg } from "../../../shared/i18n/use-translate";
import { Button } from "../../../shared/ui/button";
import { Hint } from "../../../shared/ui/Hint";
import { SettingsGroup } from "./SettingsGroup";
import { importMCPServers, serverTarget, sourceNames, useMCPDiscovery, type MCPCheck } from "./mcp-api";

export function FoundServers({ servers, onImported }: { servers: MCPServer[]; onImported: (names: string[]) => void }) {
  const { data, error, loading, refresh } = useMCPDiscovery(servers);
  const [busy, setBusy] = useState("");
  const [failure, setFailure] = useState("");
  const found = data?.servers ?? [];
  const ready = found.filter((item) => !item.added && !item.problem);

  async function add(ids: string[], key: string) {
    setBusy(key);
    setFailure("");
    try {
      onImported(await importMCPServers(ids));
    } catch (e) {
      setFailure((e as Error).message);
    } finally {
      setBusy("");
    }
  }

  return (
    <SettingsGroup
      id="found-mcp-servers"
      title={msg("Found in other agents")}
      description={msg("Servers added here work in every Soviff agent. The original configuration does not change.")}
      action={
        <div className="flex items-center gap-2">
          <Hint label={msg("Search again")}>
            <Button size="icon-sm" variant="ghost" aria-label={msg("Search again")} disabled={loading} onClick={() => void refresh()}>
              <RefreshCw className={loading ? "animate-spin motion-reduce:animate-none" : undefined} />
            </Button>
          </Hint>
          {ready.length > 1 && (
            <Button size="sm" variant="outline" disabled={!!busy} onClick={() => void add(ready.map((item) => item.id), "all")}>
              {msg("Add all")}
            </Button>
          )}
        </div>
      }
    >
      {(error || failure) && (
        <p role="alert" className="py-3 text-sm text-destructive">
          {error || failure}
        </p>
      )}
      {!found.length && !error && (
        <p className="py-3 text-sm text-muted-foreground">
          {loading ? msg("Looking for servers…") : msg("No MCP servers in Codex, Claude Code, Antigravity, Cursor, VS Code, or your projects.")}
        </p>
      )}
      {!!found.length && (
        <ul className="divide-y divide-border">
          {found.map((item) => (
            <li key={item.id} data-found-server={item.server.name} className="flex items-center gap-3 py-2.5">
              <div className="min-w-0 flex-1 space-y-0.5">
                <div className="flex min-w-0 items-baseline gap-2">
                  <span className="truncate font-medium">{item.server.name}</span>
                  <span className="shrink-0 text-xs text-muted-foreground">{sourceNames(item.sources)}</span>
                </div>
                <p className="truncate font-mono text-xs text-muted-foreground">{serverTarget(item.server)}</p>
                {!!item.secrets.length && !item.problem && (
                  <p className="truncate text-xs text-muted-foreground">{msg("Also copies: {{names}}", { names: item.secrets.join(", ") })}</p>
                )}
                {item.problem && <p className="text-xs text-chat-warning">{msg(item.problem)}</p>}
              </div>
              {item.added ? (
                <span className="flex shrink-0 items-center gap-1 text-xs text-muted-foreground">
                  <Check className="size-3.5" />
                  {msg("Added")}
                </span>
              ) : (
                !item.problem && (
                  <Button size="sm" variant="outline" disabled={!!busy} aria-label={msg("Add {{name}}", { name: item.server.name })} onClick={() => void add([item.id], item.id)}>
                    {msg("Add")}
                  </Button>
                )
              )}
            </li>
          ))}
        </ul>
      )}
      {data?.failures.map((item) => (
        <p key={item.source.path} className="border-t border-border py-2 text-xs text-muted-foreground">
          {msg("Could not read {{path}}", { path: item.source.path })}
        </p>
      ))}
    </SettingsGroup>
  );
}

export function ServerCheck({ name, result, onCheck }: { name: string; result?: MCPCheck | "checking"; onCheck: () => void }) {
  const checking = result === "checking";
  const done = checking ? undefined : result;
  return (
    <div data-server-check={name} className="flex items-start gap-3 border-t border-border py-3 text-sm">
      <div className="min-w-0 flex-1" role="status">
        {!result && <span className="text-muted-foreground">{msg("Connection not checked")}</span>}
        {checking && <span className="text-muted-foreground">{msg("Connecting…")}</span>}
        {done?.ok && (
          <>
            <span className="text-status-success-text">
              {done.tools.length ? msg("Connected. Tools: {{count}}", { count: done.tools.length }) : msg("Connected")}
            </span>
            {!!done.tools.length && <p className="truncate text-xs text-muted-foreground">{done.tools.join(", ")}</p>}
          </>
        )}
        {done && !done.ok && (
          <>
            <span className="text-destructive">{msg(done.error || "Could not connect to this address")}</span>
            {done.signIn && (
              <p className="text-xs text-muted-foreground">
                {msg("Add an authorization header, or sign in from the agent’s own MCP command.")}
              </p>
            )}
            {done.detail && <p className="mt-1 line-clamp-3 break-words font-mono text-xs text-muted-foreground">{done.detail}</p>}
          </>
        )}
      </div>
      <Button size="sm" variant="outline" disabled={checking} aria-label={msg("Check {{name}}", { name })} onClick={onCheck}>
        {checking && <LoaderCircle className="animate-spin motion-reduce:animate-none" />}
        {msg("Check connection")}
      </Button>
    </div>
  );
}
