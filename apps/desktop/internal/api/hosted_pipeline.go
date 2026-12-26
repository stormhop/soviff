package api

import (
	"context"
	"errors"

	"github.com/stormhop/soviff/apps/desktop/internal/gitlab"
)

func gitlabPipelineOperation(ctx context.Context, route string, r Request, repo, host string) (any, error) {
	switch route {
	case "hosted/inbox/pipelines":
		page := r.PipelinePage
		if page < 1 {
			page = 1
		}
		if page > 100 {
			return nil, withErrorCode("invalid_argument", errors.New("Pipeline page is outside the supported range"))
		}
		return gitlab.MRPipelines(ctx, "", repo, r.Offset, page, host)
	case "hosted/inbox/pipeline/jobs":
		if r.PipelineID < 1 || r.ExpectedSHA == "" {
			return nil, withErrorCode("invalid_argument", errors.New("Select a pipeline and refresh its details"))
		}
		return gitlab.MRJobs(ctx, "", repo, r.Offset, r.PipelineID, r.ExpectedSHA, max(1, r.PipelinePage), host)
	case "hosted/inbox/pipeline/log":
		if r.PipelineID < 1 || r.JobID < 1 || r.ExpectedSHA == "" {
			return nil, withErrorCode("invalid_argument", errors.New("Select a job from a merge request pipeline"))
		}
		text, truncated, err := gitlab.MRPipelineLog(ctx, "", repo, r.Offset, r.PipelineID, r.JobID, r.ExpectedSHA, host)
		return map[string]any{"text": text, "truncated": truncated}, err
	case "hosted/inbox/pipeline/create":
		if r.ExpectedSHA == "" {
			return nil, withErrorCode("invalid_argument", errors.New("Refresh the merge request before starting a pipeline"))
		}
		return gitlab.CreateMRPipeline(ctx, "", repo, r.Offset, r.ExpectedSHA, host)
	case "hosted/inbox/pipeline/retry":
		if r.PipelineID < 1 || r.ExpectedSHA == "" {
			return nil, withErrorCode("invalid_argument", errors.New("Select a merge request pipeline to retry"))
		}
		return gitlab.RetryMRPipeline(ctx, "", repo, r.Offset, r.PipelineID, r.ExpectedSHA, host)
	default:
		return nil, errors.New("Unknown GitLab pipeline operation")
	}
}
