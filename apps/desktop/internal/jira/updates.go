package jira

import (
	"context"
	"fmt"
	"math"
	"slices"
	"strings"
	"time"
)

type Update struct {
	Key, ID, Kind, Title, Actor, Text, URL string
	Time                                   time.Time
}

const jiraTime = "2006-01-02T15:04:05.000-0700"

func (c Client) Updates(ctx context.Context, since time.Time) ([]Update, error) {
	_, mine, err := c.Myself(ctx)
	if err != nil {
		return nil, err
	}
	minutes := int(math.Ceil(time.Since(since).Minutes())) + 1
	jql := fmt.Sprintf(`(assignee = currentUser() OR reporter = currentUser() OR watcher = currentUser()) AND updated >= "-%dm" ORDER BY updated DESC`, max(1, minutes))
	var rows []map[string]any
	cursors := map[string]bool{}
	for cursor := ""; !cursors[cursor]; {
		cursors[cursor] = true
		page, next, err := c.search(ctx, jql, []string{"summary", "comment", "assignee", "creator", "created"}, 50, cursor, "changelog")
		if err != nil {
			return nil, err
		}
		rows = append(rows, page...)
		if next == "" {
			break
		}
		cursor = next
	}
	own := func(user any) bool {
		return slices.ContainsFunc(userIDs(user), func(id string) bool { return slices.Contains(mine, id) })
	}
	updates := []Update{}
	for _, raw := range rows {
		key, fields := asStr(raw["key"]), asMap(raw["fields"])
		add := func(id, kind, text string, author any, created string) {
			at, err := time.Parse(jiraTime, created)
			if err != nil || !at.After(since) || own(author) {
				return
			}
			actor := ""
			if user := mapUser(author); user != nil {
				actor = user.DisplayName
			}
			updates = append(updates, Update{Key: key, ID: id, Kind: kind, Title: asStr(fields["summary"]), Actor: actor, Text: text, URL: c.browseBase() + "/browse/" + key, Time: at})
		}
		if own(fields["assignee"]) {
			add("created", "assigned", "", fields["creator"], asStr(fields["created"]))
		}
		comments, _ := asMap(fields["comment"])["comments"].([]any)
		for _, item := range comments {
			comment := asMap(item)
			add(asStr(comment["id"]), "comment", c.renderBody(comment["body"]), comment["author"], asStr(comment["created"]))
		}
		histories, _ := asMap(raw["changelog"])["histories"].([]any)
		for _, item := range histories {
			history := asMap(item)
			changes, _ := history["items"].([]any)
			for _, change := range changes {
				change := asMap(change)
				to := asStr(change["to"])
				switch field := asStr(change["field"]); {
				case field == "status":
					add(asStr(history["id"])+":status", "status", asStr(change["fromString"])+" → "+asStr(change["toString"]), history["author"], asStr(history["created"]))
				case field == "assignee" && to != "" && slices.ContainsFunc(mine, func(id string) bool { return strings.HasSuffix(id, ":"+to) }):
					add(asStr(history["id"])+":assignee", "assigned", "", history["author"], asStr(history["created"]))
				}
			}
		}
	}
	return updates, nil
}
