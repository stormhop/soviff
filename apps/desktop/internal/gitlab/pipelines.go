package gitlab

import (
	"context"
	"encoding/json"
	"errors"
	"net/url"
	"regexp"
	"strconv"
	"strings"
	"sync"
	"time"

	"github.com/stormhop/soviff/apps/desktop/internal/tracker"
)

const PipelinePageSize = 20
const PipelineJobsPageSize = 100
const PipelineLogTailLimit = 256 << 10
const maxPipelineMembershipPages = 20

var pipelineRepository = regexp.MustCompile(`^[A-Za-z0-9._-]+(?:/[A-Za-z0-9._-]+)+$`)
var mrMutationState = struct {
	sync.Mutex
	active map[string]struct{}
}{active: map[string]struct{}{}}

type Pipeline struct {
	NeedsApproval bool     `json:"needsApproval,omitempty"`
	CanApprove    bool     `json:"canApprove,omitempty"`
	ID            int64    `json:"id"`
	Name          string   `json:"name,omitempty"`
	SHA           string   `json:"sha"`
	Ref           string   `json:"ref"`
	Status        string   `json:"status"`
	WebURL        string   `json:"webUrl"`
	CreatedAt     string   `json:"createdAt"`
	UpdatedAt     string   `json:"updatedAt,omitempty"`
	Duration      *float64 `json:"duration,omitempty"`
	Source        string   `json:"source,omitempty"`
	Username      string   `json:"username,omitempty"`
	CanRetry      bool     `json:"canRetry"`
	External      bool     `json:"external"`
	projectID     int64
}

type JobStep struct {
	Name     string   `json:"name"`
	Status   string   `json:"status"`
	Duration *float64 `json:"duration,omitempty"`
}

type Job struct {
	Steps        []JobStep `json:"steps,omitempty"`
	ID           int64     `json:"id"`
	Name         string    `json:"name"`
	Stage        string    `json:"stage"`
	Status       string    `json:"status"`
	AllowFailure bool      `json:"allowFailure"`
	WebURL       string    `json:"webUrl"`
	Duration     *float64  `json:"duration,omitempty"`
	StartedAt    string    `json:"startedAt,omitempty"`
	FinishedAt   string    `json:"finishedAt,omitempty"`
}

type PipelinePage struct {
	Pipelines    []Pipeline `json:"pipelines"`
	HasMore      bool       `json:"hasMore"`
	HeadSHA      string     `json:"headSha"`
	SourceBranch string     `json:"sourceBranch"`
	Fork         bool       `json:"fork"`
	CanRun       bool       `json:"canRun"`
}

type JobPage struct {
	Jobs     []Job    `json:"jobs"`
	HasMore  bool     `json:"hasMore"`
	Pipeline Pipeline `json:"pipeline"`
}

type mergeRequest struct {
	inboxItem
	LockVersion        *int   `json:"lock_version"`
	MergeAfter         string `json:"merge_after"`
	AllowCollaboration bool   `json:"allow_collaboration"`
	RemoveSourceBranch bool   `json:"should_remove_source_branch"`
	ForceRemove        bool   `json:"force_remove_source_branch"`
	Squash             bool   `json:"squash"`
	DiscussionLocked   bool   `json:"discussion_locked"`
	DiffRefs           struct {
		Base  string `json:"base_sha"`
		Start string `json:"start_sha"`
		Head  string `json:"head_sha"`
	} `json:"diff_refs"`
	SHA                 string `json:"sha"`
	DetailedMergeStatus string `json:"detailed_merge_status"`
	SourceProjectID     int64  `json:"source_project_id"`
	TargetProjectID     int64  `json:"target_project_id"`
	AutoMerge           bool   `json:"merge_when_pipeline_succeeds"`
	TimeStats           struct {
		Estimate int64 `json:"time_estimate"`
		Spent    int64 `json:"total_time_spent"`
	} `json:"time_stats"`
	User struct {
		CanMerge bool `json:"can_merge"`
	} `json:"user"`
}

type pipelineRecord struct {
	ID        int64    `json:"id"`
	ProjectID int64    `json:"project_id"`
	SHA       string   `json:"sha"`
	Ref       string   `json:"ref"`
	Status    string   `json:"status"`
	WebURL    string   `json:"web_url"`
	CreatedAt string   `json:"created_at"`
	UpdatedAt string   `json:"updated_at"`
	Duration  *float64 `json:"duration"`
	Source    string   `json:"source"`
	User      struct {
		Username string `json:"username"`
	} `json:"user"`
}

type jobRecord struct {
	ID           int64    `json:"id"`
	Name         string   `json:"name"`
	Stage        string   `json:"stage"`
	Status       string   `json:"status"`
	AllowFailure bool     `json:"allow_failure"`
	WebURL       string   `json:"web_url"`
	Duration     *float64 `json:"duration"`
	StartedAt    string   `json:"started_at"`
	FinishedAt   string   `json:"finished_at"`
	Pipeline     struct {
		ID        int64 `json:"id"`
		ProjectID int64 `json:"project_id"`
	} `json:"pipeline"`
}

type projectRecord struct {
	ID                int64  `json:"id"`
	PathWithNamespace string `json:"path_with_namespace"`
	WebURL            string `json:"web_url"`
}

type pipelineContext struct {
	MR         mergeRequest
	ForkKnown  bool
	Fork       bool
	TargetHost string
	TargetPath string
}

func validPipelineRepo(repo string) bool {
	if !pipelineRepository.MatchString(repo) || strings.Contains(repo, "..") || strings.Contains("/"+repo+"/", "/./") {
		return false
	}
	for _, part := range strings.Split(repo, "/") {
		if part == "" || part == "." || part == ".." {
			return false
		}
	}
	return true
}

func loadMergeRequest(ctx context.Context, dir, repo string, iid int, host string) (pipelineContext, error) {
	if !validPipelineRepo(repo) || iid < 1 {
		return pipelineContext{}, errors.New("Invalid merge request")
	}
	raw, err := run(ctx, dir, "api", endpoint(repo)+"merge_requests/"+strconv.Itoa(iid))
	if err != nil {
		return pipelineContext{}, err
	}
	var mr mergeRequest
	if err = json.Unmarshal(raw, &mr); err != nil {
		return pipelineContext{}, err
	}
	if mr.IID != iid || mr.URL == "" {
		return pipelineContext{}, errors.New("Merge request is unavailable")
	}
	u, err := url.Parse(mr.URL)
	if err != nil || u.Scheme != "https" || u.User != nil || u.Host == "" {
		return pipelineContext{}, errors.New("GitLab returned an invalid merge request URL")
	}
	if host != "" && !strings.EqualFold(u.Host, host) {
		return pipelineContext{}, errors.New("Merge request belongs to a different GitLab host")
	}
	wantPath := "/" + repo + "/-/merge_requests/" + strconv.Itoa(iid)
	if strings.TrimSuffix(u.Path, "/") != wantPath {
		return pipelineContext{}, errors.New("Merge request does not match the selected repository")
	}
	known := mr.SourceProjectID > 0 && mr.TargetProjectID > 0
	fork := known && mr.SourceProjectID != mr.TargetProjectID
	return pipelineContext{MR: mr, ForkKnown: known, Fork: fork, TargetHost: strings.ToLower(u.Host), TargetPath: repo}, nil
}

func pipelinePath(repo string, iid int, page, perPage int) string {
	return endpoint(repo) + "merge_requests/" + strconv.Itoa(iid) + "/pipelines?per_page=" + strconv.Itoa(perPage) + "&page=" + strconv.Itoa(page)
}

func projectPath(id int64) string {
	return "projects/" + strconv.FormatInt(id, 10) + "/"
}

func mapPipeline(ctx pipelineContext, raw pipelineRecord) Pipeline {
	projectID := raw.ProjectID
	external := (ctx.Fork && projectID == 0) || (projectID > 0 && projectID != ctx.MR.TargetProjectID)
	project := ctx.TargetPath
	if external {
		project = ""
	}
	if raw.WebURL == "" && !external {
		raw.WebURL = resourceWebURL(ctx.TargetHost, project, "pipelines", raw.ID)
	} else if raw.WebURL != "" && validateProjectResourceURL(raw.WebURL, ctx.TargetHost, project, "pipelines", raw.ID) != nil {
		raw.WebURL = ""
	}
	return Pipeline{
		ID: raw.ID, SHA: raw.SHA, Ref: raw.Ref, Status: raw.Status, WebURL: raw.WebURL,
		CreatedAt: raw.CreatedAt, UpdatedAt: raw.UpdatedAt, Duration: raw.Duration, Source: raw.Source,
		Username: raw.User.Username, CanRetry: pipelineCanRetry(ctx, projectID, raw.Status), External: external, projectID: projectID,
	}
}

func pipelineCanRetry(c pipelineContext, projectID int64, status string) bool {
	if status != "failed" && status != "canceled" || !c.ForkKnown {
		return false
	}
	if c.Fork {
		return projectID > 0 && projectID == c.MR.SourceProjectID
	}
	return projectID == 0 || projectID == c.MR.TargetProjectID
}

func isMergeRequestPipeline(record pipelineRecord, iid int) bool {
	if !strings.HasPrefix(record.Ref, "refs/merge-requests/") {
		return record.Source == "merge_request_event" || record.Source == "merge_train"
	}
	base := "refs/merge-requests/" + strconv.Itoa(iid) + "/"
	suffix, ok := strings.CutPrefix(record.Ref, base)
	return ok && (suffix == "head" || suffix == "merge" || suffix == "train")
}

func beginMRMutation(ctx context.Context, host, repo string, iid int, action string) (func(), error) {
	if !validPipelineRepo(repo) || iid < 1 {
		return nil, errors.New("Invalid merge request")
	}
	key := tracker.Hosted(ctx).ID + "\x00" + host + "\x00" + repo + "\x00" + strconv.Itoa(iid) + "\x00" + action
	mrMutationState.Lock()
	if _, ok := mrMutationState.active[key]; ok {
		mrMutationState.Unlock()
		return nil, errors.New("This action is already in progress for the merge request")
	}
	mrMutationState.active[key] = struct{}{}
	mrMutationState.Unlock()
	return func() {
		mrMutationState.Lock()
		delete(mrMutationState.active, key)
		mrMutationState.Unlock()
	}, nil
}

func listPipelineRecords(ctx context.Context, dir, repo string, iid, page, perPage int) ([]pipelineRecord, error) {
	if page < 1 || perPage < 1 || perPage > 100 {
		return nil, errors.New("Invalid pipeline page")
	}
	raw, err := run(ctx, dir, "api", pipelinePath(repo, iid, page, perPage))
	if err != nil {
		return nil, err
	}
	var records []pipelineRecord
	if err = json.Unmarshal(raw, &records); err != nil {
		return nil, err
	}
	return records, nil
}

func MRPipelines(ctx context.Context, dir, repo string, iid, page int, host string) (PipelinePage, error) {
	if page < 1 {
		page = 1
	}
	if page > 100 {
		return PipelinePage{}, errors.New("Invalid pipeline page")
	}
	c, err := loadMergeRequest(ctx, dir, repo, iid, host)
	if err != nil {
		return PipelinePage{}, err
	}
	rows, err := listPipelineRecords(ctx, dir, repo, iid, page, PipelinePageSize)
	if err != nil {
		return PipelinePage{}, err
	}
	hasMore := len(rows) == PipelinePageSize && page < 100
	pipelines := make([]Pipeline, 0, len(rows))
	for _, row := range rows {
		if row.ID > 0 && row.SHA != "" {
			pipelines = append(pipelines, mapPipeline(c, row))
		}
	}
	return PipelinePage{Pipelines: pipelines, HasMore: hasMore, HeadSHA: c.MR.SHA, SourceBranch: c.MR.Branch, Fork: c.Fork, CanRun: c.MR.State == "opened" && c.MR.SHA != "" && c.ForkKnown && !c.Fork}, nil
}

func resourceWebURL(host, repo, resource string, id int64) string {
	if host == "" || !validPipelineRepo(repo) || id < 1 {
		return ""
	}
	return "https://" + host + "/" + repo + "/-/" + resource + "/" + strconv.FormatInt(id, 10)
}

func findMRPipeline(ctx context.Context, dir, repo string, c pipelineContext, pipelineID int64) (Pipeline, error) {
	if pipelineID < 1 {
		return Pipeline{}, errors.New("Invalid pipeline")
	}
	for page := 1; page <= maxPipelineMembershipPages; page++ {
		rows, err := listPipelineRecords(ctx, dir, repo, c.MR.IID, page, 100)
		if err != nil {
			return Pipeline{}, err
		}
		for _, row := range rows {
			if row.ID != pipelineID {
				continue
			}
			if row.SHA == "" {
				return Pipeline{}, errors.New("GitLab returned a pipeline without a SHA")
			}
			return mapPipeline(c, row), nil
		}
		if len(rows) < 100 {
			return Pipeline{}, errors.New("Pipeline does not belong to this merge request")
		}
	}
	return Pipeline{}, errors.New("Pipeline is outside the supported merge request history")
}

func pipelineProject(ctx context.Context, dir string, c pipelineContext, p Pipeline) (string, error) {
	if !c.ForkKnown {
		return "", errors.New("Cannot verify the merge request project")
	}
	if !c.Fork {
		if p.projectID > 0 && p.projectID != c.MR.TargetProjectID {
			return "", errors.New("Pipeline belongs to a different project")
		}
		return c.TargetPath, nil
	}
	if p.projectID == c.MR.TargetProjectID {
		return "", errors.New("Parent-project pipelines for fork merge requests are disabled")
	}
	if p.projectID != c.MR.SourceProjectID || p.projectID < 1 {
		return "", errors.New("Cannot verify the fork pipeline project")
	}
	raw, err := run(ctx, dir, "api", projectPath(p.projectID))
	if err != nil {
		return "", err
	}
	var project projectRecord
	if err = json.Unmarshal(raw, &project); err != nil {
		return "", err
	}
	if project.ID != p.projectID || !validPipelineRepo(project.PathWithNamespace) {
		return "", errors.New("Cannot verify the fork project")
	}
	u, err := url.Parse(project.WebURL)
	if err != nil || u.Scheme != "https" || !strings.EqualFold(u.Host, c.TargetHost) || strings.TrimSuffix(u.Path, "/") != "/"+project.PathWithNamespace {
		return "", errors.New("Fork project belongs to a different GitLab host")
	}
	return project.PathWithNamespace, nil
}

func getPipeline(ctx context.Context, dir, repo string, id int64) (pipelineRecord, error) {
	if id < 1 || !validPipelineRepo(repo) {
		return pipelineRecord{}, errors.New("Invalid pipeline")
	}
	raw, err := run(ctx, dir, "api", endpoint(repo)+"pipelines/"+strconv.FormatInt(id, 10))
	if err != nil {
		return pipelineRecord{}, err
	}
	var record pipelineRecord
	if err = json.Unmarshal(raw, &record); err != nil {
		return pipelineRecord{}, err
	}
	if record.ID != id {
		return pipelineRecord{}, errors.New("GitLab returned a different pipeline")
	}
	return record, nil
}

func verifyPipeline(ctx context.Context, dir, repo string, c pipelineContext, id int64, expectedSHA string) (Pipeline, string, error) {
	selected, err := findMRPipeline(ctx, dir, repo, c, id)
	if err != nil {
		return Pipeline{}, "", err
	}
	if expectedSHA == "" || selected.SHA != expectedSHA {
		return Pipeline{}, "", errors.New("Pipeline changed. Refresh the merge request and try again.")
	}
	path, err := pipelineProject(ctx, dir, c, selected)
	if err != nil {
		return Pipeline{}, "", err
	}
	detail, err := getPipeline(ctx, dir, path, id)
	if err != nil {
		return Pipeline{}, "", err
	}
	expectedProjectID := c.MR.TargetProjectID
	if c.Fork && selected.projectID == c.MR.SourceProjectID {
		expectedProjectID = c.MR.SourceProjectID
	}
	if detail.SHA != expectedSHA || detail.ID != id || detail.ProjectID > 0 && detail.ProjectID != expectedProjectID {
		return Pipeline{}, "", errors.New("Pipeline changed. Refresh the merge request and try again.")
	}
	if detail.WebURL != "" {
		if err = validateProjectResourceURL(detail.WebURL, c.TargetHost, path, "pipelines", id); err != nil {
			return Pipeline{}, "", err
		}
		selected.WebURL = detail.WebURL
	}
	selected.Source = detail.Source
	selected.Status = detail.Status
	selected.UpdatedAt = detail.UpdatedAt
	selected.Duration = detail.Duration
	selected.Username = detail.User.Username
	if detail.ProjectID > 0 {
		selected.projectID = detail.ProjectID
	}
	selected.CanRetry = pipelineCanRetry(c, selected.projectID, detail.Status)
	return selected, path, nil
}

func validateProjectResourceURL(raw, host, repo, resource string, id int64) error {
	u, err := url.Parse(raw)
	if err != nil || u.Scheme != "https" || u.User != nil || u.Host == "" || !strings.EqualFold(u.Host, host) {
		return errors.New("GitLab returned a URL for a different host")
	}
	path := strings.TrimSuffix(u.Path, "/")
	prefix, found := strings.CutSuffix(path, "/"+resource+"/"+strconv.FormatInt(id, 10))
	project := strings.TrimSuffix(strings.TrimPrefix(prefix, "/"), "/-")
	if !found || !validPipelineRepo(project) {
		return errors.New("GitLab returned an invalid resource URL")
	}
	if repo != "" && project != repo {
		return errors.New("GitLab returned a resource from a different project")
	}
	return nil
}

func MRJobs(ctx context.Context, dir, repo string, iid int, pipelineID int64, expectedSHA string, page int, host string) (JobPage, error) {
	if page < 1 {
		page = 1
	}
	c, err := loadMergeRequest(ctx, dir, repo, iid, host)
	if err != nil {
		return JobPage{}, err
	}
	pipeline, path, err := verifyPipeline(ctx, dir, repo, c, pipelineID, expectedSHA)
	if err != nil {
		return JobPage{}, err
	}
	if page > 100 {
		return JobPage{}, errors.New("Invalid job page")
	}
	query := endpoint(path) + "pipelines/" + strconv.FormatInt(pipelineID, 10) + "/jobs?include_retried=true&per_page=" + strconv.Itoa(PipelineJobsPageSize) + "&page=" + strconv.Itoa(page)
	raw, err := run(ctx, dir, "api", query)
	if err != nil {
		return JobPage{}, err
	}
	var records []jobRecord
	if err = json.Unmarshal(raw, &records); err != nil {
		return JobPage{}, err
	}
	hasMore := len(records) == PipelineJobsPageSize && page < 100
	jobs := make([]Job, 0, len(records))
	for _, record := range records {
		if record.ID < 1 {
			continue
		}
		if record.WebURL == "" {
			record.WebURL = resourceWebURL(c.TargetHost, path, "jobs", record.ID)
		} else if validateProjectResourceURL(record.WebURL, c.TargetHost, path, "jobs", record.ID) != nil {
			return JobPage{}, errors.New("GitLab returned an invalid job URL")
		}
		jobs = append(jobs, Job{ID: record.ID, Name: record.Name, Stage: record.Stage, Status: record.Status, AllowFailure: record.AllowFailure, WebURL: record.WebURL, Duration: record.Duration, StartedAt: record.StartedAt, FinishedAt: record.FinishedAt})
	}
	return JobPage{Jobs: jobs, HasMore: hasMore, Pipeline: pipeline}, nil
}

func MRPipelineLog(ctx context.Context, dir, repo string, iid int, pipelineID, jobID int64, expectedSHA, host string) (string, bool, error) {
	if jobID < 1 {
		return "", false, errors.New("Invalid job")
	}
	c, err := loadMergeRequest(ctx, dir, repo, iid, host)
	if err != nil {
		return "", false, err
	}
	pipeline, path, err := verifyPipeline(ctx, dir, repo, c, pipelineID, expectedSHA)
	if err != nil {
		return "", false, err
	}
	raw, err := run(ctx, dir, "api", endpoint(path)+"jobs/"+strconv.FormatInt(jobID, 10))
	if err != nil {
		return "", false, err
	}
	var job jobRecord
	if err = json.Unmarshal(raw, &job); err != nil {
		return "", false, err
	}
	if job.ID != jobID || job.Pipeline.ID != pipelineID || pipeline.projectID > 0 && job.Pipeline.ProjectID > 0 && job.Pipeline.ProjectID != pipeline.projectID {
		return "", false, errors.New("Job does not belong to the selected merge request pipeline")
	}
	if job.WebURL != "" && validateProjectResourceURL(job.WebURL, c.TargetHost, path, "jobs", job.ID) != nil {
		return "", false, errors.New("GitLab returned an invalid job URL")
	}
	if account := tracker.Hosted(ctx); account.ID != "" {
		data, truncated, err := account.RequestTail(ctx, endpoint(path)+"jobs/"+strconv.FormatInt(jobID, 10)+"/trace", PipelineLogTailLimit)
		return string(data), truncated, err
	}
	data, truncated, err := runTail(ctx, dir, "api", endpoint(path)+"jobs/"+strconv.FormatInt(jobID, 10)+"/trace")
	return string(data), truncated, err
}

func CreateMRPipeline(ctx context.Context, dir, repo string, iid int, expectedSHA, host string) (Pipeline, error) {
	release, err := beginMRMutation(ctx, host, repo, iid, "create")
	if err != nil {
		return Pipeline{}, err
	}
	defer release()
	c, err := loadMergeRequest(ctx, dir, repo, iid, host)
	if err != nil {
		return Pipeline{}, err
	}
	if c.MR.State != "opened" || !c.ForkKnown || c.Fork {
		return Pipeline{}, errors.New("A new pipeline can only run for an open merge request in its own project")
	}
	if expectedSHA == "" || c.MR.SHA != expectedSHA {
		return Pipeline{}, errors.New("Merge request changed. Refresh before starting a pipeline.")
	}
	raw, err := run(ctx, dir, "api", "-X", "POST", endpoint(repo)+"merge_requests/"+strconv.Itoa(iid)+"/pipelines")
	if err != nil {
		return Pipeline{}, err
	}
	var record pipelineRecord
	if err = json.Unmarshal(raw, &record); err != nil {
		return Pipeline{}, err
	}
	if record.ID < 1 || record.SHA == "" {
		return Pipeline{}, errors.New("GitLab returned an incomplete pipeline")
	}
	if !isMergeRequestPipeline(record, iid) {
		return Pipeline{}, errors.New("GitLab returned a pipeline that is not for this merge request")
	}
	if record.ProjectID > 0 && record.ProjectID != c.MR.TargetProjectID {
		return Pipeline{}, errors.New("GitLab started the pipeline in an unexpected project")
	}
	if record.WebURL != "" {
		if err = validateProjectResourceURL(record.WebURL, c.TargetHost, repo, "pipelines", record.ID); err != nil {
			return Pipeline{}, err
		}
	}
	latest, err := loadMergeRequest(ctx, dir, repo, iid, host)
	if err != nil {
		return mapPipeline(c, record), errors.New("Pipeline may have started. Refresh its history before taking another action.")
	}
	if latest.MR.SHA != expectedSHA {
		return mapPipeline(c, record), errors.New("The merge request changed during startup. Check the pipeline history before trying again.")
	}
	return mapPipeline(c, record), nil
}

func RetryMRPipeline(ctx context.Context, dir, repo string, iid int, pipelineID int64, expectedSHA, host string) (Pipeline, error) {
	release, err := beginMRMutation(ctx, host, repo, iid, "retry")
	if err != nil {
		return Pipeline{}, err
	}
	defer release()
	c, err := loadMergeRequest(ctx, dir, repo, iid, host)
	if err != nil {
		return Pipeline{}, err
	}
	selected, path, err := verifyPipeline(ctx, dir, repo, c, pipelineID, expectedSHA)
	if err != nil {
		return Pipeline{}, err
	}
	if !selected.CanRetry {
		return Pipeline{}, errors.New("Only failed or canceled pipelines in a verified project can be retried")
	}
	raw, err := run(ctx, dir, "api", "-X", "POST", endpoint(path)+"pipelines/"+strconv.FormatInt(pipelineID, 10)+"/retry")
	if err != nil {
		return Pipeline{}, err
	}
	var record pipelineRecord
	if err = json.Unmarshal(raw, &record); err != nil {
		return Pipeline{}, err
	}
	if record.ID != pipelineID || record.SHA != expectedSHA {
		return Pipeline{}, errors.New("GitLab returned a different pipeline after retry")
	}
	if record.WebURL != "" {
		if err = validateProjectResourceURL(record.WebURL, c.TargetHost, path, "pipelines", record.ID); err != nil {
			return Pipeline{}, err
		}
	}
	return mapPipeline(c, record), nil
}

func runTail(ctx context.Context, dir string, args ...string) ([]byte, bool, error) {
	ctx, cancel := context.WithTimeout(ctx, 20*time.Second)
	defer cancel()
	cmd := glabCommand(ctx, dir, args...)
	stdout := tracker.NewLogTail(PipelineLogTailLimit)
	stderr := tracker.NewLogTail(4096)
	cmd.Stdout = stdout
	cmd.Stderr = stderr
	err := cmd.Run()
	if err != nil && ctx.Err() != nil {
		return nil, stdout.Truncated(), ctx.Err()
	}
	if err != nil && len(stderr.Bytes()) > 0 {
		return nil, stdout.Truncated(), errors.New(strings.TrimSpace(string(stderr.Bytes())))
	}
	return stdout.Bytes(), stdout.Truncated(), err
}
