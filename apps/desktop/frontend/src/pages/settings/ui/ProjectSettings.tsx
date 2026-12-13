import { msg } from "../../../shared/i18n/use-translate";
import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import {
  updateProject,
  removeProject,
  projectHooks,
} from "../../../shared/api/workspaces";
import { api } from "../../../shared/api/client";
import { useRouterStore } from "../../../shared/router/hash-router";
import { useSettingsStore } from "../../../entities/settings/model/settings-store";
import type { Project } from "../../../entities/workspace/model/generated-workspace";
import { SettingRow } from "./SettingRow";
import { SettingsGroup } from "./SettingsGroup";
import { SettingsFileButton } from "./SettingsFileButton";
import { Button } from "../../../shared/ui/button";
import { confirmAction } from "../../../shared/ui/confirm-dialog";

export function ProjectSettings({
  project: p,
  panel,
}: {
  project: Project;
  panel: string;
}) {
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
    enabled: panel === "scripts" || panel === "files",
    staleTime: 0,
    queryKey: [
      "settings-hooks",
      p.id,
      p.localSetup,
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
  const [iconError, setIconError] = useState("");
  const [removing, setRemoving] = useState(false);
  const [error, setError] = useState("");
  return (
    <>
      {panel === "project" && (
        <>
          <SettingsGroup title={msg("Repository settings")}>
            <SettingRow
              name="Display name"
              value={p.displayName}
              onSave={(displayName) => save({ displayName })}
            />
            <SettingRow
              name="Project icon"
              detail={msg("Letter or emoji")}
              value={p.icon?.emoji || p.icon?.text || ""}
              onSave={(value) =>
                save({
                  icon: /\p{Extended_Pictographic}/u.test(value)
                    ? { type: "emoji", emoji: value }
                    : { type: "text", text: value },
                })
              }
            />
            <SettingRow name="Icon image">
              <SettingsFileButton
                label={msg("Icon image")}
                accept="image/png,image/jpeg,image/webp"
                onFile={(file) => {
                  setIconError("");
                  if (file.size > 192 * 1024) {
                    setIconError(msg("Choose an image under 192 KiB"));
                    return;
                  }
                  const reader = new FileReader();
                  reader.onerror = () =>
                    setIconError(msg("Could not read the image"));
                  reader.onload = () =>
                    void save({
                      icon: { type: "image", src: String(reader.result) },
                    }).then(
                      () => setIconError(""),
                      (err) => setIconError(String(err)),
                    );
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
              value={p.badgeColor}
              onSave={(badgeColor) => save({ badgeColor })}
            />
          </SettingsGroup>
          <SettingsGroup>
            <SettingRow
              name="Agent Folder Trust"
              detail={
                preTrust
                  ? msg(
                      "Automatically trust this project's worktrees when starting an agent.",
                    )
                  : msg("Automatic folder trust is off in Agents settings.")
              }
              options={[
                ["trusted", "Trust repository"],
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
              multiline
              value={p.sharedPaths?.join("\n")}
              onSave={(v) =>
                save({ sharedPaths: v.split("\n").filter(Boolean) })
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
            value={p.setupAgentStartupPolicy || "start-immediately"}
            options={[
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
              .map(([n, paths]) => n + " = " + paths.join(", "))
              .join("\n")}
            onSave={(v) => {
              const sparsePresets: Record<string, string[]> = {};
              for (const line of v.split("\n").filter(Boolean)) {
                const i = line.indexOf("=");
                if (i < 1) throw Error(msg("Expected name = path"));
                sparsePresets[line.slice(0, i).trim()] = line
                  .slice(i + 1)
                  .split(",")
                  .map((s) => s.trim())
                  .filter(Boolean);
              }
              return save({ sparsePresets });
            }}
          />
          <SettingRow
            name="Shared setup trust"
            detail={
              hooks.data?.trusted
                ? msg("Trusted script version")
                : hooks.data?.hooks.hash
                  ? msg("Approval required")
                  : msg("No shared setup script")
            }
          />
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
            <SettingRow name="soviff.yaml" detail={files.data?.filename}>
              {(files.error || hooks.error || hooks.data?.error) && (
                <span role="alert" className="text-destructive">
                  {String(files.error || hooks.error || hooks.data?.error)}
                </span>
              )}
              {files.isPending ? (
                <span>{msg("Loading…")}</span>
              ) : files.isError ? null : files.data?.filename ? (
                <pre>{files.data.yaml}</pre>
              ) : (
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() =>
                    void navigator.clipboard
                      .writeText("scripts:\n  setup: ''\n  archive: ''\n")
                      .catch((e) => setError(String(e)))
                  }
                >
                  {msg("Copy template")}
                </Button>
              )}
            </SettingRow>
          </SettingsGroup>
          <InstructionFiles repo={p.path} />
        </>
      )}
      {panel === "project" && (
        <SettingsGroup title={msg("Danger zone")}>
          <SettingRow name="Remove project" detail={p.path}>
            <Button
              variant="destructive"
              size="sm"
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

function InstructionFiles({ repo }: { repo: string }) {
  type FileInfo = {
    path: string;
    name: string;
    content: string;
    exists: boolean;
  };
  const files = useQuery({
    staleTime: 0,
    queryKey: ["settings-instructions", repo],
    queryFn: () => api<FileInfo[]>("project/instructions", { repo }),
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
              repo,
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
