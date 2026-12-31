import { useSettingsStore } from "../../entities/settings/model/settings-store";
import { queryOptions, QueryClient, skipToken, useQuery } from "@tanstack/react-query";
import { api } from "./client";
import { isAntigravity, providerDisplayName, type Provider } from "../../entities/provider/model/types";
import type {
  Diff,
  Notes,
  Query,
  Snapshot,
} from "../../entities/diff/model/types";

export type GitFile = {
  previousPath?: string;
  binary?: boolean;
  submodule?: boolean;
  path: string;
  status: string;
  added?: number;
  deleted?: number;
};

export type GitState = {
  deferredCounts?: boolean;
  hiddenFiles?: number;
  repo: string;
  branch: string;
  head: string;
  indexTree: string;
  author: string;
  staged: GitFile[];
  unstaged: GitFile[];
  remotes: string[];
  remoteURLs: Record<string, string[]>;
  fetchURLs?: Record<string, string>;
  trackingRemotes?: string[];
  upstreamGone?: boolean;
  preferredRemote: string;
  upstreamRemote: string;
  upstreamBranch: string;
  ahead?: number;
  behind?: number;
  conflicted: boolean;
  conflictFiles?: Record<string, { kind: string; missing: boolean }>;
  rewriteLease?: string;
};

export type CommitEntry = {
  hash: string;
  shortHash: string;
  subject: string;
  author: string;
  date: string;
};

export type RepoHistory = {
  commits: CommitEntry[];
  refs: string[];
};

export type ReasoningOption = { reasoningEffort: string; description?: string };
export type ServiceTier = { id: string; name: string; description?: string };

export type ModelOptions = {
  displayName?: string;
  description?: string;
  resolvedModel?: string;
  supportedReasoningEfforts?: ReasoningOption[];
  defaultReasoningEffort?: string;
  serviceTiers?: ServiceTier[];
  defaultServiceTier?: string;
};

const effortOrder = new Map(
  ["none", "off", "minimal", "low", "medium", "high", "xhigh", "max", "ultra", "ultracode", "default"]
    .map((name, index) => [name, index]),
);

export type ModelsResponse = {
  cachedModels?: boolean;
  partialModels?: boolean;
  authMethods?: AgentHealth["authMethods"];
  claudeAuto?: boolean;
  modelOptions?: Record<string, ModelOptions>;
  defaultModel?: string;
  configuredServiceTier?: string;
  effortByModel?: Record<string, string[]>;
  ok?: boolean;
  detail?: string;
  models?: string[];
  signInRequired?: boolean;
};

type StarterModel = [id: string, label: string, efforts: string[], defaultEffort?: string];

const signedOutAntigravityModels: StarterModel[] = [
  ["gemini-4-neon", "Gemini 4 Neon", ["low", "medium", "high", "xhigh"]],
  ["gemini-4-carbon", "Gemini 4 Carbon", ["low", "medium", "high"]],
  ["gemini-4-hydrogen", "Gemini 4 Hydrogen", ["low", "medium", "high", "xhigh"]],
  ["gemini-pro-orchestrator-neon", "Orchestrator (Neon)", []],
  ["gemini-pro-orchestrator", "Orchestrator (Carbon)", []],
  ["gemini-pro-orchestrator-argon", "Orchestrator (Argon)", []],
  ["claude-opus-5-5", "Claude Opus 5.5", ["low", "medium", "high"]],
  ["claude-sonnet-5-5", "Claude Sonnet 5.5", ["low", "medium", "high"]],
];

const standardEfforts = ["low", "medium", "high", "xhigh", "max"];
const signedOutClaudeModels: StarterModel[] = [
  ["claude-opus-5-5", "Opus 5.5", standardEfforts],
  ["claude-fable-5-2", "Fable 5.2", standardEfforts],
  ["claude-sonnet-5-5", "Sonnet 5.5", standardEfforts],
  ["claude-haiku-5-5", "Haiku 5.5", standardEfforts],
];

function antigravityCatalogVariant(catalog: ModelsResponse | undefined, id: string) {
  if (catalog?.modelOptions?.[id]) return null;
  const variant = /^(.+)[-:](none|minimal|low|medium|high|xhigh|max)$/.exec(id);
  return variant && catalog?.effortByModel?.[variant[1]]?.includes(variant[2]) ? variant : null;
}

export const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      retry: false,
      refetchOnWindowFocus: false,
      staleTime: 10_000,
    },
  },
});

export const queryKeys = {
  providers: () => ["providers"] as const,
  models: (
    p: Pick<Provider, "id" | "kind" | "binary" | "args" | "extraArgs">,
    cwd = "",
  ) =>
    [
      "models",
      p.id,
      p.kind,
      p.binary,
      p.extraArgs,
      p.args,
      p.kind === "codex" ? cwd : "",
    ] as const,
  modelsByProvider: (providerId: string) => ["models", providerId] as const,
  status: (q: Query) =>
    ["status", q.repo, q.mode, q.base, q.head || ""] as const,
  diff: (q: Query, path: string) =>
    ["diff", q.repo, q.mode, q.base, q.head || "", path] as const,
  notes: (q: Query) => ["notes", q.repo, q.mode, q.base, q.head || ""] as const,
  history: (repo: string) => ["history", repo] as const,
  gitState: (repo: string) => ["git-state", repo] as const,
};

const objectId = /^(?:[a-f0-9]{40}|[a-f0-9]{64})$/i;

export function immutableComparison(q: Query) {
  return (
    q.mode === "turn" ||
    (q.mode === "commit" &&
      objectId.test(q.head || "") &&
      (!q.base || objectId.test(q.base)))
  );
}

export function invalidateRepoQueries(
  repo?: string,
  gitState = true,
  branchChanged = true,
) {
  return queryClient.invalidateQueries({
    predicate: ({ queryKey: [type, target, mode] }) => {
      if (type === "task-status") return gitState;
      if (repo && target !== repo) return false;
      if (type === "git-state") return gitState;
      if (type !== "status" && type !== "diff") return false;
      if (mode === "branch") return branchChanged;
      return (
        mode === "working" ||
        mode === "staged" ||
        mode === "unstaged" ||
        mode === "task"
      );
    },
  });
}

export function invalidateProviderModels(providerId: string) {
  void queryClient.invalidateQueries({
    queryKey: queryKeys.modelsByProvider(providerId),
  });
}

export function useProvidersQuery(includeDisabled = false) {
  const disabled = useSettingsStore((state) => state.settings.disabledAgents);
  return useQuery({
    queryKey: queryKeys.providers(),
    queryFn: ({ signal }) => api<Provider[]>("agent/providers", {}, signal),
    select: (items: Provider[]) => items
      .filter(p => includeDisabled || p.ready && !disabled.includes(p.id))
      .map(p => ({ ...p, name: providerDisplayName(p.name) })),
    staleTime: 30_000,
  });
}

export type AgentHealth = {
  identity?: { email?: string; plan?: string; organization?: string; method?: string };
  ok: boolean;
  signInRequired?: boolean;
  detail: string;
  authMethods?: { id: string; name: string }[];
  terminalOpened?: boolean;
};

export function agentHealthQuery(provider: Provider | undefined) {
  return queryOptions({
    queryKey: ["agent-health", provider?.id, provider?.binary],
    queryFn: provider ? ({ signal }) =>
      api<AgentHealth>("agent/check-provider", { agent: { providers: [provider] } }, signal) : skipToken,
    staleTime: (query) => query.state.data?.signInRequired ? 0 : 60000,
  });
}

export function useAgentHealth(provider: Provider | undefined, enabled: boolean, waitingForLogin = false) {
  return useQuery({
    ...agentHealthQuery(provider),
    enabled: Boolean(provider?.ready && enabled),
    refetchInterval: waitingForLogin ? 3000 : false,
    refetchOnWindowFocus: true,
  });
}

function providerModelsQuery(provider: Provider | null, cwd: string, threadId?: string) {
  return {
    queryKey: provider
      ? [...queryKeys.models(provider, cwd), ...(threadId ? [threadId] : [])]
      : ["models", "none"],
    staleTime: (query: { state: { data?: ModelsResponse } }) =>
      query.state.data?.signInRequired || query.state.data?.cachedModels ? 0 : 5 * 60 * 1000,
    refetchOnWindowFocus: (query: { state: { data?: ModelsResponse } }) =>
      Boolean(query.state.data?.signInRequired || query.state.data?.cachedModels),
    queryFn: async ({
      signal,
    }: {
      signal: AbortSignal;
    }): Promise<ModelsResponse & { models: string[] }> => {
      if (!provider) return { models: [] };
      const res = await api<ModelsResponse>(
        "agent/models",
        {
          agent: {
            providers: [provider],
            cwd,
            threadId,
          },
        },
        signal,
      );
      if (provider.kind === "codex") {
        if (provider.ready && !res.signInRequired && (res.cachedModels || !res.models?.length)) {
          const health = await queryClient.fetchQuery(agentHealthQuery(provider));
          res.signInRequired = health.signInRequired;
        }
        const models = [...new Set((res.models || []).filter(Boolean))];
        const live = provider.ready && res.ok !== false && !res.cachedModels && !res.signInRequired;
        return {
          ...res,
          models,
          cachedModels: !live && models.length > 0,
          defaultModel: live && res.defaultModel && models.includes(res.defaultModel) ? res.defaultModel : undefined,
        };
      }
      if (!res.models?.length || res.partialModels) {
        const cliModels = provider.kind === "claude" ? signedOutClaudeModels : undefined;
        if (cliModels && !res.models?.length && provider.ready && !res.signInRequired) {
          const health = await queryClient.fetchQuery(agentHealthQuery(provider));
          res.signInRequired = health.signInRequired;
        }
        const antigravity = isAntigravity(provider);
        const signedOut = res.signInRequired || !provider.ready;
        const starter = antigravity ? signedOutAntigravityModels : cliModels;
        const useStarter = antigravity
          ? signedOut && !res.models?.length
          : signedOut || (res.partialModels && !res.models?.length);
        if (starter && useStarter) {
          const listed = res.models ?? [];
          const catalog = starter.filter(([id, label]) =>
            listed.includes(id) || !listed.some((model) => res.modelOptions?.[model]?.displayName === label),
          );
          res.models = [...new Set([...catalog.map(([id]) => id), ...listed])];
          if (!antigravity) res.defaultModel ||= res.models[0];
          res.modelOptions ??= {};
          res.effortByModel ??= {};
          for (const [id, displayName, efforts, defaultReasoningEffort] of catalog) {
            res.modelOptions[id] = { displayName, defaultReasoningEffort, ...res.modelOptions[id] };
            res.effortByModel[id] ??= efforts;
          }
        } else if (!res.models?.length && res.ok === false && !res.signInRequired && res.detail) {
          throw new Error(res.detail);
        }
      }
      const models = [...new Set((res.models || []).filter(Boolean))];
      if (provider.model && !models.includes(provider.model) &&
          !(isAntigravity(provider) && antigravityCatalogVariant(res, provider.model)))
        models.unshift(provider.model);
      return { ...res, models };
    },
  };
}

export function useProviderModelsQuery(
  provider: Provider | null,
  enabled: boolean,
  cwd = "",
  threadId?: string,
) {
  return useQuery({
    ...providerModelsQuery(provider, cwd, threadId),
    enabled: Boolean(provider && enabled),
  });
}

export function modelControls(
  provider: Provider | undefined,
  catalog: ModelsResponse | undefined,
  selectedModel = "",
  requestedEffort = "",
) {
  const configuredModel = selectedModel || provider?.model || catalog?.defaultModel || "";
  const savedVariant = provider && isAntigravity(provider)
    ? antigravityCatalogVariant(catalog, configuredModel)
    : null;
  const model = savedVariant?.[1] ?? configuredModel;
  const options = catalog?.modelOptions?.[model];
  const efforts =
    options?.supportedReasoningEfforts ??
    (
      catalog?.effortByModel?.[model] ??
      provider?.capabilities?.effort ??
      []
    ).map((reasoningEffort) => ({ reasoningEffort }));
  const orderedEfforts = [...efforts].sort((a, b) =>
    (effortOrder.get(a.reasoningEffort) ?? 100) - (effortOrder.get(b.reasoningEffort) ?? 100),
  );
  const effort =
    [requestedEffort, savedVariant?.[2], options?.defaultReasoningEffort].find((name) =>
      efforts.some((option) => option.reasoningEffort === name),
    ) ??
    efforts[1]?.reasoningEffort ??
    efforts[0]?.reasoningEffort;
  const tiers = options?.serviceTiers || [];
  const defaultTier = catalog?.configuredServiceTier || options?.defaultServiceTier || "default";
  return { model, efforts: orderedEfforts, effort, tiers, defaultTier };
}

export function useStatusQuery(query: Query, enabled = true) {
  return useQuery({
    staleTime: immutableComparison(query) ? Infinity : 10000,
    queryKey: queryKeys.status(query),
    enabled: Boolean(query.repo && enabled),
    queryFn: ({ signal }) => api<Snapshot>("status", query, signal),
    placeholderData: (prev, previousQuery) =>
      prev?.repo === query.repo &&
      previousQuery?.queryKey[2] === query.mode &&
      previousQuery?.queryKey[3] === query.base &&
      previousQuery?.queryKey[4] === (query.head || "")
        ? prev
        : undefined,
  });
}

export function useDiffQuery(query: Query, path: string, enabled = true) {
  return useQuery({
    staleTime: immutableComparison(query) ? Infinity : 10000,
    queryKey: queryKeys.diff(query, path),
    enabled: Boolean(query.repo && path && enabled),
    queryFn: ({ signal }) => api<Diff>("diff", { ...query, path }, signal),
  });
}

export function useNotesQuery(query: Query, enabled = true) {
  return useQuery({
    queryKey: queryKeys.notes(query),
    enabled: Boolean(query.repo && enabled),
    queryFn: ({ signal }) => api<Notes>("load", query, signal),
  });
}

export function useGitStateQuery(repo: string, enabled = true) {
  return useQuery({
    queryKey: queryKeys.gitState(repo),
    enabled: Boolean(repo && enabled),
    queryFn: ({ signal }) => api<GitState>("git/state", { repo, action: "summary" }, signal),
    retry: (count, error) => count === 0 && "code" in error && error.code === "git_checkout_changed",
    retryDelay: 200,
  });
}
