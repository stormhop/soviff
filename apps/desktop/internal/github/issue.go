package github

import (
	"context"
	"encoding/json"
	"errors"
	"slices"
	"strconv"
	"strings"
)

type ItemReaction struct {
	Name  string   `json:"name"`
	Count int      `json:"count"`
	Mine  bool     `json:"mine"`
	Users []string `json:"users,omitempty"`
}

type IssueComment struct {
	ID        string          `json:"id"`
	Author    string          `json:"author"`
	Body      string          `json:"body"`
	URL       string          `json:"url,omitempty"`
	Created   string          `json:"created"`
	Reactions *[]ItemReaction `json:"reactions,omitempty"`
}

type IssueDiscussion struct {
	Participants map[string]Participant `json:"participants,omitempty"`
	Reactions    []ItemReaction         `json:"reactions"`
	Comments     []IssueComment         `json:"comments"`
	Partial      bool                   `json:"partial,omitempty"`

	id string
}

type reactionGroup struct {
	Content          string
	ViewerHasReacted bool
	Reactors         struct{ TotalCount int }
}

const issueReactions = `reactionGroups{content viewerHasReacted reactors{totalCount}}`
const issuePerson = `login avatar_url:avatarUrl`
const issueQuery = `query($owner:String!,$name:String!,$number:Int!){repository(owner:$owner,name:$name){issue(number:$number){id author{` + issuePerson + `} ` + issueReactions + ` comments(last:100){totalCount nodes{id body url createdAt author{` + issuePerson + `} ` + issueReactions + `}}}}}`
const addReaction = `mutation($id:ID!,$emoji:ReactionContent!){addReaction(input:{subjectId:$id,content:$emoji}){reactionGroups{content viewerHasReacted reactors{totalCount}}}}`
const removeReaction = `mutation($id:ID!,$emoji:ReactionContent!){removeReaction(input:{subjectId:$id,content:$emoji}){reactionGroups{content viewerHasReacted reactors{totalCount}}}}`

var ReactionNames = []string{"THUMBS_UP", "THUMBS_DOWN", "LAUGH", "HOORAY", "CONFUSED", "HEART", "ROCKET", "EYES"}

func itemReactions(groups []reactionGroup) []ItemReaction {
	list := []ItemReaction{}
	for _, group := range groups {
		if group.Reactors.TotalCount > 0 {
			list = append(list, ItemReaction{Name: group.Content, Count: group.Reactors.TotalCount, Mine: group.ViewerHasReacted})
		}
	}
	return list
}

func graph(ctx context.Context, reply any, query string, args ...string) error {
	raw, err := Run(ctx, "", append([]string{"api", "graphql", "-f", "query=" + query}, args...)...)
	if err != nil {
		return err
	}
	var failed struct{ Errors []struct{ Message string } }
	if err := json.Unmarshal(raw, &failed); err != nil {
		return err
	}
	if len(failed.Errors) > 0 {
		return errors.New(failed.Errors[0].Message)
	}
	return json.Unmarshal(raw, reply)
}

func ReadIssueDiscussion(ctx context.Context, repo string, number int) (IssueDiscussion, error) {
	owner, name, _ := strings.Cut(repo, "/")
	if owner == "" || name == "" || strings.Contains(name, "/") || number < 1 {
		return IssueDiscussion{}, errors.New("Invalid issue number")
	}
	type node struct {
		ID, Body, URL, CreatedAt string
		Author                   Person
		ReactionGroups           []reactionGroup
	}
	var reply struct {
		Data struct {
			Repository *struct {
				Issue *struct {
					node
					Comments struct {
						TotalCount int
						Nodes      []node
					}
				}
			}
		}
	}
	if err := graph(ctx, &reply, issueQuery, "-f", "owner="+owner, "-f", "name="+name, "-F", "number="+strconv.Itoa(number)); err != nil {
		return IssueDiscussion{}, err
	}
	if reply.Data.Repository == nil || reply.Data.Repository.Issue == nil {
		return IssueDiscussion{}, errors.New("Issue unavailable")
	}
	issue := reply.Data.Repository.Issue
	out := IssueDiscussion{id: issue.ID, Reactions: itemReactions(issue.ReactionGroups), Comments: []IssueComment{}, Partial: issue.Comments.TotalCount > len(issue.Comments.Nodes)}
	var people Task
	issue.Author.AddTo(&people)
	for _, note := range issue.Comments.Nodes {
		note.Author.AddTo(&people)
		reactions := itemReactions(note.ReactionGroups)
		out.Comments = append(out.Comments, IssueComment{ID: note.ID, Author: note.Author.Login, Body: note.Body, URL: note.URL, Created: note.CreatedAt, Reactions: &reactions})
	}
	out.Participants = people.Participants
	return out, nil
}

func ReactToIssue(ctx context.Context, repo string, number int, comment, action, name string) ([]ItemReaction, error) {
	if action != "add" && action != "remove" || !slices.Contains(ReactionNames, name) {
		return nil, errors.New("Choose a reaction")
	}
	discussion, err := ReadIssueDiscussion(ctx, repo, number)
	if err != nil {
		return nil, err
	}
	id := discussion.id
	if comment != "" {
		if !slices.ContainsFunc(discussion.Comments, func(note IssueComment) bool { return note.ID == comment }) {
			return nil, errors.New("Comment unavailable")
		}
		id = comment
	}
	query := addReaction
	if action == "remove" {
		query = removeReaction
	}
	type change struct{ ReactionGroups []reactionGroup }
	var reply struct {
		Data struct{ AddReaction, RemoveReaction *change }
	}
	if err := graph(ctx, &reply, query, "-f", "id="+id, "-f", "emoji="+name); err != nil {
		return nil, err
	}
	saved := reply.Data.AddReaction
	if action == "remove" {
		saved = reply.Data.RemoveReaction
	}
	if saved == nil {
		return nil, errors.New("GitHub did not confirm the reaction")
	}
	return itemReactions(saved.ReactionGroups), nil
}
