package gitlab

import (
	"context"
	"encoding/json"
	"errors"
	"net/url"
	"regexp"
	"slices"
	"strconv"
	"strings"

	"github.com/stormhop/soviff/apps/desktop/internal/github"
	"golang.org/x/sync/errgroup"
)

const (
	cardPageSize = 100
	cardPages    = 5
)

type Reaction struct {
	Name  string   `json:"name"`
	Users []string `json:"users"`
	Mine  bool     `json:"mine"`
}

type CardMember struct {
	Name      string `json:"name,omitempty"`
	AvatarURL string `json:"avatarUrl,omitempty"`
	CanMerge  *bool  `json:"canMerge,omitempty"`
	Review    string `json:"review,omitempty"`
}

type CardIssue struct {
	ID     string `json:"id"`
	Title  string `json:"title"`
	URL    string `json:"url"`
	State  string `json:"state"`
	Closes bool   `json:"closes"`
}

type MergeCheck struct {
	ID     string `json:"id"`
	Status string `json:"status"`
}

type CardMerge struct {
	Status    string       `json:"status"`
	Allowed   bool         `json:"allowed"`
	AutoMerge bool         `json:"autoMerge"`
	Checks    []MergeCheck `json:"checks"`
}

type CardStage struct {
	Name   string `json:"name"`
	Status string `json:"status"`
	Jobs   int    `json:"jobs"`
}

type CardArtifact struct {
	Job  string `json:"job"`
	Size int64  `json:"size"`
	URL  string `json:"url"`
}

type CardPipeline struct {
	ID        int            `json:"id"`
	Status    string         `json:"status"`
	SHA       string         `json:"sha"`
	Ref       string         `json:"ref"`
	WebURL    string         `json:"webUrl"`
	UpdatedAt string         `json:"updatedAt,omitempty"`
	Stages    []CardStage    `json:"stages"`
	Artifacts []CardArtifact `json:"artifacts"`
}

type MergeCard struct {
	Me           string                `json:"me,omitempty"`
	Reactions    []Reaction            `json:"reactions"`
	Members      map[string]CardMember `json:"members"`
	Participants []string              `json:"participants"`
	Issues       []CardIssue           `json:"issues"`
	Estimate     int64                 `json:"estimate"`
	Spent        int64                 `json:"spent"`
	Merge        CardMerge             `json:"merge"`
	Pipeline     *CardPipeline         `json:"pipeline,omitempty"`
	Unavailable  []string              `json:"unavailable"`
}

type award struct {
	ID   int64  `json:"id"`
	Name string `json:"name"`
	User struct {
		Username string `json:"username"`
		Name     string `json:"name"`
	} `json:"user"`
}

var reactionName = regexp.MustCompile(`^[a-z0-9_+-]{1,64}$`)

func getList[T any](ctx context.Context, path string) ([]T, error) {
	all := []T{}
	separator := "?"
	if strings.Contains(path, "?") {
		separator = "&"
	}
	for page := 1; page <= cardPages; page++ {
		raw, err := Run(ctx, "api", path+separator+"per_page="+strconv.Itoa(cardPageSize)+"&page="+strconv.Itoa(page))
		if err != nil {
			return nil, err
		}
		var rows []T
		if err := json.Unmarshal(raw, &rows); err != nil {
			return nil, err
		}
		all = append(all, rows...)
		if len(rows) < cardPageSize {
			break
		}
	}
	return all, nil
}

func currentUser(ctx context.Context) (string, error) {
	raw, err := Run(ctx, "api", "user")
	if err != nil {
		return "", err
	}
	var user participant
	if err := json.Unmarshal(raw, &user); err != nil {
		return "", err
	}
	if user.Username == "" {
		return "", errors.New("GitLab did not return the signed-in user")
	}
	return user.Username, nil
}

func reactions(awards []award, me string) []Reaction {
	result := []Reaction{}
	for _, item := range awards {
		if item.Name == "" {
			continue
		}
		index := slices.IndexFunc(result, func(r Reaction) bool { return r.Name == item.Name })
		if index < 0 {
			index = len(result)
			result = append(result, Reaction{Name: item.Name, Users: []string{}})
		}
		name := item.User.Name
		if name == "" {
			name = item.User.Username
		}
		result[index].Users = append(result[index].Users, name)
		result[index].Mine = result[index].Mine || me != "" && item.User.Username == me
	}
	return result
}

type graphMember struct {
	Username    string
	Name        string
	Interaction *struct {
		CanMerge    bool
		ReviewState string
		Approved    bool
	} `json:"mergeRequestInteraction"`
}

func cardMembers(ctx context.Context, repo string, iid int) ([]graphMember, error) {
	const interaction = "nodes{username name mergeRequestInteraction{canMerge reviewState approved}}"
	raw, err := Run(ctx, "api", "graphql", "-f", "query=query($path:ID!,$iid:String!){project(fullPath:$path){mergeRequest(iid:$iid){assignees(first:50){"+interaction+"} reviewers(first:50){"+interaction+"}}}}", "-f", "path="+repo, "-f", "iid="+strconv.Itoa(iid))
	if err != nil {
		return nil, err
	}
	type people struct{ Nodes []graphMember }
	var reply struct {
		Data struct {
			Project *struct {
				MergeRequest *struct{ Assignees, Reviewers people }
			}
		}
	}
	if err := json.Unmarshal(raw, &reply); err != nil {
		return nil, err
	}
	if reply.Data.Project == nil || reply.Data.Project.MergeRequest == nil {
		return nil, errors.New("GitLab did not return merge permissions")
	}
	mr := reply.Data.Project.MergeRequest
	return append(mr.Assignees.Nodes, mr.Reviewers.Nodes...), nil
}

func mergeChecks(ctx context.Context, repo string, iid int) ([]MergeCheck, error) {
	raw, err := Run(ctx, "api", "graphql", "-f", "query=query($path:ID!,$iid:String!){project(fullPath:$path){mergeRequest(iid:$iid){mergeabilityChecks{identifier status}}}}", "-f", "path="+repo, "-f", "iid="+strconv.Itoa(iid))
	if err != nil {
		return nil, err
	}
	var reply struct {
		Data struct {
			Project *struct {
				MergeRequest *struct {
					Checks []struct{ Identifier, Status string } `json:"mergeabilityChecks"`
				}
			}
		}
	}
	if err := json.Unmarshal(raw, &reply); err != nil {
		return nil, err
	}
	if reply.Data.Project == nil || reply.Data.Project.MergeRequest == nil || reply.Data.Project.MergeRequest.Checks == nil {
		return nil, errors.New("GitLab did not return merge checks")
	}
	checks := []MergeCheck{}
	for _, check := range reply.Data.Project.MergeRequest.Checks {
		status := strings.ToLower(check.Status)
		if check.Identifier != "" && status != "inactive" {
			checks = append(checks, MergeCheck{ID: strings.ToLower(check.Identifier), Status: status})
		}
	}
	return checks, nil
}

type issueRecord struct {
	IID        int
	Title      string
	State      string
	URL        string `json:"web_url"`
	References struct{ Full, Relative string }
}

func cardIssues(ctx context.Context, repo string, iid int) ([]CardIssue, error) {
	base := endpoint(repo) + "merge_requests/" + strconv.Itoa(iid)
	closing, err := getList[issueRecord](ctx, base+"/closes_issues")
	if err != nil {
		return nil, err
	}
	related, _ := getList[issueRecord](ctx, base+"/related_issues")
	issues := []CardIssue{}
	add := func(record issueRecord, closes bool) {
		if record.URL == "" || slices.ContainsFunc(issues, func(i CardIssue) bool { return i.URL == record.URL }) {
			return
		}
		id := record.References.Relative
		if id == "" && record.IID > 0 {
			id = "#" + strconv.Itoa(record.IID)
		}
		issues = append(issues, CardIssue{ID: id, Title: record.Title, URL: record.URL, State: record.State, Closes: closes})
	}
	for _, record := range closing {
		add(record, true)
	}
	for _, record := range related {
		add(record, false)
	}
	return issues, nil
}

type cardJob struct {
	jobRecord
	Artifacts *struct {
		Size int64 `json:"size"`
	} `json:"artifacts_file"`
}

func stageStatus(jobs []cardJob) string {
	has := func(statuses ...string) bool {
		return slices.ContainsFunc(jobs, func(job cardJob) bool { return slices.Contains(statuses, job.Status) })
	}
	switch {
	case slices.ContainsFunc(jobs, func(job cardJob) bool { return job.Status == "failed" && !job.AllowFailure }):
		return "failed"
	case has("running"):
		return "running"
	case has("pending", "waiting_for_resource", "preparing"):
		return "pending"
	case has("canceled", "canceling"):
		return "canceled"
	case has("created", "scheduled"):
		return "created"
	case has("failed"):
		return "warning"
	case has("success"):
		return "success"
	case has("manual"):
		return "manual"
	}
	return "skipped"
}

func cardStages(host string, jobs []cardJob) ([]CardStage, []CardArtifact) {
	slices.SortFunc(jobs, func(a, b cardJob) int { return int(a.ID - b.ID) })
	latest := map[string]int64{}
	for _, job := range jobs {
		latest[job.Stage+"\x00"+job.Name] = job.ID
	}
	order, stages, artifacts := []string{}, map[string][]cardJob{}, []CardArtifact{}
	for _, job := range jobs {
		if latest[job.Stage+"\x00"+job.Name] != job.ID {
			continue
		}
		if _, known := stages[job.Stage]; !known {
			order = append(order, job.Stage)
		}
		stages[job.Stage] = append(stages[job.Stage], job)
		if job.Artifacts != nil && ownURL(host, job.WebURL) {
			artifacts = append(artifacts, CardArtifact{Job: job.Name, Size: job.Artifacts.Size, URL: strings.TrimSuffix(job.WebURL, "/") + "/artifacts/download"})
		}
	}
	result := []CardStage{}
	for _, name := range order {
		result = append(result, CardStage{Name: name, Status: stageStatus(stages[name]), Jobs: len(stages[name])})
	}
	return result, artifacts
}

func ownURL(host, raw string) bool {
	u, err := url.Parse(raw)
	return err == nil && u.Scheme == "https" && u.User == nil && strings.EqualFold(u.Host, host)
}

func cardPipeline(ctx context.Context, info pipelineContext) (*CardPipeline, error) {
	head := info.MR.Pipeline
	if head == nil || head.ID < 1 {
		return nil, nil
	}
	ref := head.Ref
	if ref == "" || strings.HasPrefix(ref, "refs/merge-requests/") {
		ref = info.MR.Branch
	}
	card := &CardPipeline{ID: head.ID, Status: head.Status, SHA: head.SHA, Ref: ref, UpdatedAt: head.Updated, Stages: []CardStage{}, Artifacts: []CardArtifact{}}
	if ownURL(info.TargetHost, head.URL) {
		card.WebURL = head.URL
	}
	project := endpoint(info.TargetPath)
	if head.ProjectID > 0 {
		project = projectPath(head.ProjectID)
	}
	jobs, err := getList[cardJob](ctx, project+"pipelines/"+strconv.Itoa(head.ID)+"/jobs")
	if err != nil {
		return card, err
	}
	card.Stages, card.Artifacts = cardStages(info.TargetHost, jobs)
	return card, nil
}

func ReadMergeCard(ctx context.Context, repo string, iid int) (MergeCard, error) {
	info, err := loadMergeRequest(ctx, "", repo, iid, Host(ctx))
	if err != nil {
		return MergeCard{}, err
	}
	base := endpoint(repo) + "merge_requests/" + strconv.Itoa(iid)
	card := MergeCard{Members: map[string]CardMember{}, Participants: []string{}, Estimate: info.MR.TimeStats.Estimate, Spent: info.MR.TimeStats.Spent,
		Merge: CardMerge{Status: info.MR.DetailedMergeStatus, Allowed: info.MR.User.CanMerge, AutoMerge: info.MR.AutoMerge}, Unavailable: []string{}}
	var awards []award
	var people []participant
	var members []graphMember
	failures := make([]error, 6)
	var group errgroup.Group
	group.Go(func() error { card.Me, _ = currentUser(ctx); return nil })
	group.Go(func() error { awards, failures[0] = getList[award](ctx, base+"/award_emoji"); return nil })
	group.Go(func() error { people, failures[1] = getList[participant](ctx, base+"/participants"); return nil })
	group.Go(func() error { card.Issues, failures[2] = cardIssues(ctx, repo, iid); return nil })
	group.Go(func() error { members, failures[3] = cardMembers(ctx, repo, iid); return nil })
	group.Go(func() error { card.Merge.Checks, failures[4] = mergeChecks(ctx, repo, iid); return nil })
	group.Go(func() error { card.Pipeline, failures[5] = cardPipeline(ctx, info); return nil })
	_ = group.Wait()
	if err := ctx.Err(); err != nil {
		return MergeCard{}, err
	}
	for i, name := range []string{"reactions", "participants", "issues", "members", "checks", "pipeline"} {
		if failures[i] != nil {
			card.Unavailable = append(card.Unavailable, name)
		}
	}
	card.Reactions = reactions(awards, card.Me)
	for _, user := range people {
		if user.Username != "" {
			card.Participants = append(card.Participants, user.Username)
			card.Members[user.Username] = CardMember{Name: user.Name, AvatarURL: user.AvatarURL}
		}
	}
	for _, user := range members {
		member := card.Members[user.Username]
		if user.Name != "" {
			member.Name = user.Name
		}
		if user.Interaction != nil {
			member.CanMerge = &user.Interaction.CanMerge
			member.Review = strings.ToLower(user.Interaction.ReviewState)
			if user.Interaction.Approved {
				member.Review = "approved"
			}
		}
		card.Members[user.Username] = member
	}
	if card.Issues == nil {
		card.Issues = []CardIssue{}
	}
	if card.Merge.Checks == nil {
		card.Merge.Checks = []MergeCheck{}
	}
	return card, nil
}

func ChangeReaction(ctx context.Context, repo string, iid int, action, name string) ([]Reaction, error) {
	if action != "add" && action != "remove" || !reactionName.MatchString(name) {
		return nil, errors.New("Choose a reaction")
	}
	host := Host(ctx)
	release, err := beginMRMutation(ctx, host, repo, iid, "reaction:"+name)
	if err != nil {
		return nil, err
	}
	defer release()
	if _, err := loadMergeRequest(ctx, "", repo, iid, host); err != nil {
		return nil, err
	}
	awards, me, err := changeAward(ctx, endpoint(repo)+"merge_requests/"+strconv.Itoa(iid)+"/award_emoji", action, name)
	if err != nil {
		return nil, err
	}
	return reactions(awards, me), nil
}

func changeAward(ctx context.Context, path, action, name string) ([]award, string, error) {
	me, err := currentUser(ctx)
	if err != nil {
		return nil, "", err
	}
	awards, err := getList[award](ctx, path)
	if err != nil {
		return nil, "", err
	}
	own := slices.IndexFunc(awards, func(item award) bool { return item.Name == name && item.User.Username == me })
	switch {
	case action == "add" && own < 0:
		_, err = Run(ctx, "api", "-X", "POST", path, "-f", "name="+name)
	case action == "remove" && own >= 0:
		_, err = Run(ctx, "api", "-X", "DELETE", path+"/"+strconv.FormatInt(awards[own].ID, 10))
	default:
		return awards, me, nil
	}
	if err != nil {
		return nil, "", err
	}
	awards, err = getList[award](ctx, path)
	return awards, me, err
}

func userIDs(ctx context.Context, usernames []string) ([]int64, error) {
	ids := []int64{}
	for _, username := range usernames {
		username = strings.TrimPrefix(strings.TrimSpace(username), "@")
		raw, err := Run(ctx, "api", "users?"+url.Values{"username": {username}}.Encode())
		if err != nil {
			return nil, err
		}
		var found []struct {
			ID       int64  `json:"id"`
			Username string `json:"username"`
		}
		if err := json.Unmarshal(raw, &found); err != nil {
			return nil, err
		}
		if username == "" || len(found) != 1 || !strings.EqualFold(found[0].Username, username) || found[0].ID < 1 {
			return nil, errors.New("GitLab user not found: " + username)
		}
		if !slices.Contains(ids, found[0].ID) {
			ids = append(ids, found[0].ID)
		}
	}
	return ids, nil
}

func ChangePeople(ctx context.Context, repo string, iid int, role string, usernames []string) (github.Task, error) {
	if role != "assignee" && role != "reviewer" || len(usernames) > 50 {
		return github.Task{}, errors.New("Choose people for this merge request")
	}
	host := Host(ctx)
	release, err := beginMRMutation(ctx, host, repo, iid, role)
	if err != nil {
		return github.Task{}, err
	}
	defer release()
	if _, err := loadMergeRequest(ctx, "", repo, iid, host); err != nil {
		return github.Task{}, err
	}
	ids, err := userIDs(ctx, usernames)
	if err != nil {
		return github.Task{}, err
	}
	names := make([]string, len(ids))
	for i, id := range ids {
		names[i] = strconv.FormatInt(id, 10)
	}
	value := strings.Join(names, ",")
	if value == "" {
		value = "0"
	}
	raw, err := Run(ctx, "api", "-X", "PUT", endpoint(repo)+"merge_requests/"+strconv.Itoa(iid), "-f", role+"_ids="+value)
	if err != nil {
		return github.Task{}, err
	}
	var mr mergeRequest
	if err := json.Unmarshal(raw, &mr); err != nil {
		return github.Task{}, err
	}
	if mr.IID != iid {
		return github.Task{}, errors.New("GitLab returned a different merge request")
	}
	return mr.task(repo, "!", "MR"), nil
}
