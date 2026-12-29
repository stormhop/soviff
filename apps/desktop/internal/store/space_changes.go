package store

import (
	"database/sql"
	"slices"

	"github.com/stormhop/soviff/apps/desktop/internal/model"
)

type SpaceService struct{ SpaceID, Service string }

type SpaceCleanup struct {
	Events    []SpaceService
	Templates map[string]string
	Projects  map[string]string
	Reviews   map[string][]string
}

func (s *Store) SaveSpaceSettings(key, value string, cleanup SpaceCleanup) error {
	_, err := s.withTx(func(tx *sql.Tx) ([]model.Event, error) {
		events, err := s.setAppSettingsTx(tx, key, value)
		if err != nil {
			return nil, err
		}
		for _, item := range cleanup.Events {
			removed, err := s.removeServiceEventsTx(tx, item.SpaceID, item.Service)
			if err != nil {
				return nil, err
			}
			events = append(events, removed...)
		}
		for from, to := range cleanup.Templates {
			if _, err := tx.Exec("UPDATE commit_templates SET scope=? WHERE scope=?", spaceTemplateScope+to, spaceTemplateScope+from); err != nil {
				return nil, err
			}
		}
		for id, spaceID := range cleanup.Projects {
			_, moved, err := s.updateProjectTx(tx, id, func(p *model.Project) error { p.SpaceID = spaceID; return nil })
			if err != nil {
				return nil, err
			}
			events = append(events, moved...)
		}
		for id, providers := range cleanup.Reviews {
			cleared, err := s.clearReviewsTx(tx, id, providers)
			if err != nil {
				return nil, err
			}
			events = append(events, cleared...)
		}
		return events, nil
	})
	return err
}

func (s *Store) clearReviewsTx(tx *sql.Tx, projectID string, providers []string) ([]model.Event, error) {
	rows, err := readRecords[model.Workspace](tx, workspaceSelect+" WHERE w.project_id=?", projectID)
	if err != nil {
		return nil, err
	}
	var events []model.Event
	for _, w := range rows {
		if w.IsArchived || w.Review == nil || !slices.Contains(providers, w.Review.Provider) {
			continue
		}
		w.Review = nil
		if _, err = tx.Exec("UPDATE workspaces SET data=json_remove(?,'$.status') WHERE id=?", mustJSON(w), w.ID); err != nil {
			return nil, err
		}
		event, err := s.catalogEvent(tx, model.EventWorkspaceUpdated, w)
		if err != nil {
			return nil, err
		}
		events = append(events, event)
	}
	return events, nil
}
