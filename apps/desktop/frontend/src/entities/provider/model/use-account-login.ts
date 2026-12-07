import { useEffect, useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "../../../shared/api/client";
import { invalidateProviderModels } from "../../../shared/api/query-client";

type AccountLogin = {
  id: string;
  phase: "idle" | "waiting" | "signed-in" | "expired" | "failed" | "cancelled";
  accountId: string;
  url?: string;
  error?: string;
  copyLink?: boolean;
  answered?: boolean;
};

export function useAccountLogin(
  provider: string,
  agentId: string,
  enabled = true,
) {
  const client = useQueryClient();
  const key = ["managed-account-login", provider];
  const query = useQuery({
    queryKey: key,
    queryFn: ({ signal }) =>
      api<AccountLogin>(
        "accounts/manage",
        { provider, action: "pending-sign-in" },
        signal,
      ),
    enabled,
    staleTime: 0,
    refetchInterval: (q) => (q.state.data?.phase === "waiting" ? 450 : false),
    refetchIntervalInBackground: true,
  });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [code, setCode] = useState("");
  const handled = useRef("");
  const flow = query.data;
  useEffect(() => setCode(""), [flow?.id]);
  useEffect(() => {
    if (!enabled || flow?.phase !== "signed-in" || handled.current === flow.id)
      return;
    handled.current = flow.id;
    setError("");
    for (const prefix of [
      ["provider-accounts"],
      ["account-health", provider],
      ["agent-health", agentId],
      ["status-usage", provider],
      ["usage-poll", provider],
      ...(provider === "antigravity" ? [["antigravity-chat-auth"]] : []),
    ]) {
      void client.invalidateQueries({ queryKey: prefix });
    }
    invalidateProviderModels(agentId);
    setCode("");
  }, [enabled, flow, client, provider, agentId]);

  async function change(action: string, id?: string, copyLink = false, threadId?: string) {
    setBusy(true);
    setError("");
    try {
      const next = await api<AccountLogin>("accounts/manage", {
        provider,
        action,
        id,
        copyLink,
        threadId,
        agent: { provider: agentId },
      });
      await client.cancelQueries({ queryKey: key });
      client.setQueryData(key, next);
    } catch (e) {
      setError((e as Error).message);
      if (provider === "antigravity" && action === "sign-in-active")
        invalidateProviderModels(agentId);
      void query.refetch();
    } finally {
      setBusy(false);
    }
  }

  async function answer() {
    if (!flow?.id || !code.trim()) return;
    setBusy(true);
    setError("");
    try {
      const next = await api<AccountLogin>("accounts/manage", {
        provider,
        action: "sign-in-answer",
        id: flow.id,
        text: code.trim(),
      });
      setCode("");
      await client.cancelQueries({ queryKey: key });
      client.setQueryData(key, next);
    } catch (e) {
      setError((e as Error).message);
      void query.refetch();
    } finally {
      setBusy(false);
    }
  }

  async function openLink(url: string) {
    setError("");
    try {
      await api("terminal/open-link", { text: url });
    } catch (e) {
      setError((e as Error).message);
    }
  }

  return {
    flow,
    code,
    setCode,
    answer,
    openLink,
    error,
    submitting: busy,
    busy: busy || flow?.phase === "waiting",
    start: (id?: string, copyLink = false) =>
      change(id === undefined ? "add-and-sign-in" : "sign-in", id, copyLink),
    startActive: (threadId?: string) => change("sign-in-active", undefined, false, threadId),
    cancel: () => change("sign-in-cancel", flow?.id),
  };
}
