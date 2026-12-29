package api

import (
	"cmp"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"log"
	"net/url"
	"path"
	"regexp"
	"slices"
	"strconv"
	"strings"
	"time"

	"github.com/stormhop/soviff/apps/desktop/internal/github"
	"github.com/stormhop/soviff/apps/desktop/internal/gitlab"
	"github.com/stormhop/soviff/apps/desktop/internal/model"
	"github.com/stormhop/soviff/apps/desktop/internal/store"
	"github.com/stormhop/soviff/apps/desktop/internal/tracker"
)

const (
	serviceEventsKey      = "serviceEvents"
	serviceEventsInterval = 2 * time.Minute
	serviceEventsOverlap  = 5 * time.Minute
)

type serviceAccount struct{ service, id string }

func (s serviceAccount) key() string { return s.service + ":" + s.id }

func (a *API) WatchServices(ctx context.Context, focused func() bool) {
	if a.Harness.DB() == nil {
		return
	}
	go func() {
		timer := time.NewTimer(20 * time.Second)
		defer timer.Stop()
		for {
			select {
			case <-ctx.Done():
				return
			case <-timer.C:
				if err := a.pollServices(ctx, time.Now(), focused); err != nil && ctx.Err() == nil {
					log.Printf("service events: %v", err)
				}
				timer.Reset(serviceEventsInterval)
			}
		}
	}()
}

func (a *API) pollServices(ctx context.Context, now time.Time, focused func() bool) error {
	settings, err := a.GetSettings()
	if err != nil {
		return err
	}
	spaces := map[serviceAccount][]model.Space{}
	var order []serviceAccount
	for _, space := range settings.Spaces {
		for _, service := range spaceServices {
			account := serviceAccount{service, space.Accounts[service]}
			if account.id == "" {
				continue
			}
			if spaces[account] == nil {
				order = append(order, account)
			}
			spaces[account] = append(spaces[account], space)
		}
	}
	db := a.Harness.DB()
	raw, _, err := db.GetSetting(serviceEventsKey)
	if err != nil {
		return err
	}
	seen := map[string]time.Time{}
	if raw != "" {
		if err := json.Unmarshal([]byte(raw), &seen); err != nil {
			return err
		}
	}
	failures := map[string]string{}
	for _, account := range order {
		if !slices.ContainsFunc(spaces[account], func(space model.Space) bool { return !space.MutedEvents[account.service] }) {
			delete(seen, account.key())
			continue
		}
		since := now.Add(-24 * time.Hour)
		last, initialized := seen[account.key()]
		if initialized {
			since = last.Add(-serviceEventsOverlap)
			if oldest := now.Add(-7 * 24 * time.Hour); since.Before(oldest) {
				since = oldest
			}
		}
		events, err := collectServiceEvents(ctx, account, since)
		if err != nil {
			if ctx.Err() != nil {
				return ctx.Err()
			}
			failures[account.key()] = err.Error()
			continue
		}
		changes, bound, err := a.storeServiceEvents(account, events)
		if err != nil {
			return err
		}
		if !bound {
			delete(seen, account.key())
			continue
		}
		if initialized && len(changes) > 0 && ctx.Err() == nil {
			a.notifyServiceEvents(ctx, changes, focused())
		}
		seen[account.key()] = now
	}
	a.eventFailures.Store(failures)
	saved, err := json.Marshal(seen)
	if err != nil {
		return err
	}
	return db.SetSetting(serviceEventsKey, string(saved))
}

func (a *API) storeServiceEvents(account serviceAccount, events []store.Activity) ([]store.Activity, bool, error) {
	places, err := a.repositorySpaces()
	if err != nil {
		return nil, false, err
	}
	defer a.lockSettings()()
	settings, err := a.GetSettings()
	if err != nil {
		return nil, false, err
	}
	spaces := slices.DeleteFunc(slices.Clone(settings.Spaces), func(space model.Space) bool {
		return space.Accounts[account.service] != account.id
	})
	if len(spaces) == 0 {
		return nil, false, nil
	}
	rows := events[:0]
	for _, event := range events {
		space := spaces[0]
		for _, candidate := range spaces {
			if at := slices.IndexFunc(places[event.Context], func(p model.Project) bool { return p.SpaceID == candidate.ID }); at >= 0 {
				space, event.ProjectID = candidate, places[event.Context][at].ID
				break
			}
		}
		if space.MutedEvents[account.service] {
			continue
		}
		event.ID = account.key() + ":" + event.ID
		event.SpaceID, event.Service, event.AccountID = space.ID, account.service, account.id
		rows = append(rows, event)
	}
	changes, err := a.Harness.DB().AddServiceEvents(rows)
	return changes, true, err
}

func (a *API) notifyServiceEvents(ctx context.Context, rows []store.Activity, focused bool) {
	if a.DeliverActivity == nil {
		return
	}
	settings, err := a.GetSettings()
	if err != nil {
		return
	}
	authorized := a.NotificationPermission == nil
	for _, row := range rows {
		if ctx.Err() != nil {
			return
		}
		space := settings.Space(row.SpaceID)
		if space.ID == "" || space.Accounts[row.Service] != row.AccountID || space.MutedEvents[row.Service] {
			continue
		}
		s := settings.ForSpace(row.SpaceID)
		if !shouldNotify(s, row.Kind, false, focused) {
			continue
		}
		if !authorized {
			status, err := a.NotificationPermission(ctx)
			if err != nil || status != "enabled" {
				return
			}
			authorized = true
		}
		if err := a.DeliverActivity(row, s); err != nil {
			log.Printf("send inbox notification: %v", err)
			if errors.Is(err, ErrNotificationsBlocked) {
				return
			}
		}
	}
}

func (a *API) serviceEventsStatus(spaceID string) (map[string]string, error) {
	settings, err := a.GetSettings()
	if err != nil {
		return nil, err
	}
	failures, _ := a.eventFailures.Load().(map[string]string)
	result := map[string]string{}
	for service, id := range settings.Space(spaceID).Accounts {
		if text := failures[serviceAccount{service, id}.key()]; text != "" {
			result[service] = text
		}
	}
	return result, nil
}

func (a *API) repositorySpaces() (map[string][]model.Project, error) {
	projects, err := a.Harness.DB().Projects()
	if err != nil {
		return nil, err
	}
	jiraProjects, err := a.Harness.DB().JiraProjects()
	if err != nil {
		return nil, err
	}
	places := map[string][]model.Project{}
	for _, p := range projects {
		if p.HiddenAt != nil {
			continue
		}
		for _, key := range jiraProjects[p.ID] {
			places[key] = append(places[key], p)
		}
		if _, repo := remoteRepository(p.Path); repo != "" {
			places[repo] = append(places[repo], p)
		}
	}
	return places, nil
}

func collectServiceEvents(ctx context.Context, account serviceAccount, since time.Time) ([]store.Activity, error) {
	ctx, cancel := context.WithTimeout(ctx, 3*time.Minute)
	defer cancel()
	if account.service == "Jira" {
		return jiraEvents(ctx, account.id, since)
	}
	hostedMu.RLock()
	accounts, err := loadHosted(ctx)
	hostedMu.RUnlock()
	if err != nil {
		return nil, err
	}
	accounts.selected = map[string]string{account.service: account.id}
	if !accounts.connected(account.service) {
		return nil, notConnected(account.service)
	}
	current := accounts.current(account.service)
	ctx = tracker.WithHosted(ctx, current)
	if account.service == "GitLab" {
		return gitLabEvents(ctx, current.Login, since)
	}
	return gitHubEvents(ctx, current, since)
}

func jiraEvents(ctx context.Context, siteID string, since time.Time) ([]store.Activity, error) {
	clients, err := jiraClientsForSite(ctx, siteID)
	if err != nil {
		return nil, err
	}
	updates, err := clients[0].client.Updates(ctx, since)
	if err != nil {
		return nil, err
	}
	events := make([]store.Activity, 0, len(updates))
	for _, update := range updates {
		project, _, _ := strings.Cut(update.Key, "-")
		event := serviceEvent(update.Kind, update.Title, update.Actor, update.Text, update.URL, update.Time)
		event.ID, event.Context, event.Item = update.Key+":"+update.ID, project, update.Key
		if update.Kind == "comment" {
			event.ID = update.Key + ":comments"
		}
		events = append(events, event)
	}
	return events, nil
}

var hiddenMarkup = regexp.MustCompile(`(?s)<!--.*?(-->|$)`)

func serviceEvent(kind, title, actor, text, url string, at time.Time) store.Activity {
	text = strings.TrimSpace(hiddenMarkup.ReplaceAllString(text, ""))
	if runes := []rune(text); len(runes) > 600 {
		text = string(runes[:600]) + "…"
	}
	return store.Activity{Kind: "service." + kind, Title: title, Actor: actor, Body: text, URL: url, CreatedAt: at.UTC().Format(time.RFC3339Nano)}
}

const maxEventPages = 200

func readEventPages[T any](endpoint string, size int, read func(string, any) error, more func(T) bool) ([]T, error) {
	var all []T
	for page := 1; page <= maxEventPages; page++ {
		var rows []T
		if err := read(fmt.Sprintf("%s&per_page=%d&page=%d", endpoint, size, page), &rows); err != nil {
			return nil, err
		}
		all = append(all, rows...)
		if len(rows) < size || more != nil && !more(rows[len(rows)-1]) {
			return all, nil
		}
	}
	return nil, errors.New("The service returned too many events")
}

type gitLabUser struct{ Username, Name string }

func (u gitLabUser) label() string { return cmp.Or(u.Name, u.Username) }

type gitLabMerge struct {
	IID        int
	ProjectID  int64 `json:"project_id"`
	Title      string
	URL        string `json:"web_url"`
	Notes      int    `json:"user_notes_count"`
	References struct{ Full string }
	MergedAt   *time.Time  `json:"merged_at"`
	MergedBy   *gitLabUser `json:"merged_by"`
}

func gitLabRead(ctx context.Context, endpoint string, out any) error {
	raw, err := gitlab.Run(ctx, "api", endpoint)
	if err != nil {
		return err
	}
	return json.Unmarshal(raw, out)
}

func gitLabEvents(ctx context.Context, login string, since time.Time) ([]store.Activity, error) {
	if login == "" {
		var user gitLabUser
		if err := gitLabRead(ctx, "user", &user); err != nil {
			return nil, err
		}
		login = user.Username
	}
	type gitLabTodo struct {
		ID        int64
		Action    string `json:"action_name"`
		Type      string `json:"target_type"`
		URL       string `json:"target_url"`
		Body      string
		CreatedAt time.Time `json:"created_at"`
		Author    gitLabUser
		Project   struct {
			Path string `json:"path_with_namespace"`
		}
		Target struct {
			IID   int
			Title string
		}
	}
	read := func(endpoint string, out any) error { return gitLabRead(ctx, endpoint, out) }
	todos, err := readEventPages("todos?state=pending", 50, read, func(todo gitLabTodo) bool { return todo.CreatedAt.After(since) })
	if err != nil {
		return nil, err
	}
	kinds := map[string]string{
		"assigned": "assigned", "mentioned": "mention", "directly_addressed": "mention", "build_failed": "checks.failed",
		"approval_required": "review", "review_requested": "review", "unmergeable": "conflict", "review_submitted": "reviewed",
	}
	events, mentioned := []store.Activity{}, map[string]bool{}
	for _, todo := range todos {
		if _, note, ok := strings.Cut(todo.URL, "#note_"); ok {
			mentioned[note] = true
		}
		kind, sign := kinds[todo.Action], "!"
		if todo.Type == "Issue" {
			sign = "#"
		}
		if kind == "" || todo.Target.IID == 0 || !todo.CreatedAt.After(since) || todo.Author.Username == login && kind != "checks.failed" {
			continue
		}
		text := todo.Body
		if kind != "mention" {
			text = ""
		}
		event := serviceEvent(kind, todo.Target.Title, todo.Author.label(), text, todo.URL, todo.CreatedAt)
		event.ID, event.Context, event.Item = "todo:"+strconv.FormatInt(todo.ID, 10), todo.Project.Path, sign+strconv.Itoa(todo.Target.IID)
		events = append(events, event)
	}
	merges := map[string]gitLabMerge{}
	for _, scope := range []url.Values{
		{"scope": {"assigned_to_me"}}, {"scope": {"created_by_me"}}, {"scope": {"all"}, "reviewer_username": {login}},
	} {
		scope.Set("updated_after", since.UTC().Format(time.RFC3339))
		rows, err := readEventPages[gitLabMerge]("merge_requests?"+scope.Encode(), 30, read, nil)
		if err != nil {
			return nil, err
		}
		for _, row := range rows {
			merges[row.URL] = row
		}
	}
	for _, merge := range merges {
		repo, _, _ := strings.Cut(merge.References.Full, "!")
		item := "!" + strconv.Itoa(merge.IID)
		add := func(event store.Activity, id string) {
			event.ID, event.Context, event.Item = repo+item+":"+id, repo, item
			events = append(events, event)
		}
		if merge.MergedAt != nil && merge.MergedAt.After(since) && merge.MergedBy != nil && merge.MergedBy.Username != login {
			add(serviceEvent("merged", merge.Title, merge.MergedBy.label(), "", merge.URL, *merge.MergedAt), "merged")
		}
		if merge.Notes == 0 {
			continue
		}
		type mergeNote struct {
			ID        int64
			Body      string
			System    bool
			Author    gitLabUser
			CreatedAt time.Time `json:"created_at"`
		}
		notes, err := readEventPages("projects/"+strconv.FormatInt(merge.ProjectID, 10)+"/merge_requests/"+strconv.Itoa(merge.IID)+"/notes?order_by=created_at&sort=desc", 50, read, func(note mergeNote) bool { return note.CreatedAt.After(since) })
		if err != nil {
			return nil, err
		}
		for _, note := range notes {
			id := strconv.FormatInt(note.ID, 10)
			if note.System || note.Author.Username == login || mentioned[id] || !note.CreatedAt.After(since) {
				continue
			}
			add(serviceEvent("comment", merge.Title, note.Author.label(), note.Body, merge.URL+"#note_"+id, note.CreatedAt), "comments")
		}
	}
	return events, nil
}

func gitHubEvents(ctx context.Context, account tracker.HostedAccount, since time.Time) ([]store.Activity, error) {
	read := func(endpoint string, out any) error {
		raw, err := github.Run(ctx, "", "api", endpoint)
		if err != nil {
			return err
		}
		return json.Unmarshal(raw, out)
	}
	login := account.Login
	if login == "" {
		var user github.Person
		if err := read("user", &user); err != nil {
			return nil, err
		}
		login = user.Login
	}
	type notification struct {
		ID      string
		Reason  string
		Updated time.Time `json:"updated_at"`
		Subject struct {
			Title, URL, Type string
			Latest           string `json:"latest_comment_url"`
		}
		Repository struct {
			Name string `json:"full_name"`
			URL  string `json:"html_url"`
		}
	}
	query := url.Values{"participating": {"true"}, "since": {since.UTC().Format(time.RFC3339)}}
	threads, err := readEventPages[notification]("notifications?"+query.Encode(), 50, read, nil)
	if err != nil {
		var status *tracker.HostedStatusError
		if errors.As(err, &status) && !tracker.Unauthorized(err) {
			return nil, errors.New("This token cannot read GitHub notifications. Use a classic token with the notifications scope or sign in with gh")
		}
		return nil, err
	}
	kinds := map[string]string{"review_requested": "review", "mention": "mention", "team_mention": "mention", "assign": "assigned", "ci_activity": "checks.failed"}
	events := []store.Activity{}
	for _, thread := range threads {
		kind := cmp.Or(kinds[thread.Reason], "update")
		if kind == "checks.failed" && !strings.Contains(strings.ToLower(thread.Subject.Title), "fail") {
			continue
		}
		link, item, actor, text := thread.Repository.URL, "", "", ""
		if number := path.Base(thread.Subject.URL); thread.Subject.Type == "PullRequest" || thread.Subject.Type == "Issue" {
			item = "#" + number
			link += map[string]string{"PullRequest": "/pull/", "Issue": "/issues/"}[thread.Subject.Type] + number
		} else if kind == "checks.failed" {
			link += "/actions"
		}
		if at := strings.Index(thread.Subject.Latest, "/repos/"); at >= 0 && thread.Subject.Latest != thread.Subject.URL {
			var comment struct {
				Body string
				User github.Person
				URL  string `json:"html_url"`
			}
			if err := read(thread.Subject.Latest[at+1:], &comment); err != nil {
				return nil, err
			}
			if comment.User.Login == login {
				continue
			}
			actor, text, link = comment.User.Login, comment.Body, cmp.Or(comment.URL, link)
			if kind == "update" {
				kind = "comment"
			}
		}
		event := serviceEvent(kind, thread.Subject.Title, actor, text, link, thread.Updated)
		event.ID, event.Context, event.Item = "thread:"+thread.ID, thread.Repository.Name, item
		events = append(events, event)
	}
	return events, nil
}
