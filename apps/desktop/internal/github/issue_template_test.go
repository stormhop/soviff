package github

import (
	"strings"
	"testing"
)

const bugForm = `name: Bug report
description: Something is broken
title: "[Bug]: "
labels: bug, needs triage
assignees:
  - octocat
body:
  - type: markdown
    attributes:
      value: Thanks for the report
  - type: input
    id: version
    attributes: {label: Version, placeholder: "1.0"}
    validations: {required: true}
  - type: textarea
    id: logs
    attributes: {label: Logs, render: shell}
  - type: dropdown
    id: os
    attributes:
      label: System
      multiple: true
      default: 1
      options: [macOS, 11, yes]
  - type: checkboxes
    attributes:
      label: Checks
      options:
        - label: I searched
          required: true
`

func TestParseIssueForm(t *testing.T) {
	form := parseIssueForm(map[string]string{
		"bug.yml":    bugForm,
		"feature.md": "---\r\nname: Feature\r\nabout: Suggest\r\nlabels: 'idea, ui'\r\n---\r\n\r\n## Goal\r\n",
		"plain.md":   "Just text\n---\nmore",
		"broken.yml": "body: [",
		"empty.yaml": "name: Empty",
		"config.yml": "blank_issues_enabled: false\ncontact_links:\n  - {name: Chat, url: 'https://example.test', about: Ask}\n  - {name: Bad, url: 'javascript:alert(1)'}\n",
		"notes.txt":  "skip",
	})
	if form.Blank || len(form.Links) != 1 || form.Links[0].About != "Ask" {
		t.Fatalf("config = %+v", form)
	}
	if strings.Join(form.Invalid, ",") != "broken.yml,empty.yaml" || len(form.Templates) != 3 {
		t.Fatalf("templates = %+v, invalid = %v", form.Templates, form.Invalid)
	}
	bug, feature, plain := form.Templates[0], form.Templates[1], form.Templates[2]
	if bug.Name != "Bug report" || bug.Title != "[Bug]: " || strings.Join(bug.Labels, "|") != "bug|needs triage" || strings.Join(bug.Assignees, "|") != "octocat" || len(bug.Fields) != 5 {
		t.Fatalf("bug = %+v", bug)
	}
	version, logs, system, checks := bug.Fields[1], bug.Fields[2], bug.Fields[3], bug.Fields[4]
	if !version.Required || version.Placeholder != "1.0" || logs.Render != "shell" || logs.Required {
		t.Fatalf("fields = %+v %+v", version, logs)
	}
	if !system.Multiple || system.Default == nil || *system.Default != 1 || system.Options[1].Label != "11" || system.Options[2].Label != "yes" {
		t.Fatalf("dropdown = %+v", system)
	}
	if checks.ID != "field-4" || !checks.Options[0].Required {
		t.Fatalf("checkboxes = %+v", checks)
	}
	if feature.Name != "Feature" || feature.Description != "Suggest" || feature.Body != "## Goal\n" || strings.Join(feature.Labels, "|") != "idea|ui" {
		t.Fatalf("feature = %+v", feature)
	}
	if plain.Name != "plain" || plain.Body != "Just text\n---\nmore" {
		t.Fatalf("plain = %+v", plain)
	}
}

func TestRepositoryWithoutTemplatesAllowsBlankIssue(t *testing.T) {
	if form := parseIssueForm(nil); !form.Blank || len(form.Templates) != 0 {
		t.Fatalf("form = %+v", form)
	}
}
