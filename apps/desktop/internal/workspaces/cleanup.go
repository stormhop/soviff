package workspaces

import (
	"strings"
	"time"
)

func (r RemovalPreview) NothingToLose() bool {
	return r.Unknown == "" && !r.Workspace.IsArchived && len(r.Blockers)+len(r.Changes)+len(r.Ignored)+len(r.Submodules)+r.Ahead == 0
}

func (r RemovalPreview) Eligible(days int, now time.Time) bool {
	w := r.Workspace
	return days > 0 && r.NothingToLose() && r.Queued == 0 && len(r.Children) == 0 && w.Kind == "worktree" && w.TaskID == "" && !w.IsMain && !w.IsPinned && w.Review != nil && strings.EqualFold(w.Review.State, "merged") && !w.LastActivityAt.IsZero() && !w.LastActivityAt.AddDate(0, 0, days).After(now)
}
