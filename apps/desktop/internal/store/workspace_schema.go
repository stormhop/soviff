package store

import "database/sql"

func initWorkspaceSchema(db *sql.DB) error {
	_, err := db.Exec(`CREATE TABLE IF NOT EXISTS projects (
id TEXT PRIMARY KEY,
data TEXT NOT NULL CHECK(json_valid(data)),
path TEXT GENERATED ALWAYS AS (json_extract(data,'$.path')) VIRTUAL,
kind TEXT GENERATED ALWAYS AS (json_extract(data,'$.kind')) VIRTUAL,
display_name TEXT GENERATED ALWAYS AS (json_extract(data,'$.displayName')) VIRTUAL,
badge_color TEXT GENERATED ALWAYS AS (json_extract(data,'$.badgeColor')) VIRTUAL,
icon TEXT GENERATED ALWAYS AS (json_extract(data,'$.icon')) VIRTUAL,
worktree_base_ref TEXT GENERATED ALWAYS AS (json_extract(data,'$.worktreeBaseRef')) VIRTUAL,
worktree_base_path TEXT GENERATED ALWAYS AS (json_extract(data,'$.worktreeBasePath')) VIRTUAL,
git_username TEXT GENERATED ALWAYS AS (json_extract(data,'$.gitUsername')) VIRTUAL,
project_group_id TEXT GENERATED ALWAYS AS (json_extract(data,'$.projectGroupId')) VIRTUAL,
sort_order INTEGER GENERATED ALWAYS AS (json_extract(data,'$.sortOrder')) VIRTUAL,
hidden_at TEXT GENERATED ALWAYS AS (json_extract(data,'$.hiddenAt')) VIRTUAL,
added_at TEXT GENERATED ALWAYS AS (json_extract(data,'$.addedAt')) VIRTUAL,
UNIQUE(path)
);
CREATE TABLE IF NOT EXISTS archived_thread_locations (
thread_id TEXT PRIMARY KEY REFERENCES threads(id) ON DELETE CASCADE,
path TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS workspaces (
id TEXT PRIMARY KEY,
data TEXT NOT NULL CHECK(json_valid(data)),
prunable INTEGER GENERATED ALWAYS AS (json_extract(data,'$.prunable')) VIRTUAL,
archived_checkout TEXT GENERATED ALWAYS AS (json_extract(data,'$.archivedCheckout')) VIRTUAL,
project_id TEXT GENERATED ALWAYS AS (json_extract(data,'$.projectId')) VIRTUAL,
kind TEXT GENERATED ALWAYS AS (json_extract(data,'$.kind')) VIRTUAL,
path TEXT GENERATED ALWAYS AS (json_extract(data,'$.path')) VIRTUAL,
branch TEXT GENERATED ALWAYS AS (json_extract(data,'$.branch')) VIRTUAL,
head TEXT GENERATED ALWAYS AS (json_extract(data,'$.head')) VIRTUAL,
base_ref TEXT GENERATED ALWAYS AS (json_extract(data,'$.baseRef')) VIRTUAL,
is_main INTEGER GENERATED ALWAYS AS (json_extract(data,'$.isMain')) VIRTUAL,
display_name TEXT GENERATED ALWAYS AS (json_extract(data,'$.displayName')) VIRTUAL,
display_name_is_pinned INTEGER GENERATED ALWAYS AS (json_extract(data,'$.displayNameIsPinned')) VIRTUAL,
comment TEXT GENERATED ALWAYS AS (json_extract(data,'$.comment')) VIRTUAL,
workspace_status TEXT GENERATED ALWAYS AS (json_extract(data,'$.workspaceStatus')) VIRTUAL,
parent_id TEXT GENERATED ALWAYS AS (json_extract(data,'$.parentId')) VIRTUAL,
linked_items TEXT GENERATED ALWAYS AS (json_extract(data,'$.linkedItems')) VIRTUAL,
is_archived INTEGER GENERATED ALWAYS AS (json_extract(data,'$.isArchived')) VIRTUAL,
is_sleeping INTEGER GENERATED ALWAYS AS (json_extract(data,'$.isSleeping')) VIRTUAL,
is_unread INTEGER GENERATED ALWAYS AS (json_extract(data,'$.isUnread')) VIRTUAL,
is_pinned INTEGER GENERATED ALWAYS AS (json_extract(data,'$.isPinned')) VIRTUAL,
is_muted INTEGER GENERATED ALWAYS AS (json_extract(data,'$.isMuted')) VIRTUAL,
sort_order INTEGER GENERATED ALWAYS AS (json_extract(data,'$.sortOrder')) VIRTUAL,
manual_order INTEGER GENERATED ALWAYS AS (json_extract(data,'$.manualOrder')) VIRTUAL,
last_activity_at TEXT GENERATED ALWAYS AS (json_extract(data,'$.lastActivityAt')) VIRTUAL,
created_at TEXT GENERATED ALWAYS AS (json_extract(data,'$.createdAt')) VIRTUAL,
creation_source TEXT GENERATED ALWAYS AS (json_extract(data,'$.creationSource')) VIRTUAL,
created_with_agent TEXT GENERATED ALWAYS AS (json_extract(data,'$.createdWithAgent')) VIRTUAL,
preserve_branch_on_delete INTEGER GENERATED ALWAYS AS (json_extract(data,'$.preserveBranchOnDelete')) VIRTUAL,
branch_name_is_user_chosen INTEGER GENERATED ALWAYS AS (json_extract(data,'$.branchNameIsUserChosen')) VIRTUAL,
sparse_directories TEXT GENERATED ALWAYS AS (json_extract(data,'$.sparseDirectories')) VIRTUAL,
setup_state TEXT GENERATED ALWAYS AS (json_extract(data,'$.setupState')) VIRTUAL,
setup_error TEXT GENERATED ALWAYS AS (json_extract(data,'$.setupError')) VIRTUAL,
added INTEGER GENERATED ALWAYS AS (json_extract(data,'$.added')) VIRTUAL,
deleted INTEGER GENERATED ALWAYS AS (json_extract(data,'$.deleted')) VIRTUAL,
UNIQUE(project_id,path), FOREIGN KEY(project_id) REFERENCES projects(id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS idx_workspaces_project_archive ON workspaces(project_id,is_archived);
CREATE INDEX IF NOT EXISTS idx_threads_workspace ON threads(workspace_id);
UPDATE projects SET data=json_set(data,'$.hiddenAt',strftime('%Y-%m-%dT%H:%M:%SZ','now')) WHERE id='scratchpad' AND hidden_at IS NULL;
`)
	return err
}
