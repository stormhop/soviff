package api

import (
	"encoding/json"
	"errors"
	"reflect"
	"strings"
	"unicode"
	"unicode/utf8"

	"github.com/stormhop/soviff/apps/desktop/internal/model"
)

func applyTeamSettings(current *AppSettings, fields map[string]json.RawMessage) error {
	if fields["teams"] == nil && fields["defaultTeamId"] == nil && fields["teamsVersion"] == nil {
		return nil
	}
	var expected *int
	if json.Unmarshal(fields["teamsVersion"], &expected) != nil || expected == nil || *expected != current.TeamsVersion {
		return errors.New("Teams changed in another window. Reload the teams before saving.")
	}
	var teams []model.Team
	if err := json.Unmarshal(fields["teams"], &teams); err != nil || teams == nil {
		return errors.New("Provide the complete list of teams")
	}
	prev := make(map[string]model.Team, len(current.Teams))
	for _, t := range current.Teams {
		prev[t.ID] = t
	}
	ids, names := map[string]bool{}, map[string]bool{}
	for i := range teams {
		t := &teams[i]
		t.Name = strings.TrimSpace(t.Name)
		if !settingNamePattern.MatchString(t.ID) || len(t.ID) > 128 || ids[t.ID] {
			return errors.New("Invalid or duplicate team ID")
		}
		name := strings.ToLower(strings.Join(strings.Fields(t.Name), " "))
		if name == "" || utf8.RuneCountInString(t.Name) > 80 || strings.IndexFunc(t.Name, unicode.IsControl) >= 0 || names[name] {
			return errors.New("Choose a unique team name of up to 80 characters")
		}
		ids[t.ID], names[name] = true, true
		if t.FinalReview && (t.Review == nil || t.ReadOnly || t.SeparateWorktrees) {
			return errors.New("Final review requires a reviewer and one shared implementation workspace")
		}
		if t.AdaptiveEffort && t.Implementation.Effort != "high" {
			return errors.New("Adaptive effort requires High as the implementation default")
		}
		if t.ReadOnly && t.SeparateWorktrees {
			return errors.New("Read-only workers share the current workspace")
		}
		if t.MaxParallel < 1 || t.MaxParallel > 64 {
			return errors.New("Team worker limit must be between 1 and 64")
		}
		for _, role := range []*model.TeamRole{&t.Coordinator, &t.Implementation, t.Review} {
			if role == nil {
				continue
			}
			if role.Provider == "" || role.Model == "" {
				return errors.New("Select a provider and model for each role")
			}
			for _, v := range []string{role.Provider, role.Model, role.Effort} {
				if len(v) > 256 || strings.TrimSpace(v) != v || strings.IndexFunc(v, unicode.IsControl) >= 0 || strings.HasPrefix(v, "-") {
					return errors.New("Invalid team role settings")
				}
			}
		}
		old, ok := prev[t.ID]
		if old.Version != t.Version {
			return errors.New("Team changed. Reload the teams before saving.")
		}
		if !ok || !reflect.DeepEqual(old, *t) {
			t.Version = current.TeamsVersion + 1
		}
	}
	if fields["defaultTeamId"] != nil {
		if err := json.Unmarshal(fields["defaultTeamId"], &current.DefaultTeamID); err != nil {
			return err
		}
	}
	if id := current.DefaultTeamID; id != "" && !ids[id] {
		if _, ok := prev[id]; !ok {
			return errors.New("The default team does not exist")
		}
		current.DefaultTeamID = ""
	}
	current.Teams = teams
	current.TeamsVersion++
	for _, key := range []string{"teams", "teamsVersion", "defaultTeamId"} {
		delete(fields, key)
	}
	return nil
}
