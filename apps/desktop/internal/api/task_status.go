package api

import (
	"context"
	"fmt"
	"strconv"
	"strings"
	"sync"
	"time"

	"github.com/stormhop/soviff/apps/desktop/internal/model"
	"golang.org/x/sync/errgroup"
)

type taskMemberStatus struct {
	Files   int  `json:"files"`
	Commits int  `json:"commits"`
	Pushed  bool `json:"pushed"`
}

func readMemberStatus(ctx context.Context, w model.Workspace) (taskMemberStatus, error) {
	var status taskMemberStatus
	raw, err := gitWithContext(ctx, 15*time.Second, w.Path, "status", "--porcelain=v2", "--branch", "--untracked-files=all")
	if err != nil {
		return status, err
	}
	for line := range strings.Lines(raw) {
		if counts, ok := strings.CutPrefix(line, "# branch.ab "); ok {
			behind := 0
			if _, err := fmt.Sscan(counts, &status.Commits, &behind); err != nil {
				return status, err
			}
			status.Pushed = true
		} else if !strings.HasPrefix(line, "#") {
			status.Files++
		}
	}
	if !status.Pushed && w.BaseRef != "" {
		if ahead, err := gitWithContext(ctx, 15*time.Second, w.Path, "rev-list", "--count", w.BaseRef+"..HEAD", "--"); err == nil {
			status.Commits, _ = strconv.Atoi(strings.TrimSpace(ahead))
		}
	}
	return status, nil
}

func (h *Harness) taskStatus(ctx context.Context, ids []string) (map[string]taskMemberStatus, error) {
	found := map[string]taskMemberStatus{}
	var mu sync.Mutex
	var group errgroup.Group
	group.SetLimit(4)
	for _, id := range ids {
		w, err := h.db.Workspace(id)
		if err != nil || w.TaskID == "" || !taskCheckoutUsable(w) {
			continue
		}
		group.Go(func() error {
			status, err := readMemberStatus(ctx, w)
			if err == nil {
				mu.Lock()
				found[w.ID] = status
				mu.Unlock()
			}
			return ctx.Err()
		})
	}
	return found, group.Wait()
}
