import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import {
  updateProject,
  removeProject,
  projectHooks,
} from "../../../shared/api/workspaces";
import { api } from "../../../shared/api/client";
import { useRouterStore } from "../../../shared/router/hash-router";
import type { Project } from "../../../entities/workspace/model/generated-workspace";
import { SettingRow } from "./SettingRow";

export function ProjectSettings({ project: p }: { project: Project }) {
  const save = (patch: Parameters<typeof updateProject>[1]) =>
    updateProject(p.id, patch);
  const hooks = useQuery({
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
    queryKey: ["settings-project-files", p.id],
    queryFn: () =>
      api<{ yaml: string; filename: string; configs: string[] }>("settings/project-files", {
        projectId: p.id,
      }),
  });
  const [confirm, setConfirm] = useState(false);
  const [error, setError] = useState("");
  return (
    <>
      <h2>Repository settings</h2>
      <SettingRow
        name="Display name"
        value={p.displayName}
        onSave={(displayName) => save({ displayName })}
      />
      <SettingRow
        name="Project icon"
        detail="Letter or emoji"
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
        <input
          type="file"
          accept="image/png,image/jpeg,image/webp"
          aria-label="Icon image"
          onChange={async (e) => {
            const file = e.target.files?.[0];
            if (!file) return;
            if (file.size > 192 * 1024) {
              setError("Choose an image under 192 KiB");
              return;
            }
            const reader = new FileReader();
            reader.onload = () =>
              void save({
                icon: { type: "image", src: String(reader.result) },
              }).catch((err) => setError(String(err)));
            reader.readAsDataURL(file);
          }}
        />
      </SettingRow>
      <SettingRow
        name="Badge color"
        value={p.badgeColor}
        onSave={(badgeColor) => save({ badgeColor })}
      />
      <h2>Worktrees</h2>
      <SettingRow
        name="Default worktree base"
        value={p.worktreeBaseRef}
        onSave={(worktreeBaseRef) => save({ worktreeBaseRef })}
      />
      <SettingRow
        name="Project branch prefix"
        value={p.branchPrefix}
        onSave={(branchPrefix) => save({ branchPrefix })}
      />
      <SettingRow
        name="Refresh local base"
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
      <SettingRow
        name="Worktree location"
        path
        value={p.worktreeBasePath}
        onSave={(worktreeBasePath) => save({ worktreeBasePath })}
      />
      <SettingRow
        name="Worktree shared paths"
        multiline
        value={p.sharedPaths?.join("\n")}
        onSave={(v) => save({ sharedPaths: v.split("\n").filter(Boolean) })}
      />
      <h2>Setup and archive</h2>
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
        onSave={(setupAgentStartupPolicy) => save({ setupAgentStartupPolicy })}
      />
      <SettingRow
        name="Sparse checkout presets"
        detail="One preset per line, in the form name = path, path"
        multiline
        value={Object.entries(p.sparsePresets || {})
          .map(([n, paths]) => n + " = " + paths.join(", "))
          .join("\n")}
        onSave={(v) => {
          const sparsePresets: Record<string, string[]> = {};
          for (const line of v.split("\n").filter(Boolean)) {
            const i = line.indexOf("=");
            if (i < 1) throw Error("Expected name = path");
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
        name="MCP configs"
        detail={
          files.data?.configs.join(", ") ||
          (files.isPending ? "Loading…" : "No project MCP configs found")
        }
      />
      <SettingRow
        name="Shared setup trust"
        detail={
          (hooks.data?.trusted
            ? "Trusted script version"
            : hooks.data?.hooks.hash
              ? "Approval required"
              : "No shared setup script")
        }
      />
      <SettingRow name="hunklo.yaml" detail={files.data?.filename}>
        {(files.error || hooks.error || hooks.data?.error) && <span role="alert" className="text-destructive">
          {String(files.error || hooks.error || hooks.data?.error)}
        </span>}
        {files.isPending ? <span>Loading…</span> : files.isError ? null : files.data?.filename ? (
          <pre>{files.data.yaml}</pre>
        ) : (
          <button
            className="btn"
            onClick={() =>
              void navigator.clipboard
                .writeText("scripts:\n  setup: ''\n  archive: ''\n")
                .catch((e) => setError(String(e)))
            }
          >
            Copy template
          </button>
        )}
      </SettingRow>
      <InstructionFiles repo={p.path} />
      <SettingRow name="Remove project" detail={p.path}>
        <button
          className="btn"
          onClick={async () => {
            if (!confirm) {
              setConfirm(true);
              return;
            }
            try {
              await removeProject(p.id);
              useRouterStore
                .getState()
                .navigate({ screen: "settings", settingsSection: "general" });
            } catch (e) {
              setError(String(e));
            }
          }}
        >
          {confirm ? "Confirm removal" : "Remove project"}
        </button>
        {confirm && (
          <button className="btn" onClick={() => setConfirm(false)}>
            Cancel
          </button>
        )}
      </SettingRow>
      {error && (
        <div role="alert">{error}</div>
      )}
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
    queryKey: ["settings-instructions", repo],
    queryFn: () => api<FileInfo[]>("project/instructions", { repo }),
  });
  return (
    <section id="instruction-files">
      <h2>Instruction files</h2>
      {files.error && <p role="alert">{String(files.error)}</p>}
      {files.data?.map((file) => (
        <SettingRow
          key={file.path}
          name={file.name + " contents"}
          detail={file.exists ? "Project root" : "Edit to create"}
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
    </section>
  );
}
