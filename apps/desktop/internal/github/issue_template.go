package github

import (
	"context"
	"encoding/json"
	"errors"
	"path"
	"slices"
	"strconv"
	"strings"

	"github.com/stormhop/soviff/apps/desktop/internal/tracker"
	"gopkg.in/yaml.v3"
)

type IssueFieldOption struct {
	Label    string `json:"label"`
	Required bool   `json:"required,omitempty"`
}

type IssueField struct {
	Type        string             `json:"type"`
	ID          string             `json:"id"`
	Label       string             `json:"label,omitempty"`
	Description string             `json:"description,omitempty"`
	Placeholder string             `json:"placeholder,omitempty"`
	Value       string             `json:"value,omitempty"`
	Render      string             `json:"render,omitempty"`
	Multiple    bool               `json:"multiple,omitempty"`
	Required    bool               `json:"required,omitempty"`
	Default     *int               `json:"default,omitempty"`
	Options     []IssueFieldOption `json:"options,omitempty"`
}

type IssueTemplate struct {
	File        string       `json:"file"`
	Name        string       `json:"name"`
	Description string       `json:"description,omitempty"`
	Title       string       `json:"title,omitempty"`
	Labels      []string     `json:"labels,omitempty"`
	Assignees   []string     `json:"assignees,omitempty"`
	Body        string       `json:"body,omitempty"`
	Fields      []IssueField `json:"fields,omitempty"`
}

type IssueLink struct {
	Name  string `json:"name"`
	URL   string `json:"url"`
	About string `json:"about,omitempty"`
}

type IssueForm struct {
	Templates   []IssueTemplate `json:"templates"`
	Links       []IssueLink     `json:"links"`
	Invalid     []string        `json:"invalid,omitempty"`
	SecurityURL string          `json:"securityUrl,omitempty"`
	Blank       bool            `json:"blank"`
	Maintainer  bool            `json:"maintainer,omitempty"`
	Triage      bool            `json:"triage"`
	Body        string          `json:"body,omitempty"`
}

type NewIssue struct {
	Title     string   `json:"title"`
	Body      string   `json:"body"`
	Labels    []string `json:"labels"`
	Assignees []string `json:"assignees"`
	Milestone int64    `json:"milestone"`
}

type CreatedIssue struct {
	URL    string `json:"url"`
	Number int    `json:"number"`
}

type nameList []string

func (n *nameList) UnmarshalYAML(node *yaml.Node) error {
	var names []string
	if node.Kind == yaml.ScalarNode {
		names = strings.Split(node.Value, ",")
	} else if err := node.Decode(&names); err != nil {
		return err
	}
	for _, name := range names {
		if name = strings.TrimSpace(name); name != "" {
			*n = append(*n, name)
		}
	}
	return nil
}

type fieldOption IssueFieldOption

func (o *fieldOption) UnmarshalYAML(node *yaml.Node) error {
	if node.Kind == yaml.ScalarNode {
		o.Label = node.Value
		return nil
	}
	var raw struct {
		Label    string
		Required bool
	}
	if err := node.Decode(&raw); err != nil {
		return err
	}
	o.Label, o.Required = raw.Label, raw.Required
	return nil
}

type templateMeta struct {
	Name, About, Description, Title string
	Labels, Assignees               nameList
	Body                            []struct {
		Type, ID   string
		Attributes struct {
			Label, Description, Placeholder, Value, Render string
			Multiple                                       bool
			Default                                        *int
			Options                                        []fieldOption
		}
		Validations struct{ Required bool }
	}
}

func (m templateMeta) template(file string) IssueTemplate {
	name := strings.TrimSpace(m.Name)
	if name == "" {
		name = strings.TrimSuffix(path.Base(file), path.Ext(file))
	}
	about := m.About
	if about == "" {
		about = m.Description
	}
	return IssueTemplate{File: file, Name: name, Description: strings.TrimSpace(about), Title: m.Title, Labels: m.Labels, Assignees: m.Assignees}
}

func ParseIssueTemplate(file, text string) (IssueTemplate, error) {
	text = strings.ReplaceAll(strings.TrimPrefix(text, "\ufeff"), "\r\n", "\n")
	var meta templateMeta
	if strings.EqualFold(path.Ext(file), ".md") {
		body := text
		if rest, ok := strings.CutPrefix(text, "---\n"); ok {
			if head, tail, found := strings.Cut(rest, "\n---"); found {
				if err := yaml.Unmarshal([]byte(head), &meta); err != nil {
					return IssueTemplate{}, err
				}
				_, body, _ = strings.Cut(tail, "\n")
			}
		}
		template := meta.template(file)
		template.Body = strings.TrimLeft(body, "\n")
		return template, nil
	}
	if err := yaml.Unmarshal([]byte(text), &meta); err != nil {
		return IssueTemplate{}, err
	}
	template := meta.template(file)
	seen := map[string]bool{}
	for i, raw := range meta.Body {
		a := raw.Attributes
		id := raw.ID
		if id == "" || seen[id] {
			id = "field-" + strconv.Itoa(i)
		}
		seen[id] = true
		field := IssueField{
			Type: raw.Type, ID: id, Label: a.Label, Description: a.Description, Placeholder: a.Placeholder, Value: a.Value,
			Render: a.Render, Multiple: a.Multiple, Required: raw.Validations.Required, Default: a.Default,
		}
		for _, option := range a.Options {
			field.Options = append(field.Options, IssueFieldOption(option))
		}
		if field.Type == "" || field.Type != "markdown" && field.Label == "" || (field.Type == "dropdown" || field.Type == "checkboxes") && len(field.Options) == 0 {
			return IssueTemplate{}, errors.New("Invalid issue form: " + file)
		}
		template.Fields = append(template.Fields, field)
	}
	if len(template.Fields) == 0 {
		return IssueTemplate{}, errors.New("Issue form has no fields: " + file)
	}
	return template, nil
}

func parseIssueForm(files map[string]string) IssueForm {
	form := IssueForm{Templates: []IssueTemplate{}, Links: []IssueLink{}, Blank: true}
	names := make([]string, 0, len(files))
	for name := range files {
		names = append(names, name)
	}
	slices.Sort(names)
	for _, name := range names {
		lower := strings.ToLower(name)
		if lower == "config.yml" || lower == "config.yaml" {
			var config struct {
				Blank *bool                               `yaml:"blank_issues_enabled"`
				Links []struct{ Name, URL, About string } `yaml:"contact_links"`
			}
			if err := yaml.Unmarshal([]byte(files[name]), &config); err != nil {
				form.Invalid = append(form.Invalid, name)
				continue
			}
			form.Blank = config.Blank == nil || *config.Blank
			for _, link := range config.Links {
				if link.Name != "" && (strings.HasPrefix(link.URL, "https://") || strings.HasPrefix(link.URL, "http://")) {
					form.Links = append(form.Links, IssueLink{Name: link.Name, URL: link.URL, About: link.About})
				}
			}
			continue
		}
		if ext := path.Ext(lower); ext != ".md" && ext != ".yml" && ext != ".yaml" {
			continue
		}
		template, err := ParseIssueTemplate(name, files[name])
		if err != nil {
			form.Invalid = append(form.Invalid, name)
			continue
		}
		form.Templates = append(form.Templates, template)
	}
	return form
}

type templateTree struct {
	Folder *struct {
		Entries []struct {
			Name   string
			Object *struct{ Text *string }
		}
	}
	Single, Root *struct{ Text *string }
}

func (t templateTree) files() map[string]string {
	files := map[string]string{}
	if t.Folder != nil {
		for _, entry := range t.Folder.Entries {
			if entry.Object != nil && entry.Object.Text != nil {
				files[entry.Name] = *entry.Object.Text
			}
		}
	}
	return files
}

func (t templateTree) body() string {
	for _, file := range []*struct{ Text *string }{t.Single, t.Root} {
		if file != nil && file.Text != nil {
			return *file.Text
		}
	}
	return ""
}

const templateFields = `folder:object(expression:"HEAD:.github/ISSUE_TEMPLATE"){... on Tree{entries{name object{... on Blob{text}}}}} single:object(expression:"HEAD:.github/ISSUE_TEMPLATE.md"){... on Blob{text}} root:object(expression:"HEAD:ISSUE_TEMPLATE.md"){... on Blob{text}}`

func readTemplates(ctx context.Context, owner, name, extra string, out any) error {
	reply := struct{ Data struct{ Repository any } }{}
	reply.Data.Repository = out
	return graph(ctx, &reply, `query($owner:String!,$name:String!){repository(owner:$owner,name:$name){`+extra+templateFields+`}}`, "-f", "owner="+owner, "-f", "name="+name)
}

func ReadIssueForm(ctx context.Context, repo string) (IssueForm, error) {
	owner, name, _ := strings.Cut(repo, "/")
	if owner == "" || name == "" || strings.Contains(name, "/") {
		return IssueForm{}, errors.New("Invalid repository")
	}
	var found struct {
		templateTree
		ViewerPermission        string
		IsSecurityPolicyEnabled bool
	}
	if err := readTemplates(ctx, owner, name, "viewerPermission isSecurityPolicyEnabled ", &found); err != nil {
		return IssueForm{}, err
	}
	tree := found.templateTree
	if len(tree.files()) == 0 && tree.body() == "" && !strings.EqualFold(name, ".github") {
		var shared templateTree
		if err := readTemplates(ctx, owner, ".github", "", &shared); err == nil {
			tree = shared
		} else if ctx.Err() != nil {
			return IssueForm{}, ctx.Err()
		}
	}
	form := parseIssueForm(tree.files())
	if len(form.Templates) == 0 {
		if template, err := ParseIssueTemplate("ISSUE_TEMPLATE.md", tree.body()); err == nil {
			form.Body = template.Body
		}
	}
	form.Triage = slices.Contains([]string{"ADMIN", "MAINTAIN", "WRITE", "TRIAGE"}, found.ViewerPermission)
	form.Maintainer = !form.Blank && slices.Contains([]string{"ADMIN", "MAINTAIN", "WRITE"}, found.ViewerPermission)
	host := tracker.Hosted(ctx).Host
	if host == "" {
		host = "github.com"
	}
	var private struct{ Enabled bool }
	if raw, err := Run(ctx, "", "api", "repos/"+repo+"/private-vulnerability-reporting"); err == nil {
		_ = json.Unmarshal(raw, &private)
	}
	if private.Enabled {
		form.SecurityURL = "https://" + host + "/" + repo + "/security/advisories/new"
	} else if found.IsSecurityPolicyEnabled {
		form.SecurityURL = "https://" + host + "/" + repo + "/security/policy"
	}
	return form, nil
}

func CreateIssue(ctx context.Context, repo string, issue NewIssue) (CreatedIssue, error) {
	fields := map[string]any{"title": issue.Title, "body": issue.Body}
	if len(issue.Labels) > 0 {
		fields["labels"] = issue.Labels
	}
	if len(issue.Assignees) > 0 {
		fields["assignees"] = issue.Assignees
	}
	if issue.Milestone > 0 {
		fields["milestone"] = issue.Milestone
	}
	raw, err := Send(ctx, "POST", "repos/"+repo+"/issues", fields)
	if err != nil {
		return CreatedIssue{}, err
	}
	var saved struct {
		URL    string `json:"html_url"`
		Number int
	}
	if err := json.Unmarshal(raw, &saved); err != nil {
		return CreatedIssue{}, err
	}
	if saved.URL == "" {
		return CreatedIssue{}, errors.New("GitHub returned no issue URL. Check the issue list before trying again.")
	}
	return CreatedIssue{URL: saved.URL, Number: saved.Number}, nil
}
