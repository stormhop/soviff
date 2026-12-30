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

type noteDetail struct {
	ID         string
	Role       string `json:"maxAccessLevelOfAuthor"`
	AwardEmoji *struct{ Nodes []award }
}

type noteList struct {
	Notes struct {
		PageInfo struct {
			HasPreviousPage bool
			StartCursor     string
		}
		Nodes []noteDetail
	}
}

func noteDetails(ctx context.Context, repo, kind string, iid, pages int, roles bool) (map[string]noteDetail, string, error) {
	fields := "id awardEmoji{nodes{name user{username name}}}"
	if roles {
		fields += " maxAccessLevelOfAuthor"
	}
	notes := map[string]noteDetail{}
	me, cursor := "", ""
	for range pages {
		declared, before := "", ""
		args := []string{"api", "graphql", "-f", "path=" + repo, "-f", "iid=" + strconv.Itoa(iid)}
		if cursor != "" {
			declared, before = ",$before:String!", ",before:$before"
			args = append(args, "-f", "before="+cursor)
		}
		query := "query($path:ID!,$iid:String!" + declared + "){currentUser{username} project(fullPath:$path){" + kind + "(iid:$iid){notes(filter:ONLY_COMMENTS,last:" + strconv.Itoa(issueNotes) + before + "){pageInfo{hasPreviousPage startCursor} nodes{" + fields + "}}}}}"
		raw, err := Run(ctx, append(args, "-f", "query="+query)...)
		if err != nil {
			return nil, "", err
		}
		var reply struct {
			Data struct {
				CurrentUser participant
				Project     map[string]*noteList
			}
		}
		if err := json.Unmarshal(raw, &reply); err != nil {
			return nil, "", err
		}
		list := reply.Data.Project[kind]
		if list == nil {
			return nil, "", errors.New("GitLab did not return comment reactions")
		}
		me = reply.Data.CurrentUser.Username
		for _, note := range list.Notes.Nodes {
			notes[note.ID[strings.LastIndex(note.ID, "/")+1:]] = note
		}
		cursor = list.Notes.PageInfo.StartCursor
		if !list.Notes.PageInfo.HasPreviousPage || cursor == "" {
			break
		}
	}
	return notes, me, nil
}

func addNoteDetails(comments []github.Comment, link string, notes map[string]noteDetail, me string) {
	for i := range comments {
		for j := range comments[i].Messages {
			message := &comments[i].Messages[j]
			message.URL = link + "#note_" + message.ID
			note, ok := notes[message.ID]
			if !ok {
				continue
			}
			message.Role = note.Role
			if note.AwardEmoji != nil {
				list := itemReactions(note.AwardEmoji.Nodes, me)
				message.Awards = &list
			}
		}
	}
}

func ReadIssueDiscussion(ctx context.Context, repo string, iid int) (github.IssueDiscussion, error) {
	if !validPipelineRepo(repo) || iid < 1 {
		return github.IssueDiscussion{}, errors.New("Invalid issue number")
	}
	path := itemPath(repo, iid, false)
	var notes []discussionNote
	var issueAwards []award
	var details map[string]noteDetail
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
	wait.Go(func() { details, _, _ = noteDetails(ctx, repo, "issue", iid, 1, false) })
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
		if awards := details[id].AwardEmoji; awards != nil {
			list := itemReactions(awards.Nodes, me)
			comment.Reactions = &list
		}
		out.Participants[note.Author.Username] = github.Participant{Name: note.Author.Name, AvatarURL: note.Author.AvatarURL}
		out.Comments = append(out.Comments, comment)
	}
	return out, nil
}

func ReactToIssue(ctx context.Context, repo string, iid int, comment, action, name string) ([]github.ItemReaction, error) {
	return react(ctx, repo, iid, false, comment, action, name)
}

func ReactToComment(ctx context.Context, repo string, iid int, comment, action, name string) ([]github.ItemReaction, error) {
	if comment == "" {
		return nil, errors.New("Comment unavailable")
	}
	return react(ctx, repo, iid, true, comment, action, name)
}

func react(ctx context.Context, repo string, iid int, merge bool, comment, action, name string) ([]github.ItemReaction, error) {
	if action != "add" && action != "remove" || !reactionName.MatchString(name) {
		return nil, errors.New("Choose a reaction")
	}
	if !validPipelineRepo(repo) || iid < 1 {
		return nil, errors.New("Invalid issue number")
	}
	path := itemPath(repo, iid, merge)
	if comment != "" {
		if !noteID.MatchString(comment) {
			return nil, errors.New("Comment unavailable")
		}
		path += "/notes/" + comment
	}
	awards, me, err := changeAward(ctx, path+"/award_emoji", action, name)
	return itemReactions(awards, me), err
}
