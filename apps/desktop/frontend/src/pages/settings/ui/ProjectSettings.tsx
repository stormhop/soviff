import { msg } from "../../../shared/i18n/use-translate";
import { useState } from "react";
import { Check } from "lucide-react";
import { RefreshIcon } from "../../../shared/ui/refresh-icon";
import { ProjectBadge } from "../../../entities/project/ui/ProjectBadge";
import { useMutation, useQuery } from "@tanstack/react-query";
import {
  updateProject,
  removeProject,
  projectHooks,
} from "../../../shared/api/workspaces";
import { api } from "../../../shared/api/client";
import { copyText } from "../../../shared/lib/clipboard";
import { useRouterStore } from "../../../shared/router/hash-router";
import { useSettingsStore } from "../../../entities/settings/model/settings-store";
import type { Project } from "../../../entities/workspace/model/generated-workspace";
import type { ProjectDefaults } from "./setting-defaults";
import { SettingRow } from "./SettingRow";
import { SettingsGroup } from "./SettingsGroup";
import { SettingsFileButton } from "./SettingsFileButton";
import { Button } from "../../../shared/ui/button";
import { confirmAction } from "../../../shared/ui/confirm-dialog";

export function ProjectSettings({
  project: p,
  panel,
  defaults,
}: {
  project: Project;
  panel: string;
  defaults?: ProjectDefaults;
}) {
  const git = p.kind === "git";
  const globalPrefix = useSettingsStore((s) => s.settings.branchPrefix);
  const globalDirectory = useSettingsStore(
    (s) => s.settings.workspaceDirectory,
  );
  const preTrust = useSettingsStore(
    (s) => s.settings.agentWorkspaceTrustEnabled,
  );
  const save = (patch: Parameters<typeof updateProject>[1]) =>
    updateProject(p.id, patch);
  const hooks = useQuery({
    enabled: git && (panel === "scripts" || panel === "files"),
    staleTime: 0,
    queryKey: [
      "settings-hooks",
      p.id,
      p.localSetup,
      p.setupAgentStartupPolicy,
      p.setupRunPolicy,
      p.commandSourcePolicy,
      p.trustedSetupHash,
    ],
    queryFn: () => projectHooks(p.id),
  });
  const files = useQuery({
    enabled: panel === "files",
    staleTime: 0,
    queryKey: ["settings-project-files", p.id],
    queryFn: () =>
      api<{ yaml: string; filename: string; configs: string[] }>(
        "settings/project-files",
        {
          projectId: p.id,
        },
      ),
  });
  const hookError =
    hooks.error || hooks.data?.error || hooks.data?.hooks.warning;
  const [iconError, setIconError] = useState("");
  const { data: iconSource } = useQuery({
    enabled: panel === "project" && p.kind === "git",
    queryKey: ["project-icon-source", p.id],
    queryFn: () =>
      api<{ provider: "GitHub" | "GitLab" | ""; label: string }>(
        "project/icon-source",
        { id: p.id },
      ),
  });
  const provider = iconSource?.provider;
  const refreshIcon = useMutation({
    mutationFn: () =>
      api<Project>("project/refresh-icon", { id: p.id, provider }),
    onMutate: () => setIconError(""),
    onError: () =>
      setIconError(msg("Could not load the {{provider}} avatar", { provider })),
  });
  const remoteIcon =
    p.icon?.type === "image" && p.icon.source === provider?.toLowerCase();
  const [removing, setRemoving] = useState(false);
  const [error, setError] = useState("");
  return (
    <>
      {panel === "project" && (
        <>
          <SettingsGroup
            title={msg(git ? "Repository settings" : "Folder settings")}
            description={
              git
                ? undefined
                : msg("Worktrees and setup scripts require a Git repository.")
            }
          >
            <SettingRow
              name="Display name"
              resetValue={defaults?.displayName}
              value={p.displayName}
              onSave={(displayName) => save({ displayName })}
            />
            <SettingRow
              name="Project icon"
              detail={msg("Letter or emoji")}
              value={p.icon?.emoji || p.icon?.text || ""}
              onSave={(value) => {
                setIconError("");
                refreshIcon.reset();
                return save({
                  icon: /\p{Extended_Pictographic}/u.test(value)
                    ? { type: "emoji", emoji: value }
                    : { type: "text", text: value },
                });
              }}
            />
            <SettingRow
              name="Icon image"
              detail={
                iconSource?.provider === "GitLab"
                  ? msg("GitLab project {{project}}", {
                      project: iconSource.label,
                    })
                  : iconSource?.provider === "GitHub"
                    ? msg("GitHub avatar of @{{owner}}", {
                        owner: iconSource.label,
                      })
                    : undefined
              }
            >
              <ProjectBadge project={p} className="size-7" />
              {provider && (
                <Button
                  size="sm"
                  variant="outline"
                  disabled={refreshIcon.isPending}
                  onClick={() => refreshIcon.mutate()}
                >
                  {refreshIcon.isSuccess && remoteIcon ? (
                    <Check aria-label={msg("Updated")} />
                  ) : (
                    <RefreshIcon busy={refreshIcon.isPending} />
                  )}
                  {refreshIcon.isPending
                    ? msg("Refreshing…")
                    : remoteIcon
                      ? msg("Refresh from {{provider}}", { provider })
                      : msg("Use {{provider}} avatar", { provider })}
                </Button>
              )}
              <SettingsFileButton
                label={msg("Icon image")}
                disabled={refreshIcon.isPending}
                accept="image/png,image/jpeg,image/webp"
                onFile={(file) => {
                  refreshIcon.reset();
                  setIconError("");
                  if (file.size > 192 * 1024) {
                    setIconError(msg("Choose an image under 192 KiB"));
                    return;
                  }
                  const reader = new FileReader();
                  reader.onerror = () =>
                    setIconError(msg("Could not read the image"));
                  reader.onload = async () => {
                    const image = new Image();
                    image.src = String(reader.result);
                    try {
                      await image.decode();
                    } catch {
                      setIconError(msg("Could not read the image"));
                      return;
                    }
                    try {
                      await save({ icon: { type: "image", src: image.src } });
                    } catch (e) {
                      setIconError(
                        e instanceof Error ? msg(e.message) : String(e),
                      );
                    }
                  };
                  reader.readAsDataURL(file);
                }}
              />
              {iconError && (
                <p role="alert" className="text-destructive">
                  {iconError}
                </p>
              )}
            </SettingRow>
            <SettingRow
              name="Badge color"
              resetValue={defaults?.badgeColor}
              value={p.badgeColor}
              onSave={(badgeColor) => save({ badgeColor })}
            />
          </SettingsGroup>
          <SettingsGroup title={msg("Agents")}>
            <SettingRow
              name="Agent Folder Trust"
              detail={
                !preTrust
                  ? msg("Automatic folder trust is off in Agents settings.")
                  : git
                    ? msg(
                        "Automatically trust this project's worktrees when starting an agent.",
                      )
                    : msg(
                        "Automatically trust this folder when starting an agent.",
                      )
              }
              options={[
                ["trusted", git ? "Trust repository" : "Trust folder"],
                ["denied", "Let agents ask"],
              ]}
              segmented
              disabled={!preTrust}
              value={p.agentTrust === "denied" ? "denied" : "trusted"}
              onSave={(agentTrust) => save({ agentTrust })}
            />
          </SettingsGroup>
        </>
      )}
      {panel === "worktrees" && (
        <>
          <SettingsGroup title={msg("Branches")}>
            <SettingRow
              name="Default worktree base"
              resetValue=""
              value={p.worktreeBaseRef}
              onSave={(worktreeBaseRef) => save({ worktreeBaseRef })}
            />
            <SettingRow
              name="Project branch prefix"
              resetValue=""
              placeholder={globalPrefix || msg("Use global setting")}
              detail={msg(
                p.branchPrefix
                  ? "Only for this project"
                  : "Inherited from the app",
              )}
              value={p.branchPrefix}
              onSave={(branchPrefix) => save({ branchPrefix })}
            />
            <SettingRow
              name="Refresh local base"
              resetValue=""
              options={[
                ["", "Use global setting"],
                ["true", "On"],
                ["false", "Off"],
              ]}
              value={String(p.keepLocalMainUpToDate ?? "")}
              onSave={(v) =>
                save({ keepLocalMainUpToDate: v === "" ? null : v === "true" })
              }
            />
          </SettingsGroup>
          <SettingsGroup title={msg("Worktree files")}>
            <SettingRow
              name="Worktree location"
              resetValue=""
              placeholder={globalDirectory || msg("Use default location")}
              detail={msg(
                p.worktreeBasePath
                  ? "Only for this project"
                  : "Inherited from the app",
              )}
              path
              value={p.worktreeBasePath}
              onSave={(worktreeBasePath) => save({ worktreeBasePath })}
            />
            <SettingRow
              name="Worktree shared paths"
              detail={msg(
                "Copy Git-ignored files and folders into each new worktree. Enter one relative path per line.",
              )}
              resetValue=""
              multiline
              value={p.sharedPaths?.join("\n")}
              onSave={(v) =>
                save({
                  sharedPaths: v
                    .split("\n")
                    .map((path) => path.trim())
                    .filter(Boolean),
                })
              }
            />
          </SettingsGroup>
        </>
      )}
      {panel === "scripts" && (
        <SettingsGroup title={msg("Scripts")}>
          <SettingRow
            name="Setup script"
            multiline
            value={p.localSetup}
            onSave={(localSetup) => save({ localSetup })}
          />
          <SettingRow
            name="Archive script"
            multiline
            value={p.localArchive}
            onSave={(localArchive) => save({ localArchive })}
          />
          <SettingRow
            name="When to run setup"
            value={p.setupRunPolicy || "run-by-default"}
            options={[
              ["run-by-default", "Run by default"],
              ["ask-every-time", "Ask every time"],
              ["skip-by-default", "Skip by default"],
            ]}
            onSave={(setupRunPolicy) => save({ setupRunPolicy })}
          />
          <SettingRow
            name="Command source"
            value={p.commandSourcePolicy || "auto"}
            options={[
              ["auto", "Automatic"],
              ["local-only", "Local only"],
              ["shared-only", "Shared only"],
              ["run-both", "Run both"],
            ]}
            onSave={(commandSourcePolicy) => save({ commandSourcePolicy })}
          />
          <SettingRow
            name="Agent startup"
            value={p.setupAgentStartupPolicy}
            resetValue=""
            detail={
              !p.setupAgentStartupPolicy && !hooks.isPending && !hookError
                ? msg(
                    hooks.data?.hooks.setupAgentStartupPolicy ===
                      "wait-for-setup"
                      ? "Wait for setup"
                      : "Start immediately",
                  )
                : undefined
            }
            options={[
              ["", "Use soviff.yaml"],
              ["start-immediately", "Start immediately"],
              ["wait-for-setup", "Wait for setup"],
            ]}
            onSave={(setupAgentStartupPolicy) =>
              save({ setupAgentStartupPolicy })
            }
          />
          <SettingRow
            name="Sparse checkout presets"
            detail={msg("One preset per line, in the form name = path, path")}
            multiline
            value={Object.entries(p.sparsePresets || {})
              .map(([n, paths]) => n + " = " + (paths ?? []).join(", "))
              .join("\n")}
            onSave={(v) => {
              const sparsePresets: Record<string, string[]> =
                Object.create(null);
              for (const line of v.split("\n")) {
                if (!line.trim()) continue;
                const i = line.indexOf("=");
                if (i < 1) throw Error(msg("Expected name = path"));
                const name = line.slice(0, i).trim();
                const paths = line
                  .slice(i + 1)
                  .split(",")
                  .map((s) => s.trim());
                if (!name || paths.some((path) => !path))
                  throw Error(
                    msg("Each preset needs a name and at least one path"),
                  );
                if (Object.hasOwn(sparsePresets, name))
                  throw Error(msg("Preset names must be unique"));
                sparsePresets[name] = paths;
              }
              return save({ sparsePresets });
            }}
          />
          <SettingRow
            name="Shared setup trust"
            detail={
              hooks.isPending
                ? msg("Loading…")
                : hookError
                  ? undefined
                  : !hooks.data?.hooks.hash
                    ? msg("No setup commands")
                    : hooks.data.trusted &&
                        p.setupRunPolicy !== "ask-every-time"
                      ? msg("Trusted script version")
                      : msg("Approval required")
            }
          >
            {hookError && (
              <span role="alert" className="text-destructive">
                {String(hookError)}
              </span>
            )}
          </SettingRow>
        </SettingsGroup>
      )}
      {panel === "files" && (
        <>
          <SettingsGroup title={msg("Configuration files")}>
            <SettingRow
              name="MCP configs"
              detail={
                files.data?.configs.join(", ") ||
                (files.isPending
                  ? msg("Loading…")
                  : msg("No project MCP configs found"))
              }
            />
            {git && (
              <SettingRow name="soviff.yaml" detail={files.data?.filename}>
                {(files.error || hookError) && (
                  <span role="alert" className="text-destructive">
                    {String(files.error || hookError)}
                  </span>
                )}
                {files.isPending ? (
                  <span className="loading-cue">{msg("Loading…")}</span>
                ) : files.isError ? null : files.data?.filename ? (
                  <pre>{files.data.yaml}</pre>
                ) : (
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() =>
                      void copyText("scripts:\n  setup: ''\n  archive: ''\n").then(
                        () => setError(""),
                        (e) => setError(String(e)),
                      )
                    }
                  >
                    {msg("Copy template")}
                  </Button>
                )}
              </SettingRow>
            )}
          </SettingsGroup>
          <InstructionFiles projectId={p.id} />
        </>
      )}
      {panel === "project" && (
        <SettingsGroup title={msg("Danger zone")}>
          <SettingRow name="Remove project" detail={p.path}>
            <Button
              variant="outline"
              size="sm"
              className="text-destructive hover:text-destructive"
              disabled={removing}
              onClick={async () => {
                if (
                  !(await confirmAction({
                    title: msg("Remove ") + p.displayName + "?",
                    description: msg("Remove this project from Soviff."),
                    confirmLabel: msg("Remove project"),
                    destructive: true,
                  }))
                )
                  return;
                setRemoving(true);
                try {
                  await removeProject(p.id);
                  useRouterStore.getState().navigate({
                    screen: "settings",
                    settingsSection: "general",
                  });
                } catch (e) {
                  setError(String(e));
                  setRemoving(false);
                }
              }}
            >
              {msg("Remove project…")}
            </Button>
          </SettingRow>
        </SettingsGroup>
      )}
      {error && <div role="alert">{error}</div>}
    </>
  );
}

function InstructionFiles({ projectId }: { projectId: string }) {
  type FileInfo = {
    path: string;
    name: string;
    content: string;
    exists: boolean;
  };
  const files = useQuery({
    staleTime: 0,
    queryKey: ["settings-instructions", projectId],
    queryFn: () => api<FileInfo[]>("project/instructions", { projectId }),
  });
  return (
    <SettingsGroup id="instruction-files" title={msg("Instruction files")}>
      {files.error && <p role="alert">{String(files.error)}</p>}
      {files.data?.map((file) => (
        <SettingRow
          key={file.path}
          name={msg("{{file}} contents", { file: file.name })}
          detail={file.exists ? msg("Project root") : msg("Edit to create")}
          multiline
          value={file.content}
          onSave={async (text) => {
            await api("project/instructions/save", {
              projectId,
              path: file.path,
              text,
            });
            await files.refetch();
          }}
        />
      ))}
    </SettingsGroup>
  );
}
