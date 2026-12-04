package store

import (
	"database/sql"
	"fmt"
	"github.com/stormhop/hunklo/apps/desktop/internal/model"
)

func (s *Store) SetWorkspaceReview(expected model.Workspace, summary *model.HostedReview, title string) error {
	_, err := s.withTx(func(tx *sql.Tx) ([]model.Event, error) {
		w, err := readRecord[model.Workspace](tx.QueryRow(workspaceSelect+" WHERE w.id=?", expected.ID))
		if err != nil {
			return nil, err
		}
		if w.IsArchived || w.Branch != expected.Branch || w.ReviewOverride != expected.ReviewOverride {
			return nil, nil
		}
		old := w.Review
		if old == nil && summary == nil || old != nil && summary != nil && *old == *summary {
			return nil, nil
		}
		w.Review = summary
		if _, err = tx.Exec("UPDATE workspaces SET data=json_remove(?,'$.status') WHERE id=?", mustJSON(w), w.ID); err != nil {
			return nil, err
		}
		event, err := s.catalogEvent(tx, model.EventWorkspaceUpdated, w)
		events := []model.Event{event}
		if err == nil && summary != nil && summary.FailureID != "" && (old == nil || old.FailureID != summary.FailureID) {
			failure, e := s.catalogEvent(tx, "checks.failed", map[string]string{"workspaceId": w.ID, "id": summary.FailureID, "title": title, "body": fmt.Sprintf("%d failed checks", summary.Checks.Failed)})
			events = append(events, failure)
			err = e
		}
		return events, err
	})
	return err
}
