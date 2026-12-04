import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "../../../shared/api/client";
import { SettingRow } from "./SettingRow";

export function OrchestrationCoverage() {
  const client = useQueryClient();
  const key = ["orchestration-coverage"];
  const coverage = useQuery({
    queryKey: key,
    queryFn: () => api<Record<string, string>>("orchestration/coverage"),
  });
  const install = useMutation({
    mutationFn: () => api<Record<string, string>>("orchestration/install"),
    onSuccess: (value) => client.setQueryData(key, value),
  });
  return <>
    <SettingRow name="Orchestration skill" detail="Make the version-matched guide available to Claude and Codex.">
      <button className="btn" disabled={install.isPending} onClick={() => install.mutate()}>Install orchestration skill</button>
    </SettingRow>
    <SettingRow name="Agent coverage">
      <div>{["claude", "codex"].map((agent) => <div key={agent}>{agent === "claude" ? "Claude" : "Codex"} · {coverage.data?.[agent] ?? "Checking…"}</div>)}</div>
    </SettingRow>
    {(coverage.error || install.error) && <div role="alert">{String(coverage.error || install.error)}</div>}
  </>;
}
