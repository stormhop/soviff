package gitlab

import (
	"context"
	"encoding/json"
	"errors"
	"regexp"
	"slices"
	"strconv"
	"strings"
	"sync"

	"github.com/stormhop/soviff/apps/desktop/internal/github"
)

const issueNotes = 100

var noteID = regexp.MustCompile(`^[1-9][0-9]{0,18}$`)

func itemReactions(awards []award, me string) []github.ItemReaction {
	list := []github.ItemReaction{}
	for _, reaction := range reactions(awards, me) {
		list = append(list, github.ItemReaction{Name: reaction.Name, Count: len(reaction.Users), Mine: reaction.Mine, Users: reaction.Users})
	}
	return list
}

func noteAwards(ctx context.Context, repo string, iid int) (map[string][]award, error) {
	raw, err := Run(ctx, "api", "graphql", "-f", "query=query($path:ID!,$iid:String!){project(fullPath:$path){issue(iid:$iid){notes(filter:ONLY_COMMENTS,last:"+strconv.Itoa(issueNotes)+"){nodes{id awardEmoji{nodes{name user{username name}}}}}}}}", "-f", "path="+repo, "-f", "iid="+strconv.Itoa(iid))
	if err != nil {
		return nil, err
	}
	var reply struct {
		Data struct {
			Project *struct {
				Issue *struct {
					Notes struct {
						Nodes []struct {
							ID         string
							AwardEmoji *struct{ Nodes []award }
						}
					}
				}
			}
		}
	}
	if err := json.Unmarshal(raw, &reply); err != nil {
		return nil, err
	}
	if reply.Data.Project == nil || reply.Data.Project.Issue == nil {
		return nil, errors.New("GitLab did not return comment reactions")
	}
	awards := map[string][]award{}
	for _, note := range reply.Data.Project.Issue.Notes.Nodes {
		if note.AwardEmoji != nil {
			awards[note.ID[strings.LastIndex(note.ID, "/")+1:]] = note.AwardEmoji.Nodes
		}
	}
	return awards, nil
}

func ReadIssueDiscussion(ctx context.Context, repo string, iid int) (github.IssueDiscussion, error) {
	if !validPipelineRepo(repo) || iid < 1 {
		return github.IssueDiscussion{}, errors.New("Invalid issue number")
	}
	path := itemPath(repo, iid, false)
	var notes []discussionNote
	var issueAwards []award
	var commentAwards map[string][]award
	var me string
	var notesErr, awardsErr, userErr error
	var wait sync.WaitGroup
	wait.Go(func() {
		var raw []byte
		if raw, notesErr = Run(ctx, "api", path+"/notes?activity_filter=only_comments&sort=desc&order_by=created_at&per_page="+strconv.Itoa(issueNotes)); notesErr == nil {
			notesErr = json.Unmarshal(raw, &notes)
		}
	})
	wait.Go(func() { issueAwards, awardsErr = getList[award](ctx, path+"/award_emoji") })
	wait.Go(func() { commentAwards, _ = noteAwards(ctx, repo, iid) })
	wait.Go(func() { me, userErr = currentUser(ctx) })
	wait.Wait()
	if err := errors.Join(notesErr, awardsErr, userErr); err != nil {
		return github.IssueDiscussion{}, err
	}
	out := github.IssueDiscussion{Reactions: itemReactions(issueAwards, me), Comments: []github.IssueComment{}, Participants: map[string]github.Participant{}, Partial: len(notes) == issueNotes}
	slices.Reverse(notes)
	for _, note := range notes {
		if note.System {
			continue
		}
		id := strconv.Itoa(note.ID)
		comment := github.IssueComment{ID: id, Author: note.Author.Username, Body: note.Body, Created: note.CreatedAt}
		if awards, ok := commentAwards[id]; ok {
			list := itemReactions(awards, me)
			comment.Reactions = &list
		}
		out.Participants[note.Author.Username] = github.Participant{Name: note.Author.Name, AvatarURL: note.Author.AvatarURL}
		out.Comments = append(out.Comments, comment)
	}
	return out, nil
}

func ReactToIssue(ctx context.Context, repo string, iid int, comment, action, name string) ([]github.ItemReaction, error) {
	if action != "add" && action != "remove" || !reactionName.MatchString(name) {
		return nil, errors.New("Choose a reaction")
	}
	if !validPipelineRepo(repo) || iid < 1 {
		return nil, errors.New("Invalid issue number")
	}
	path := itemPath(repo, iid, false)
	if comment != "" {
		if !noteID.MatchString(comment) {
			return nil, errors.New("Comment unavailable")
		}
		path += "/notes/" + comment
	}
	awards, me, err := changeAward(ctx, path+"/award_emoji", action, name)
	return itemReactions(awards, me), err
}
