package workspaces

import (
	"crypto/sha256"
	"fmt"
	"path/filepath"
	"time"

	"github.com/stormhop/hunklo/apps/desktop/internal/model"
)

func identity(parts string) string {
	sum := sha256.Sum256([]byte(parts))
	return fmt.Sprintf("%x", sum[:16])
}

func Project(path, kind string, now time.Time) model.Project {
	palette := [...]string{"#737373", "#ef4444", "#f97316", "#eab308", "#22c55e", "#14b8a6", "#8b5cf6", "#ec4899"}
	digest := sha256.Sum256([]byte(path))
	return model.Project{ID: identity(path), Kind: kind, Path: path, DisplayName: filepath.Base(path), AddedAt: now, BadgeColor: palette[int(digest[0])%len(palette)]}
}

func Checkout(p model.Project, t model.Thread) model.Workspace {
	w := model.Workspace{ProjectID: p.ID, Kind: "primary", IsMain: true, Path: p.Path, DisplayName: p.DisplayName, CreatedAt: p.AddedAt, LastActivityAt: p.AddedAt, SetupState: "ready"}
	if p.Kind == "folder" {
		w.Kind = "folder"
	}
	if t.Worktree != "" && t.Worktree != p.Path {
		w.Kind = "worktree"
		w.IsMain = false
		w.Path = t.Worktree
		w.DisplayName = t.Title
		w.IsArchived = t.Archived
		w.Branch = t.Branch
		w.BaseRef = t.BaseCommit
		if !t.CreatedAt.IsZero() {
			w.CreatedAt = t.CreatedAt
			w.LastActivityAt = t.UpdatedAt
		}
	}
	w.ID = identity(p.ID + "\x00" + w.Path)
	return w
}
