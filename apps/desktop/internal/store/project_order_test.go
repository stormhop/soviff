package store

import (
	"path/filepath"
	"testing"

	"github.com/stormhop/soviff/apps/desktop/internal/model"
)

func TestReorderProjectsIsAtomic(t *testing.T) {
	db, err := Open(filepath.Join(t.TempDir(), "state.db"))
	if err != nil {
		t.Fatal(err)
	}
	defer db.Close()
	for i, id := range []string{"a", "b", "c", "hidden"} {
		if err := db.AddProject(model.Project{ID: id, Path: "/" + id, DisplayName: id, SortOrder: i}); err != nil {
			t.Fatal(err)
		}
	}
	if err := db.RemoveProject("hidden"); err != nil {
		t.Fatal(err)
	}
	before, err := db.LatestSeq()
	if err != nil {
		t.Fatal(err)
	}
	for _, invalid := range [][]string{{"b", "a"}, {"c", "a", "a"}, {"c", "a", "hidden"}} {
		if err := db.ReorderProjects(invalid); err == nil {
			t.Fatalf("accepted invalid order %v", invalid)
		}
	}
	order := []string{"b", "a", "c"}
	for range 2 {
		if err := db.ReorderProjects(order); err != nil {
			t.Fatal(err)
		}
	}
	after, err := db.LatestSeq()
	if err != nil || after != before+2 {
		t.Fatalf("expected one event per changed project, got %d: %v", after-before, err)
	}
	projects, err := db.Projects()
	if err != nil || len(projects) != len(order) {
		t.Fatal(projects, err)
	}
	for i, project := range projects {
		if project.ID != order[i] || project.SortOrder != i || project.DisplayName != order[i] {
			t.Fatalf("unexpected project at position %d: %+v", i, project)
		}
	}
}
