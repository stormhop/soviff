import { useProvidersQuery } from "../../../../shared/api/query-client";
import { isAntigravity } from "../../../../entities/provider/model/types";
import { providerName } from "./usage-summary";

export type ProviderLook = { label: string; color: string };

const colors: Record<string, string> = {
  codex: "var(--primary)",
  claude: "var(--provider-claude)",
  antigravity: "var(--provider-antigravity)",
};
const spare = ["var(--status-success)", "var(--status-merged)", "var(--status-warning)"];

export function useProviderLooks(ids: string[]) {
  const catalog = useProvidersQuery(true);
  return (id: string): ProviderLook => {
    const agent = catalog.data?.find((item) => item.id === id);
    return {
      label: agent?.name || providerName(id),
      color: agent && isAntigravity(agent) ? colors.antigravity : colors[id] ?? spare[Math.max(0, ids.indexOf(id)) % spare.length],
    };
  };
}
