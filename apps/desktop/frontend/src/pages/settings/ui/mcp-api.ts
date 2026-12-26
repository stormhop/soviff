import { useCallback, useEffect, useState } from "react";
import { api } from "../../../shared/api/client";
import { useSettingsStore, type MCPServer } from "../../../entities/settings/model/settings-store";

export type FoundMCPServer = {
  id: string;
  server: MCPServer;
  sources: { agent: string; project?: string; path: string }[];
  secrets: string[];
  problem?: string;
  added: boolean;
};

export type MCPDiscovery = {
  servers: FoundMCPServer[];
  failures: { source: { agent: string; project?: string; path: string }; error: string }[];
};

export type MCPCheck = { ok: boolean; signIn?: boolean; error?: string; detail?: string; tools: string[] };

export function sourceNames(sources: FoundMCPServer["sources"]) {
  return [...new Set(sources.map((source) => (source.project ? `${source.agent} · ${source.project}` : source.agent)))].join(", ");
}

export function serverTarget(server: MCPServer) {
  return server.url || [server.command, ...(server.args || [])].join(" ");
}

export function useMCPChecks() {
  const [checks, setChecks] = useState<Record<string, MCPCheck | "checking">>({});
  const check = useCallback(async (name: string) => {
    setChecks((current) => ({ ...current, [name]: "checking" }));
    let result: MCPCheck;
    try {
      result = await api<MCPCheck>("mcp/check", { name });
    } catch (error) {
      result = { ok: false, error: (error as Error).message, tools: [] };
    }
    setChecks((current) => ({ ...current, [name]: result }));
  }, []);
  const forget = useCallback((name: string) => {
    setChecks(({ [name]: _, ...rest }) => rest);
  }, []);
  return { checks, check, forget };
}

export function useMCPDiscovery(servers: MCPServer[]) {
  const [data, setData] = useState<MCPDiscovery>();
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);
  const refresh = useCallback(async () => {
    setLoading(true);
    try {
      setData(await api<MCPDiscovery>("mcp/discover"));
      setError("");
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setLoading(false);
    }
  }, []);
  useEffect(() => {
    void refresh();
  }, [refresh, servers]);
  return { data, error, loading, refresh };
}

export async function importMCPServers(ids: string[]) {
  const result = await api<{ names: string[] }>("mcp/import", { ids });
  await useSettingsStore.getState().loadSettings();
  return result.names;
}
