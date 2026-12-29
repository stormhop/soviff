package store

import (
	"slices"
	"testing"
)

func TestCommitTemplatesCRUDAndProjectScoping(t *testing.T) {
	s, err := Open(":memory:")
	if err != nil {
		t.Fatalf("open store: %v", err)
	}
	defer s.Close()

	if _, err := s.CommitTemplates("commit-templates/save", "", "", CommitTemplate{
		ID:    "bad-1",
		Scope: "proj-a",
		Label: "  ",
		Text:  "feat: test",
	}); err == nil {
		t.Fatalf("expected error for empty label")
	}

	if _, err := s.CommitTemplates("commit-templates/save", "", "", CommitTemplate{
		ID:    "bad-2",
		Scope: "proj-a",
		Label: "Invalid mode",
		Text:  "feat: test",
		Mode:  "append",
	}); err == nil {
		t.Fatalf("expected error for invalid mode")
	}

	items := []CommitTemplate{
		{ID: "t-a1", Scope: "proj-a", Label: "UI feature", Text: "feat(ui): ", Mode: "prefix", Pinned: false, SortOrder: 1},
		{ID: "t-a2", Scope: "proj-a", Label: "Pinned fix", Text: "fix: ", Mode: "prefix", Pinned: true, SortOrder: 2},
		{ID: "t-b1", Scope: "proj-b", Label: "Billing ticket", Text: "[PAY-1] ", Mode: "prefix", Pinned: true, SortOrder: 0},
		{ID: "t-g1", Scope: "global", Label: "WIP", Text: "chore: wip", Pinned: false, SortOrder: 0},
	}
	for _, item := range items {
		if _, err := s.CommitTemplates("commit-templates/save", "", "", item); err != nil {
			t.Fatalf("save %s: %v", item.ID, err)
		}
	}

	resA, err := s.CommitTemplates("commit-templates/list", "proj-a", "", CommitTemplate{})
	if err != nil {
		t.Fatalf("list proj-a: %v", err)
	}
	listA := resA.([]CommitTemplate)
	if len(listA) != 3 {
		t.Fatalf("expected 3 templates for proj-a, got %d: %+v", len(listA), listA)
	}
	if listA[0].ID != "t-a2" || !listA[0].Pinned {
		t.Fatalf("expected pinned project template first, got %+v", listA[0])
	}
	if listA[1].ID != "t-a1" {
		t.Fatalf("expected unpinned project template second, got %+v", listA[1])
	}
	if listA[2].ID != "t-g1" || listA[2].Mode != "replace" {
		t.Fatalf("expected global template with default replace mode last, got %+v", listA[2])
	}

	resB, err := s.CommitTemplates("commit-templates/list", "proj-b", "", CommitTemplate{})
	if err != nil {
		t.Fatalf("list proj-b: %v", err)
	}
	listB := resB.([]CommitTemplate)
	if len(listB) != 2 || listB[0].ID != "t-b1" || listB[1].ID != "t-g1" {
		t.Fatalf("unexpected proj-b templates: %+v", listB)
	}

	updated := listA[1]
	updated.Label = "UI feature updated"
	updated.Pinned = true
	if _, err := s.CommitTemplates("commit-templates/save", "", "", updated); err != nil {
		t.Fatalf("update template: %v", err)
	}

	if _, err := s.CommitTemplates("commit-templates/delete", "", "", CommitTemplate{ID: "t-a2"}); err != nil {
		t.Fatalf("delete template: %v", err)
	}

	resAfter, err := s.CommitTemplates("commit-templates/list", "proj-a", "", CommitTemplate{})
	if err != nil {
		t.Fatalf("list after delete: %v", err)
	}
	listAfter := resAfter.([]CommitTemplate)
	if len(listAfter) != 2 || listAfter[0].ID != "t-a1" || listAfter[0].Label != "UI feature updated" || !listAfter[0].Pinned {
		t.Fatalf("unexpected templates after update/delete: %+v", listAfter)
	}
}

func TestCommitTemplatesSpaceScope(t *testing.T) {
	s, err := Open(":memory:")
	if err != nil {
		t.Fatal(err)
	}
	defer s.Close()
	for _, item := range []CommitTemplate{
		{ID: "global", Scope: "global", Label: "Global", Text: "chore: wip", Pinned: true},
		{ID: "work", Scope: "space:work", Label: "Work", Text: "feat: [{{branch-tail}}] ", Mode: "prefix", Pinned: true},
		{ID: "home", Scope: "space:home", Label: "Home", Text: "fix: "},
		{ID: "project", Scope: "proj-a", Label: "Project", Text: "docs: "},
	} {
		if _, err := s.CommitTemplates("commit-templates/save", "", "", item); err != nil {
			t.Fatal(err)
		}
	}
	check := func(project, space string, want ...string) {
		t.Helper()
		result, err := s.CommitTemplates("commit-templates/list", project, space, CommitTemplate{})
		if err != nil {
			t.Fatal(err)
		}
		var got []string
		for _, item := range result.([]CommitTemplate) {
			got = append(got, item.ID)
		}
		if !slices.Equal(got, want) {
			t.Fatalf("templates of %s in %s: got %v, want %v", project, space, got, want)
		}
	}
	check("proj-a", "work", "project", "work", "global")
	check("proj-b", "work", "work", "global")
	check("proj-b", "home", "home", "global")
	if err := moveTemplates(s, "work", "home"); err != nil {
		t.Fatal(err)
	}
	check("proj-b", "work", "global")
	check("proj-b", "home", "work", "home", "global")
}

func moveTemplates(s *Store, from, to string) error {
	return s.SaveSpaceSettings("settings", "{}", SpaceCleanup{Templates: map[string]string{from: to}})
}
