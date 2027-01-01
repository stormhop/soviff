package main

import (
	"bytes"
	"cmp"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"image"
	"image/color"
	"image/png"
	"maps"
	"net"
	"net/http"
	"slices"
	"strconv"
	"strings"
	"sync"
	"time"

	"github.com/stormhop/soviff/apps/desktop/internal/tracker"
)

type previewSecrets struct {
	mu     sync.Mutex
	values map[string]string
}

func (s *previewSecrets) Save(_ context.Context, service, account, secret string) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.values[service+"/"+account] = secret
	savePreviewSecrets(s.values)
	return nil
}

func (s *previewSecrets) Load(_ context.Context, service, account string) (string, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	secret, ok := s.values[service+"/"+account]
	if !ok {
		return "", errors.New("Account is unavailable in Keychain")
	}
	return secret, nil
}

func (s *previewSecrets) Has(ctx context.Context, service, account string) bool {
	_, err := s.Load(ctx, service, account)
	return err == nil
}

func (s *previewSecrets) Delete(_ context.Context, service, account string) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	delete(s.values, service+"/"+account)
	savePreviewSecrets(s.values)
	return nil
}

type fakeIssue struct {
	key, title, status, kind, user, epic, description string
	labels, components                                []string
	estimate, remaining                               int
	entered                                           time.Time
	comments, worklogs                                []map[string]any
}

type fakeJira struct {
	mu     sync.Mutex
	url    string
	nextID int
	fail   int
	issues []*fakeIssue
}

type fakeStatus struct{ id, name, category string }

var fakeStatuses = []fakeStatus{
	{"1", "To do", "new"}, {"2", "Requirements review", "new"}, {"3", "Grooming", "indeterminate"}, {"4", "Support", "indeterminate"},
	{"5", "In development", "indeterminate"}, {"6", "Code review", "indeterminate"}, {"7", "Ready for testing", "indeterminate"}, {"8", "Done", "done"}, {"9", "Ideas", "new"},
}

var fakeColumns = []struct {
	name     string
	statuses []string
}{{"Backlog", []string{"9"}}, {"To do", []string{"1"}}, {"Review", []string{"2"}}, {"Grooming / Support", []string{"3", "4"}}, {"In progress", []string{"5", "6"}}, {"Testing", []string{"7"}}, {"Done", []string{"8"}}}

var fakeFlow = map[string][]string{
	"1": {"2", "3", "5"}, "2": {"1", "3", "5"}, "3": {"1", "4", "5"}, "4": {"3", "5"},
	"5": {"1", "6", "7"}, "6": {"5", "7"}, "7": {"5", "8"}, "8": {"5"},
}

var fakePeople = map[string]string{"alex": "Alex Morgan", "sam": "Sam Rivera", "kim": "Kim Novak"}

func startFakeJira() error {
	listener, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		return err
	}
	j := &fakeJira{url: "http://" + listener.Addr().String(), nextID: 100}
	fakeAvatarBase = j.url
	at := time.Now()
	day := func(n int) time.Time { return at.AddDate(0, 0, -n) }
	j.issues = []*fakeIssue{
		{key: "APP-3424", title: "Describe one-to-many object links on one side", status: "1", kind: "Bug", user: "alex", entered: day(12)},
		{key: "APP-3743", title: "Refactor context in API helpers", status: "1", kind: "Task", user: "alex", labels: []string{"techdebt"}, entered: day(9)},
		{key: "APP-2100", title: "Collect ideas for the report builder", status: "9", kind: "Task", user: "alex", entered: day(40)},
		{key: "APP-8483", title: "Services fail liveness probes during long migrations", status: "1", kind: "Bug", user: "alex", entered: day(6)},
		{key: "APP-5448", title: "Validate scripts during configuration build", status: "2", kind: "Story", user: "alex", entered: day(5)},
		{key: "APP-9325", title: "cli | Move helpers to stateInfo", status: "3", kind: "Story", user: "alex", entered: day(1)},
		{key: "APP-4120", title: "table-data | Replace withState with stateInfo inside the request", status: "5", kind: "Story", user: "alex", epic: "Refactoring", labels: []string{"postmortem", "q2-2026", "performance", "stability"}, components: []string{"api", "tables"}, estimate: 57600, remaining: 57600, entered: day(4),
			description: "h3. Goal:\n\nReading state with {{withState}} and actions with {{withActions}} takes a second request to the server.\n\nGraphQL already has {{{}stateInfo{}}}.\n\n* one request\n* one structure",
			comments:    []map[string]any{{"id": "1", "body": "Keep the old option, mark it *deprecated*.", "created": day(2).Format(jiraTime), "author": fakeUser("sam")}}},
		{key: "OPS-139", title: "Onboarding plan", status: "5", kind: "Task", user: "alex", entered: day(12)},
		{key: "APP-9001", title: "Cache object metadata", status: "6", kind: "Story", user: "sam", entered: day(2)},
		{key: "APP-9002", title: "Table export drops the last row", status: "1", kind: "Bug", user: "sam", entered: day(3)},
		{key: "APP-9003", title: "Check access rights in the journal", status: "7", kind: "Task", user: "kim", entered: day(3)},
		{key: "APP-9004", title: "Group rows in reports", status: "8", kind: "Story", user: "kim", entered: day(3)},
	}
	j.find("APP-9325").worklogs = []map[string]any{{"id": "50", "author": fakeUser("alex"), "started": weekStart(at).Add(9 * time.Hour).Format(jiraTime), "timeSpentSeconds": 1800, "comment": "Daily"}}
	if err := tracker.SaveJiraStore(context.Background(), tracker.JiraStore{Sites: []tracker.JiraAccount{{ID: "server:demo", SiteURL: j.url, Token: "preview-only", DisplayName: "jira.example.test · Alex Morgan", AccountID: "JIRAUSER1", AuthType: "server"}}}); err != nil {
		return err
	}
	go http.Serve(listener, j)
	return nil
}

const jiraTime = "2006-01-02T15:04:05.000-0700"

func weekStart(at time.Time) time.Time {
	day := time.Date(at.Year(), at.Month(), at.Day(), 0, 0, 0, 0, at.Location())
	return day.AddDate(0, 0, -(int(day.Weekday())+6)%7)
}

var fakeAvatarBase string

func fakeAvatar(name string) []byte {
	picture := image.NewRGBA(image.Rect(0, 0, 48, 48))
	shade := map[string]color.RGBA{"alex": {196, 120, 82, 255}, "sam": {74, 124, 112, 255}}[name]
	for x := range 48 {
		for y := range 48 {
			dx, head, body := x-24, y-18, y-50
			tone := shade
			if dx*dx+head*head < 81 || dx*dx+body*body < 420 {
				tone = color.RGBA{250, 236, 220, 255}
			}
			picture.SetRGBA(x, y, tone)
		}
	}
	var out bytes.Buffer
	_ = png.Encode(&out, picture)
	return out.Bytes()
}

func fakeUser(name string) map[string]any {
	key := map[string]string{"alex": "JIRAUSER1", "sam": "JIRAUSER2", "kim": "JIRAUSER3"}[name]
	user := map[string]any{"key": key, "name": name, "displayName": fakePeople[name]}
	if name != "kim" {
		user["avatarUrls"] = map[string]any{"48x48": fakeAvatarBase + "/secure/useravatar?ownerId=" + name}
	}
	return user
}

func (j *fakeJira) find(key string) *fakeIssue {
	for _, issue := range j.issues {
		if issue.key == key {
			return issue
		}
	}
	return nil
}

func statusJSON(id string) map[string]any {
	for _, status := range fakeStatuses {
		if status.id == id {
			return map[string]any{"id": id, "name": status.name, "statusCategory": map[string]any{"key": status.category, "name": status.category}}
		}
	}
	return nil
}

func (issue *fakeIssue) json(j *fakeJira) map[string]any {
	project := map[string]any{"id": "1", "key": "APP", "name": "Atlas App"}
	if strings.HasPrefix(issue.key, "OPS") {
		project = map[string]any{"id": "2", "key": "OPS", "name": "Operations"}
	}
	spent := 0
	for _, entry := range issue.worklogs {
		spent += entry["timeSpentSeconds"].(int)
	}
	tracking := map[string]any{}
	if issue.estimate > 0 {
		tracking["originalEstimateSeconds"], tracking["remainingEstimateSeconds"] = issue.estimate, issue.remaining
	}
	if spent > 0 {
		tracking["timeSpentSeconds"] = spent
	}
	named := func(names []string) []map[string]any {
		out := []map[string]any{}
		for _, name := range names {
			out = append(out, map[string]any{"name": name})
		}
		return out
	}
	fields := map[string]any{
		"summary": issue.title, "description": issue.description, "status": statusJSON(issue.status), "project": project,
		"issuetype": map[string]any{"id": issue.kind, "name": issue.kind}, "priority": map[string]any{"id": "3", "name": "Medium"},
		"labels": issue.labels, "components": named(issue.components), "fixVersions": named([]string{"atlas 18.0.0"}),
		"timetracking": tracking, "created": "2026-02-20T17:39:00.000+0300", "updated": time.Now().Add(-8 * time.Hour).Format(jiraTime),
		"reporter": fakeUser("sam"), "watches": map[string]any{"watchCount": 4},
	}
	if issue.user != "" {
		fields["assignee"] = fakeUser(issue.user)
	}
	if issue.epic != "" {
		fields["epic"] = map[string]any{"key": "APP-1", "name": issue.epic}
	}
	return map[string]any{"id": strings.TrimLeft(issue.key, "APOS-"), "key": issue.key, "fields": fields}
}

func (j *fakeJira) matches(issue *fakeIssue, jql string) bool {
	head, _, _ := strings.Cut(jql, " ORDER BY")
	for _, clause := range strings.Split(head, " AND ") {
		clause = strings.Trim(clause, "() ")
		switch {
		case strings.HasPrefix(clause, "status in ("):
			if !slices.Contains(strings.Split(strings.TrimPrefix(clause, "status in ("), ", "), issue.status) {
				return false
			}
		case strings.HasPrefix(clause, "assignee = "):
			name := strings.TrimPrefix(clause, "assignee = ")
			if name == "currentUser" {
				name = "alex"
			}
			if issue.user != name {
				return false
			}
		case strings.HasPrefix(clause, "text ~ "):
			if !strings.Contains(strings.ToLower(issue.key+" "+issue.title), strings.ToLower(strings.Trim(strings.TrimPrefix(clause, "text ~ "), `"`))) {
				return false
			}
		case strings.HasPrefix(clause, "issuekey in ("):
			if !strings.Contains(clause, `"`+issue.key+`"`) {
				return false
			}
		case strings.HasPrefix(clause, "worklogAuthor"):
			if len(issue.worklogs) == 0 {
				return false
			}
		case strings.HasPrefix(clause, "statusCategory != Done"):
			if issue.status == "8" {
				return false
			}
		}
	}
	return true
}

func (j *fakeJira) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	j.mu.Lock()
	defer j.mu.Unlock()
	reply := func(value any) {
		w.Header().Set("Content-Type", "application/json")
		_ = json.NewEncoder(w).Encode(value)
	}
	refuse := func(code int, message string) {
		w.WriteHeader(code)
		reply(map[string]any{"errorMessages": []string{message}})
	}
	if r.URL.Path == "/fail" {
		j.fail, _ = strconv.Atoi(r.URL.Query().Get("next"))
		reply(j.fail)
		return
	}
	if r.Header.Get("Authorization") != "Bearer preview-only" {
		refuse(401, "Unauthorized")
		return
	}
	if r.Method != "GET" && !strings.HasSuffix(r.URL.Path, "/search") && j.fail > 0 {
		j.fail--
		refuse(503, "Jira is unavailable")
		return
	}
	var body map[string]any
	if r.Method == "POST" || r.Method == "PUT" {
		_ = json.NewDecoder(r.Body).Decode(&body)
	}
	list := func(jql string, start, limit int) map[string]any {
		found := []map[string]any{}
		for _, issue := range j.issues {
			if j.matches(issue, jql) {
				found = append(found, issue.json(j))
			}
		}
		total := len(found)
		return map[string]any{"total": total, "issues": found[min(start, total):min(start+limit, total)]}
	}
	path := r.URL.Path
	switch {
	case path == "/secure/useravatar":
		_, _ = w.Write(fakeAvatar(r.URL.Query().Get("ownerId")))
	case path == "/rest/api/2/myself":
		reply(fakeUser("alex"))
	case path == "/rest/api/2/configuration":
		reply(map[string]any{"timeTrackingConfiguration": map[string]any{"workingHoursPerDay": 8}})
	case path == "/rest/api/2/project":
		reply([]map[string]any{{"id": "1", "key": "APP", "name": "Atlas App"}, {"id": "2", "key": "OPS", "name": "Operations"}})
	case path == "/rest/api/2/priority":
		reply([]map[string]any{{"id": "2", "name": "High"}, {"id": "3", "name": "Medium"}})
	case path == "/rest/api/2/user/assignable/search":
		reply([]map[string]any{fakeUser("alex"), fakeUser("sam"), fakeUser("kim")})
	case path == "/rest/api/2/filter/favourite":
		reply([]any{})
	case path == "/rest/api/2/search":
		start, _ := body["startAt"].(float64)
		limit, _ := body["maxResults"].(float64)
		reply(list(body["jql"].(string), int(start), int(limit)))
	case path == "/rest/api/2/issue/picker":
		query := strings.ToLower(r.URL.Query().Get("query"))
		found := []map[string]any{}
		for _, issue := range j.issues {
			if strings.Contains(strings.ToLower(issue.key+" "+issue.title), query) {
				found = append(found, map[string]any{"key": issue.key, "summaryText": issue.title})
			}
		}
		reply(map[string]any{"sections": []any{map[string]any{"id": "cs", "issues": found}}})
	case path == "/rest/agile/1.0/board":
		boards := []map[string]any{}
		for _, board := range []map[string]any{{"id": 5, "name": "Atlas Kanban", "type": "kanban"}, {"id": 6, "name": "Platform board", "type": "kanban"}} {
			if strings.Contains(strings.ToLower(board["name"].(string)), strings.ToLower(r.URL.Query().Get("name"))) {
				boards = append(boards, board)
			}
		}
		reply(map[string]any{"isLast": true, "total": len(boards), "values": boards})
	case strings.HasSuffix(path, "/configuration"):
		columns := []map[string]any{}
		for _, column := range fakeColumns {
			statuses := []map[string]any{}
			for _, id := range column.statuses {
				statuses = append(statuses, map[string]any{"id": id})
			}
			columns = append(columns, map[string]any{"name": column.name, "statuses": statuses})
		}
		reply(map[string]any{"name": "Atlas Kanban", "type": "kanban", "columnConfig": map[string]any{"columns": columns}, "ranking": map[string]any{"rankCustomFieldId": 10}})
	case strings.HasSuffix(path, "/editmodel.json"):
		filters := []map[string]any{}
		for i, name := range []string{"alex", "sam", "kim"} {
			filters = append(filters, map[string]any{"id": i + 1, "name": strings.Fields(fakePeople[name])[1], "query": "assignee = " + name})
		}
		reply(map[string]any{"quickFilterConfig": map[string]any{"quickFilters": filters}, "swimlanesConfig": map[string]any{"swimlaneStrategy": "project"}})
	case strings.HasSuffix(path, "/allData.json"):
		rows := []map[string]any{}
		for _, issue := range j.issues {
			rows = append(rows, map[string]any{"key": issue.key, "timeInColumn": map[string]any{"enteredStatus": issue.entered.UnixMilli()}})
		}
		shown := []map[string]any{}
		for _, column := range fakeColumns[1:] {
			shown = append(shown, map[string]any{"name": column.name, "statusIds": column.statuses})
		}
		reply(map[string]any{"columnsData": map[string]any{"columns": shown}, "issuesData": map[string]any{"issues": rows}})
	case strings.HasPrefix(path, "/rest/agile/1.0/board/") && strings.HasSuffix(path, "/issue"):
		start, _ := strconv.Atoi(r.URL.Query().Get("startAt"))
		limit, _ := strconv.Atoi(r.URL.Query().Get("maxResults"))
		page := list(r.URL.Query().Get("jql"), start, limit)
		wanted := strings.Split(r.URL.Query().Get("fields"), ",")
		for _, issue := range page["issues"].([]map[string]any) {
			maps.DeleteFunc(issue["fields"].(map[string]any), func(name string, _ any) bool { return !slices.Contains(wanted, name) && name != "epic" })
		}
		reply(page)
	case path == "/rest/agile/1.0/issue/rank":
		moved := j.find(body["issues"].([]any)[0].(string))
		j.issues = slices.DeleteFunc(j.issues, func(issue *fakeIssue) bool { return issue == moved })
		at := 0
		if before, ok := body["rankBeforeIssue"].(string); ok {
			at = slices.Index(j.issues, j.find(before))
		} else {
			at = slices.Index(j.issues, j.find(body["rankAfterIssue"].(string))) + 1
		}
		j.issues = slices.Insert(j.issues, max(0, at), moved)
		w.WriteHeader(204)
	case strings.HasPrefix(path, "/rest/api/2/issue/createmeta/"):
		if strings.HasSuffix(path, "/issuetypes") {
			reply(map[string]any{"values": []map[string]any{{"id": "Task", "name": "Task"}, {"id": "Bug", "name": "Bug"}}})
			return
		}
		reply(map[string]any{"values": []map[string]any{{"fieldId": "summary", "name": "Summary", "required": true, "schema": map[string]any{"type": "string"}}}})
	case path == "/rest/api/2/issue":
		fields := body["fields"].(map[string]any)
		text := func(value any, name string) string {
			object, _ := value.(map[string]any)
			found, _ := object[name].(string)
			return found
		}
		j.nextID++
		key := map[string]string{"1": "APP-", "2": "OPS-"}[text(fields["project"], "id")] + strconv.Itoa(j.nextID)
		title, _ := fields["summary"].(string)
		description, _ := fields["description"].(string)
		j.issues = append(j.issues, &fakeIssue{key: key, title: title, description: description, status: "1", kind: text(fields["issuetype"], "id"), user: text(fields["assignee"], "name"), entered: time.Now()})
		reply(map[string]any{"id": strconv.Itoa(j.nextID), "key": key})
	case strings.HasPrefix(path, "/rest/api/2/issue/"), strings.HasPrefix(path, "/rest/agile/1.0/issue/"):
		parts := strings.Split(strings.TrimPrefix(strings.TrimPrefix(path, "/rest/api/2/issue/"), "/rest/agile/1.0/issue/"), "/")
		issue := j.find(parts[0])
		if issue == nil {
			refuse(404, "Issue does not exist")
			return
		}
		j.serveIssue(w, r, issue, parts[1:], body, reply, refuse)
	default:
		http.NotFound(w, r)
	}
}

func (j *fakeJira) serveIssue(w http.ResponseWriter, r *http.Request, issue *fakeIssue, parts []string, body map[string]any, reply func(any), refuse func(int, string)) {
	section := ""
	if len(parts) > 0 {
		section = parts[0]
	}
	switch section {
	case "":
		if r.Method == "PUT" {
			fields, _ := body["fields"].(map[string]any)
			if title, ok := fields["summary"].(string); ok {
				issue.title = title
			}
			if description, found := fields["description"]; found {
				issue.description, _ = description.(string)
			}
			w.WriteHeader(204)
			return
		}
		out := issue.json(j)
		out["editmeta"] = map[string]any{"fields": map[string]any{
			"summary":     map[string]any{"name": "Summary", "required": true, "operations": []string{"set"}, "schema": map[string]any{"type": "string"}},
			"description": map[string]any{"name": "Description", "operations": []string{"set"}, "schema": map[string]any{"type": "string"}},
			"status":      map[string]any{"name": "Status", "operations": []string{}, "schema": map[string]any{"type": "status"}},
			"project":     map[string]any{"name": "Project", "operations": []string{}, "schema": map[string]any{"type": "project"}},
		}}
		reply(out)
	case "assignee":
		issue.user, _ = body["name"].(string)
		w.WriteHeader(204)
	case "transitions":
		if r.Method == "POST" {
			id := body["transition"].(map[string]any)["id"].(string)
			if !slices.Contains(fakeFlow[issue.status], id) {
				refuse(400, "Transition is not valid")
				return
			}
			if fields, _ := body["fields"].(map[string]any); id == "8" && fields["resolution"] == nil {
				refuse(400, "Resolution is required")
				return
			}
			issue.status, issue.entered = id, time.Now()
			w.WriteHeader(204)
			return
		}
		out := []map[string]any{}
		for _, id := range fakeFlow[issue.status] {
			item := map[string]any{"id": id, "name": statusJSON(id)["name"], "to": statusJSON(id)}
			if id == "8" {
				item["fields"] = map[string]any{"resolution": map[string]any{"name": "Resolution", "required": true, "schema": map[string]any{"type": "resolution"}, "allowedValues": []map[string]any{{"id": "1", "name": "Done"}, {"id": "2", "name": "Won't fix"}}}}
			}
			out = append(out, item)
		}
		reply(map[string]any{"transitions": out})
	case "comment":
		if r.Method == "POST" {
			j.nextID++
			comment := map[string]any{"id": strconv.Itoa(j.nextID), "body": body["body"], "created": time.Now().Format(jiraTime), "author": fakeUser("alex")}
			issue.comments = append(issue.comments, comment)
			reply(comment)
			return
		}
		reply(map[string]any{"total": len(issue.comments), "comments": issue.comments})
	case "worklog":
		at := -1
		if len(parts) > 1 {
			at = slices.IndexFunc(issue.worklogs, func(entry map[string]any) bool { return entry["id"] == parts[1] })
			if at < 0 {
				refuse(404, "Worklog does not exist")
				return
			}
		}
		before := 0
		if at >= 0 {
			before = issue.worklogs[at]["timeSpentSeconds"].(int)
		}
		seconds := 0
		switch r.Method {
		case "GET":
			reply(map[string]any{"total": len(issue.worklogs), "worklogs": append([]map[string]any{}, issue.worklogs...)})
			return
		case "DELETE":
			issue.worklogs = slices.Delete(issue.worklogs, at, at+1)
		default:
			value, _ := body["timeSpentSeconds"].(float64)
			seconds = int(value)
			entry := map[string]any{"author": fakeUser("alex"), "started": body["started"], "timeSpentSeconds": seconds, "comment": body["comment"]}
			if at >= 0 {
				entry["id"] = issue.worklogs[at]["id"]
				issue.worklogs[at] = entry
			} else {
				j.nextID++
				entry["id"] = strconv.Itoa(j.nextID)
				issue.worklogs = append(issue.worklogs, entry)
			}
		}
		switch r.URL.Query().Get("adjustEstimate") {
		case "new":
			minutes, _ := strconv.Atoi(strings.TrimSuffix(cmp.Or(r.URL.Query().Get("newEstimate"), "0m"), "m"))
			issue.remaining = minutes * 60
		case "auto":
			issue.remaining = max(0, issue.remaining+before-seconds)
		}
		if r.Method == "DELETE" {
			w.WriteHeader(204)
			return
		}
		fmt.Fprint(w, "{}")
	default:
		http.NotFound(w, r)
	}
}
