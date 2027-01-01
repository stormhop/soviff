package api

import (
	"context"
	"encoding/json"
	"errors"
	"github.com/stormhop/soviff/apps/desktop/internal/github"
	"github.com/stormhop/soviff/apps/desktop/internal/gitlab"
	"github.com/stormhop/soviff/apps/desktop/internal/model"
	"github.com/stormhop/soviff/apps/desktop/internal/pty"
	"github.com/stormhop/soviff/apps/desktop/internal/store"
	"github.com/stormhop/soviff/apps/desktop/internal/tracker"
	"io"
	"net/http"
	"net/url"
	"os/exec"
	"runtime"
	"strings"
	"sync"
	"sync/atomic"
)

type API struct {
	RemotePanel         http.HandlerFunc
	clientErrors        clientErrors
	navigationMu        sync.Mutex
	lastNavigation      int64
	gitlabClient        gitlab.Client
	githubClient        github.Client
	focusedWorkspace    atomic.Value
	focusedChat         atomic.Value
	eventFailures       atomic.Value
	DeliverActivity     func(store.Activity, AppSettings) error
	Badge               func(int)
	PopTasks            func(provider, view string)
	OpenActivityTarget  func(store.Activity)
	terminals           pty.Client
	termWS              terminalWSState
	editorWrite         sync.Mutex
	agentSessionImport  sync.Mutex
	skillInstall        skillInstall
	settingsMu          sync.Mutex
	reviewReads         reviewReadCache
	eventClients        sync.Map
	eventTransport      eventTransport
	NativeEvents        bool
	Store               *Store
	Harness             *Harness
	Watcher             *RepoWatchHub
	Pick                func() (string, error)
	Copy                func(string) error
	Export              func(string, io.Reader) (bool, error)
	SyncMenu            func([]MenuCommand, string)
	Initial             string
	SignIn              func(context.Context, string, []string) error
	NotifyAuthorization func() (bool, error)
	RestartApp          func() error
	WindowAction        func(string) error
	OpenExternalURL     func(string) error
	indexUndos          sync.Map
	gitWrites           sync.Map
	iconAttempts        sync.Map
	iconClient          *http.Client
	watcherOnce         sync.Once

	NotificationPermission   func(context.Context) (string, error)
	OpenNotificationSettings func() error
}

func (a *API) rememberProject(repo string, navigation int64) error {
	a.navigationMu.Lock()
	defer a.navigationMu.Unlock()
	if navigation > 0 && navigation < a.lastNavigation {
		return nil
	}
	if err := a.Store.Remember(repo); err != nil {
		return err
	}
	if navigation > 0 {
		a.lastNavigation = navigation
	}
	return nil
}

const maxWatchedRepositories = 32

type Request struct {
	Members      []taskMember `json:"members"`
	BranchAction string       `json:"branchAction"`
	taskFolder   string
	taskLabel    string
	Refresh      bool `json:"refresh"`

	Projectless   bool     `json:"projectless"`
	TrustScratch  bool     `json:"trustScratch"`
	SpaceID       string   `json:"spaceId"`
	Username      string   `json:"username"`
	ProjectIDs    []string `json:"projectIds"`
	WorktreePaths []string `json:"worktreePaths"`
	Navigation    int64    `json:"navigation"`
	TeamID        string   `json:"teamId"`
	ReplacementID string   `json:"replacementId"`
	TeamVersion   int      `json:"teamVersion"`
	Encoding      string   `json:"encoding"`

	ImportIntoCurrent bool                 `json:"importIntoCurrent"`
	Days              int                  `json:"days"`
	FileSearch        fileSearchOptions    `json:"fileSearch"`
	Paths             []string             `json:"paths"`
	ForceRemoval      bool                 `json:"forceRemoval"`
	WithChildren      bool                 `json:"withChildren"`
	SkipHook          bool                 `json:"skipHook"`
	SkipUntrusted     bool                 `json:"skipUntrustedArchive"`
	ArchiveHashes     []string             `json:"archiveHashes"`
	TrustArchive      bool                 `json:"trustArchive"`
	Draft             bool                 `json:"draft"`
	Account           tracker.Account      `json:"account"`
	Jira              json.RawMessage      `json:"jira"`
	Issue             *model.LinkedIssue   `json:"issue"`
	NewIssue          github.NewIssue      `json:"newIssue"`
	NewReview         github.NewReview     `json:"newReview"`
	CommitSHA         string               `json:"commitSha"`
	Comment           store.DiffComment    `json:"comment"`
	QuickCommand      store.QuickCommand   `json:"quickCommand"`
	CommitTemplate    store.CommitTemplate `json:"commitTemplate"`
	ExpectedMtime     string               `json:"expectedMtime"`
	ExpectedHash      string               `json:"expectedHash"`
	ExpectedSpaces    []model.Space        `json:"expectedSpaces"`
	Content           string               `json:"content"`
	EntityID          string               `json:"entityId"`
	Offset            int                  `json:"offset"`
	PipelineID        int64                `json:"pipelineId"`
	JobID             int64                `json:"jobId"`
	ExpectedSHA       string               `json:"expectedSha"`
	FullDiscussion    bool                 `json:"fullDiscussion"`
	CommitPage        int                  `json:"commitPage"`
	ReviewLine        int                  `json:"reviewLine"`
	MergeEdit         gitlab.MergeEdit     `json:"mergeEdit"`
	MergeOptions      gitlab.MergeOptions  `json:"mergeOptions"`
	Position          gitlab.LinePosition  `json:"position"`
	PipelinePage      int                  `json:"pipelinePage"`
	LabelPage         int                  `json:"labelPage"`
	LabelChanges      gitlab.LabelChanges  `json:"labelChanges"`
	Dir               string               `json:"dir"`
	Layout            json.RawMessage      `json:"layout"`
	KnownTabIDs       []string             `json:"knownTabIds"`
	Name              string               `json:"name"`
	Source            struct {
		Kind  string `json:"kind"`
		Value string `json:"value"`
	} `json:"source"`
	Anchor             string                    `json:"anchor"`
	Versions           map[string]string         `json:"versions"`
	BaseRef            string                    `json:"baseRef"`
	BranchName         string                    `json:"branchName"`
	SparsePresetID     string                    `json:"sparsePresetId"`
	ParentID           string                    `json:"parentId"`
	Note               string                    `json:"note"`
	RunSetup           string                    `json:"runSetup"`
	Always             bool                      `json:"always"`
	Search             string                    `json:"query"`
	IncludeCounts      bool                      `json:"includeCounts"`
	IssueFilter        github.IssueFilter        `json:"issueFilter"`
	MergeRequestFilter gitlab.MergeRequestFilter `json:"mergeRequestFilter"`

	WorkspaceID string                     `json:"workspaceId"`
	ProjectID   string                     `json:"projectId"`
	IDs         []string                   `json:"ids"`
	Repos       []string                   `json:"repos"`
	CopyLink    bool                       `json:"copyLink"`
	AuthMethod  string                     `json:"authMethod"`
	AuthConfig  *AntigravityChatAuthConfig `json:"config,omitempty"`
	Undoable    bool                       `json:"undoable"`
	ReadSeq     uint64                     `json:"readSeq"`
	Query
	GitAction
	LineEdit
	Agent                 AgentRequest           `json:"agent"`
	Notes                 Notes                  `json:"notes"`
	Text                  string                 `json:"text"`
	ID                    string                 `json:"id"`
	UsageReset            codexUsageReset        `json:"usageReset"`
	Title                 string                 `json:"title"`
	Provider              string                 `json:"provider"`
	Model                 *string                `json:"model"`
	Isolated              bool                   `json:"isolated"`
	Action                string                 `json:"action"`
	TargetBranch          string                 `json:"targetBranch"`
	TargetHead            string                 `json:"targetHead"`
	LossToken             string                 `json:"lossToken"`
	ConfirmWorktreeDelete bool                   `json:"confirmWorktreeDelete"`
	Prompt                string                 `json:"prompt"`
	Delivery              string                 `json:"delivery"`
	Attachments           []Attachment           `json:"attachments"`
	InlineImages          bool                   `json:"inlineImages"`
	Settings              TurnSettings           `json:"settings"`
	HandoffContext        string                 `json:"handoffContext"`
	IncludeArchived       bool                   `json:"includeArchived"`
	Decision              string                 `json:"decision"`
	Feedback              string                 `json:"feedback"`
	Answers               []model.QuestionAnswer `json:"answers"`
	ThreadID              string                 `json:"threadId"`
	TurnID                string                 `json:"turnId"`
	ItemID                string                 `json:"itemId"`
	AfterItemID           string                 `json:"afterItemId"`
	LatestTurnID          string                 `json:"latestTurnId"`
	UndoToken             string                 `json:"undoToken"`
	Patch                 json.RawMessage        `json:"patch"`
	Language              string                 `json:"language"`
	Menu                  []MenuCommand          `json:"menu"`
	Update                model.UpdateInfo       `json:"update"`
	URL                   string                 `json:"url"`
}

func (a *API) watchHub() *RepoWatchHub {
	a.watcherOnce.Do(func() {
		if a.Watcher == nil {
			a.Watcher = NewRepoWatchHub()
		}
	})
	return a.Watcher
}

func (a *API) Close() {
	a.eventTransport.close()
	a.closeTerminalWS()
	a.skillInstall.mu.Lock()
	a.skillInstall.clear()
	a.skillInstall.mu.Unlock()
	if a.Watcher != nil {
		a.Watcher.Close()
	}
}

func (a *API) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	defer recoverRequest(w, r)
	route := strings.TrimPrefix(r.URL.Path, "/api/")
	if r.Method == "GET" && route == "events" {
		a.handleEventsSSE(w, r)
		return
	}
	w.Header().Set("Content-Type", "application/json")
	w.Header().Set("Cache-Control", "no-store")
	if origin := r.Header.Get("Origin"); origin != "" {
		u, e := url.Parse(origin)
		if e != nil || u.Host != r.Host {
			http.Error(w, "Origin rejected", 403)
			return
		}
	}
	if route == "fs/sound" {
		w.Header().Del("Content-Type")
		a.notificationSound(w, r)
		return
	}
	if route == "gitlab/image" && r.Method == http.MethodGet {
		a.serveGitLabImage(w, r)
		return
	}
	if route == "jira/avatar" && r.Method == "GET" {
		w.Header().Del("Content-Type")
		serveJiraAvatar(w, r)
		return
	}
	if route == "jira/attachment" && r.Method == "GET" {
		w.Header().Del("Content-Type")
		serveJiraAttachment(w, r)
		return
	}
	if route == "fs/raw" && (r.Method == "GET" || r.Method == "HEAD") {
		w.Header().Del("Content-Type")
		a.serveWorkspaceFile(w, r)
		return
	}
	if route == "fs/chat-video" && (r.Method == "GET" || r.Method == "HEAD") {
		w.Header().Del("Content-Type")
		a.serveChatVideo(w, r)
		return
	}
	if route == "terminal/image" && r.Method == "POST" && r.Header.Get("Content-Type") == "application/octet-stream" {
		b, err := io.ReadAll(http.MaxBytesReader(w, r.Body, 20<<20))
		var path string
		if err == nil {
			path, err = terminalImage(b)
		}
		if err != nil {
			w.WriteHeader(400)
			json.NewEncoder(w).Encode(map[string]string{"error": err.Error()})
		} else {
			json.NewEncoder(w).Encode(path)
		}
		return
	}
	if route == "chat/attachment" && r.Method == "POST" && r.Header.Get("Content-Type") == "application/octet-stream" {
		attachment, err := a.chatAttachmentUpload(w, r)
		if err != nil {
			w.WriteHeader(400)
			_ = json.NewEncoder(w).Encode(map[string]string{"error": err.Error()})
		} else {
			_ = json.NewEncoder(w).Encode(attachment)
		}
		return
	}
	if strings.HasPrefix(route, "pty/") {
		a.terminalHTTP(w, r, strings.TrimPrefix(route, "pty/"))
		return
	}
	if route == "fs/import" && r.Method == "POST" && r.Header.Get("Content-Type") == "application/octet-stream" {
		if e := a.importFile(r); e != nil {
			w.WriteHeader(400)
			_ = json.NewEncoder(w).Encode(map[string]string{"error": e.Error()})
		} else {
			_ = json.NewEncoder(w).Encode(true)
		}
		return
	}
	if r.Method != "POST" || r.Header.Get("Content-Type") != "application/json" {
		http.Error(w, "JSON POST required", 405)
		return
	}
	if route == "remote/panel" {
		if a.RemotePanel == nil {
			json.NewEncoder(w).Encode(nil)
		} else {
			a.RemotePanel(w, r)
		}
		return
	}
	var req Request
	limit := int64(2 << 20)
	if route == "fs/write" {
		limit = 384 << 20
	} else if route == "fs/chat-save" {
		limit = 96 << 20
	} else if route == "thread/send" || route == "queue/update" || route == "task/create" {
		limit = 20 << 20
	}
	var activityPage store.ActivityPageRequest
	var payload any = &req
	if route == "activity/page" {
		payload = &activityPage
	}
	if e := json.NewDecoder(http.MaxBytesReader(w, r.Body, limit)).Decode(payload); e != nil {
		http.Error(w, "Invalid request", 400)
		return
	}
	var result any
	var err error
	switch route {
	case "events/transport":
		if !a.NativeEvents {
			err = errors.New("Native event transport unavailable")
		} else {
			result, err = a.eventURL(r.Header.Get("Origin"))
		}
	case "window/action":
		if a.WindowAction == nil {
			err = errors.New("Native window controls unavailable")
		} else {
			err = a.WindowAction(req.Action)
			result = err == nil
		}
	case "app/info":
		result = model.AppInfo{
			Version:     AppVersion(),
			OS:          runtime.GOOS,
			Arch:        runtime.GOARCH,
			Packaged:    runningAsPackagedApp(),
			CustomFrame: a.WindowAction != nil,
		}
	case "app/log-error":
		a.clientErrors.record(req.Text)
		result = true
	case "app/update/check":
		result = a.checkAppUpdate(r.Context())
	case "app/update/apply":
		result = map[string]string{"error": a.applyAppUpdate(r.Context(), req.Update)}
	case "app/open-url":
		parsed, parseErr := url.Parse(strings.TrimSpace(req.URL))
		if parseErr != nil || (parsed.Scheme != "https" && parsed.Scheme != "http") {
			err = errors.New("Invalid URL")
		} else if a.OpenExternalURL == nil {
			result = map[string]bool{"opened": false}
		} else if err = a.OpenExternalURL(parsed.String()); err == nil {
			result = map[string]bool{"opened": true}
		}
	case "app/restart":
		if a.RestartApp == nil {
			result = map[string]bool{"restarted": false}
		} else if err = a.RestartApp(); err == nil {
			result = map[string]bool{"restarted": true}
		}
	case "orchestration/team-clarify", "orchestration/team-replace", "orchestration/team-stats", "orchestration/team-action", "orchestration/team-stop", "orchestration/workers", "orchestration/queue", "orchestration/worker-index", "jira-skill/coverage", "jira-skill/install", "github-skill/coverage", "github-skill/install", "gitlab-skill/coverage", "gitlab-skill/install", "orchestration/coverage", "orchestration/install", "orchestration/worker-stop", "orchestration/worker-release", "orchestration/worker-keep-open", "orchestration/worker-clear-failed", "orchestration/worker-approve":
		result, err = a.Harness.orchestrationUI(route, req)
	case "integrations/accounts":
		result, err = a.hostedAccountsRoute(r.Context(), req)
	case "integrations/project-hosts", "integrations/events-status", "integrations/disconnect", "integrations/status", "integrations/cli-status", "integrations/cli-login", "integrations/jira/status", "integrations/jira/connect", "integrations/jira/test", "integrations/jira/disconnect":
		result, err = a.integrationsRoute(r.Context(), route, req)
	case "jira/board/config", "jira/board/issues", "jira/board/totals", "jira/board/times", "jira/myself", "jira/pick", "jira/worklogs", "jira/issue-worklogs", "jira/worklog/save", "jira/worklog/delete", "jira/chat-time", "jira/boards", "jira/sprints", "jira/rank", "jira/edit-fields", "jira/preview", "jira/projects", "jira/filters", "jira/issues", "jira/issue", "jira/create", "jira/update", "jira/transitions", "jira/comments", "jira/comment/add", "jira/priorities", "jira/users", "jira/issue-types", "jira/create-fields", "jira/create-projects", "jira/status-order":
		result, err = a.jiraRoute(r.Context(), route, req)
		if tracker.Unauthorized(err) {
			err = withErrorCode("unauthorized", err)
		}
	case "hosted/inbox/users", "hosted/inbox/card", "hosted/inbox/reaction", "hosted/inbox/people", "hosted/inbox/approval", "hosted/inbox/labels", "hosted/inbox/labels/update", "hosted/inbox/pipelines", "hosted/inbox/pipeline/jobs", "hosted/inbox/pipeline/log", "hosted/inbox/pipeline/create", "hosted/inbox/pipeline/retry":
		result, err = a.hostedRoute(r.Context(), route, req)
	case "hosted/inbox/edit", "hosted/inbox/inline", "hosted/inbox/issue", "hosted/inbox/commits", "hosted/inbox/file", "hosted/inbox/diff", "hosted/inbox/merge", "hosted/inbox/pull", "hosted/inbox/pipeline/approve", "hosted/inbox/issue/comment", "hosted/inbox/issue/discussion", "hosted/inbox/issue/react", "hosted/inbox/issue/form", "hosted/inbox/issue/create", "hosted/inbox/review/form", "hosted/inbox/review/compare":
		result, err = a.hostedRoute(r.Context(), route, req)
	case "hosted/inbox/issues", "hosted/inbox/options", "hosted/inbox", "hosted/inbox/detail", "hosted/inbox/thread", "hosted/link", "hosted/source", "hosted/tasks", "hosted/reviews", "hosted/create-pr", "hosted/budget", "hosted/thread", "hosted/log", "hosted/generate":
		if req.ProjectID == "Jira" {
			result, err = trackerRoute(r.Context(), route, req)
		} else {
			result, err = a.hostedRoute(r.Context(), route, req)
		}
	case "activity/unread":
		result, err = a.Harness.DB().UnreadActivity()
	case "activity/list":
		result, err = a.Harness.DB().Activities()
	case "activity/summary":
		result, err = a.Harness.DB().ActivitySummary()
	case "activity/service":
		result, err = a.Harness.DB().ServiceActivity(req.ID)
	case "activity/page":
		result, err = a.Harness.DB().ActivityPage(activityPage)
	case "activity/related":
		result, err = a.Harness.DB().ActivityRelated(req.ID)
	case "activity/change":
		err = a.Harness.DB().ChangeActivityVersioned(req.Action, req.IDs, req.WorkspaceID, req.Versions, req.Anchor)
		result = err == nil
	case "dashboard/list":
		result, err = a.Harness.DB().DashboardAgents()
	case "window/open-target":
		if a.OpenActivityTarget != nil {
			a.OpenActivityTarget(store.Activity{WorkspaceID: req.WorkspaceID, TabID: req.ID, ThreadID: req.ThreadID})
			result = true
		} else {
			result = false
		}
	case "notifications/system-sounds":
		result = systemSounds()
	case "window/tasks":
		if a.PopTasks != nil {
			a.PopTasks(req.Provider, req.Action)
			result = true
		} else {
			result = false
		}
	case "activity/presence":
		if req.Always && req.WorkspaceID == "" {
			a.focusedChat.Store(req.ThreadID)
		} else {
			a.focusedChat.Store("")
		}
		if req.Always {
			a.focusedWorkspace.Store(req.WorkspaceID)
		} else {
			a.focusedWorkspace.Store("")
		}
		if req.Always && req.WorkspaceID != "" {
			err = a.Harness.DB().ChangeActivity("visit", nil, req.WorkspaceID)
		}
		result = err == nil
	case "notifications/permission":
		result = "unsupported"
		if a.NotificationPermission != nil {
			result, err = a.NotificationPermission(r.Context())
		}
	case "notifications/open-settings":
		if a.OpenNotificationSettings == nil {
			err = errors.New("System notification settings are unavailable")
		} else {
			err = a.OpenNotificationSettings()
			result = err == nil
		}
	case "notifications/test", "notifications/test-onboarding":
		settings, e := a.GetSettings()
		err = e
		if err == nil && a.DeliverActivity != nil {
			err = a.DeliverActivity(store.Activity{ID: "test", Title: "Soviff", Body: "Test notification"}, settings)
		}
		result = err == nil
		if route == "notifications/test-onboarding" {
			result = "sent"
			if errors.Is(err, ErrNotificationsBlocked) {
				result, err = "blocked", nil
			}
		}

	case "stats/read":
		result, err = a.usageStats(r.Context(), req)
	case "stats/save-image":
		result, err = a.saveUsageImage(req.Content)
	case "status/blame", "accounts/manage", "resources/end", "resources/read", "usage/read", "usage/reset":
		result, err = a.statusRoute(r.Context(), route, req)
	case "terminal/open-link":
		u, e := url.Parse(req.Text)
		if e != nil || u.Hostname() == "" || (u.Scheme != "https" && u.Scheme != "http") {
			err = errors.New("Invalid terminal link")
		} else {
			if a.OpenExternalURL != nil {
				err = a.OpenExternalURL(u.String())
			} else {
				err = exec.CommandContext(r.Context(), "/usr/bin/open", u.String()).Run()
			}
			result = err == nil
		}
	case "terminal/import-theme":
		if req.Name == "ghostty" && req.Action == "appearance" {
			result, err = readGhosttyAppearance(req.Mode)
		} else {
			result, err = terminalColors(req.Name, req.Text)
		}
	case "quick-commands/list", "quick-commands/save", "quick-commands/delete":
		result, err = a.Harness.DB().QuickCommands(route, req.ProjectID, req.QuickCommand)
	case "commit-templates/list", "commit-templates/save", "commit-templates/delete":
		result, err = a.Harness.DB().CommitTemplates(route, req.ProjectID, req.SpaceID, req.CommitTemplate)
	case "diff/prepare", "diff/comments", "diff/comment", "diff/files", "diff/section", "fs/read", "fs/link-target", "fs/read-linked", "fs/chat-image", "fs/chat-visualization", "fs/write", "sessions/search", "sessions/rebuild", "sessions/agents", "sessions/scan", "sessions/original-workspace", "sessions/preview", "sessions/transcript", "sessions/import", "sessions/delete", "ports/list", "ports/open", "ports/stop", "fs/index", "fs/line-counts", "fs/list", "fs/search", "fs/create", "fs/rename", "fs/duplicate", "fs/trash", "fs/reveal", "fs/open-default", "git/branches", "git/checkout", "git/pull", "git/fast-forward", "git/rebase", "git/sync", "git/amend", "git/operation/state", "git/operation/continue", "git/operation/abort", "git/operation/skip", "git/graph", "git/history", "git/path-commit", "git/workspace-summary", "git/numstat-breakdown", "git/submodule-changes", "git/stage-all", "git/unstage-all", "git/force-with-lease", "git/conflict-deletion", "git/discard-selection", "git/discard-file", "git/agent-action", "git/cherry-pick", "git/revert":
		result, err = a.sidebarRoute(r.Context(), route, req)
	case "fs/chat-save":
		result, err = a.saveChatMedia(req)
	case "events/subscription":
		client, ok := a.eventClients.Load(req.ID)
		if !ok {
			err = errors.New("Event stream is closed")
			break
		}
		if len(req.Repos) > maxWatchedRepositories {
			err = errors.New("Too many watched repositories")
			break
		}
		subscription := client.(*eventSubscription)
		select {
		case subscription.updates <- req.Repos:
			result = true
		case <-subscription.done:
			err = errors.New("Event stream is closed")
		case <-r.Context().Done():
			err = r.Context().Err()
		}
	case "events/recheck":
		if len(req.Repos) > maxWatchedRepositories {
			err = errors.New("Too many watched repositories")
			break
		}
		hub := a.watchHub()
		for _, repo := range req.Repos {
			if repo != "" {
				hub.Recheck(repo)
			}
		}
		result = true
	case "workspace/setup/log", "workspace/create", "workspace/create/preview", "workspace/create/cancel", "workspace/setup/retry", "project/hooks/trust", "project/hooks/get", "project/branches":
		result, err = a.Harness.creationRoute(route, req)
	case "task/preview", "task/branches", "task/status", "task/create", "task/add", "task/detach", "task/delete", "task/restore", "task/start", "task/repositories", "task/connect":
		result, err = a.taskRoute(r.Context(), route, req)
	case "workspace/local/preview", "workspace/local/open", "workspace/local/return":
		result, err = a.localCheckoutRoute(route, req)
	case "workspace/merge/preview", "workspace/merge":
		if a.Harness == nil || a.Harness.db == nil {
			err = errors.New("Workspace store unavailable")
			break
		}
		if route == "workspace/merge/preview" {
			result, err = a.Harness.PreviewWorkspaceMerge(req.ID, req.TargetBranch)
		} else {
			result, err = a.MergeWorkspace(req.ID, req.TargetBranch, req.Head, req.TargetHead)
		}
	case "workspace/branches/remove-preserved", "workspace/archive", "workspace/delete", "workspace/delete/preview", "workspace/cleanup/list", "workspace/cleanup/preview", "workspace/opened", "workspace/size", "workspace/restore", "workspace/editor-state":
		if a.Harness == nil || a.Harness.db == nil {
			err = errors.New("Workspace store unavailable")
			break
		}
		result, err = a.Harness.removalRequest(r.Context(), route, req)
	case "project/create", "project/import", "project/scan", "project/clone", "onboarding/login":
		result, err = a.admission(r.Context(), route, req)
	case "workspaces/refresh":
		if a.Harness == nil || a.Harness.db == nil {
			err = errors.New("Workspace store unavailable")
			break
		}
		err = a.refreshCatalog(r.Context(), req.WorkspaceID)
		result = err == nil
	case "workspace/tabs/list", "workspace/layout/get", "workspace/layout/set", "projects/list", "projects/revision", "projects/reorder", "project/add", "project/worktrees", "workspace/hide", "project/locate", "project/defaults", "project/update", "project/remove", "workspaces/list", "workspace/update", "workspace/set-parent", "workspace/detach-parent", "workspace/sleep", "workspace/wake", "workspace/agent-trust":
		result, err = a.workspaceRoute(route, req)
	case "project/icon-source", "project/refresh-icon":
		result, err = a.projectIconRoute(r.Context(), route, req)
	case "project/instructions", "project/instructions/save":
		result, err = a.projectInstructions(route, req)
	case "project/skills":
		result, err = a.composerSkills(req)
	case "skills/list", "skills/read", "skills/save", "skills/create", "skills/delete", "skills/reveal", "skills/preview", "skills/preview/cancel", "skills/install":
		result, err = a.skillsRoute(r.Context(), route, req)
	case "project/files", "project/attachment":
		result, err = a.composerPaths(r.Context(), req, route == "project/attachment")
	case "chat/attachment/path":
		result, err = chatAttachmentFromPath(req.Path, req.InlineImages)
	case "project/open", "project/init":
		var project projectFolder
		project, err = openProjectFolder(req.Repo, route == "project/init")
		if err == nil && !project.NeedsGit && req.Action == "remember" && a.Store != nil {
			err = a.rememberProject(project.Repo, req.Navigation)
		}
		result = project
	case "git/state", "git/preview", "git/index", "git/index/undo", "git/commit", "git/push", "git/track", "git/fetch", "git/remote", "git/edit-preview", "git/edit", "git/discard", "git/discard/undo":
		result, err = a.handleGit(r.Context(), strings.TrimPrefix(route, "git/"), req)
	case "system/open-in":
		target := strings.TrimSpace(req.Text)
		if target == "" {
			if cfg, cfgErr := a.GetSettings(); cfgErr == nil {
				target = cfg.DefaultEditor
			}
		}
		if req.WorkspaceID != "" {
			if a.Harness == nil || a.Harness.db == nil {
				err = errors.New("Workspace store is unavailable")
				break
			}
			workspace, workspaceErr := a.Harness.db.Workspace(req.WorkspaceID)
			if workspaceErr != nil {
				err = workspaceErr
				break
			}
			err = openInDirectory(workspace.Path, target)
		} else if req.ThreadID != "" {
			var folder model.Workspace
			folder, err = a.Harness.chatFileWorkspace("", req.ThreadID)
			if err == nil {
				err = openInDirectory(folder.Path, target)
			}
		} else {
			err = openInTarget(req.Repo, target)
		}
		result = err == nil
	case "system/open-in-targets":
		result, err = availableOpenInTargets(r.Context())
	case "system/open-file":
		target := strings.TrimSpace(req.Text)
		if target == "" {
			if cfg, cfgErr := a.GetSettings(); cfgErr == nil {
				target = cfg.DefaultEditor
			}
		}
		if req.ThreadID != "" {
			folder, folderErr := a.Harness.chatFileWorkspace("", req.ThreadID)
			if folderErr != nil {
				err = folderErr
				break
			}
			req.Repo = folder.Path
		}
		err = openLocalFile(req.Repo, req.Path, target)
		result = err == nil
	case "settings/system-permissions":
		err = openDeveloperPermissionSettings(r.Context(), req.ID)
		result = err == nil
	case "settings/developer-permissions/status":
		result = developerPermissionsStatus()
	case "settings/developer-permissions/request":
		result, err = requestDeveloperPermission(r.Context(), req.ID)
	case "settings/diagnostics":
		result = a.diagnostics(r.Context())
	case "settings/agents":
		result = a.Harness.installedAgentVersions(r.Context())
	case "settings/project-files":
		result, err = a.settingsProjectFiles(req.ProjectID)
	case "settings/cli", "settings/cli/register", "settings/cli/remove":
		result, err = settingsCLI(route)
	case "settings/get":
		result, err = a.GetSettings()
	case "settings/set":
		if req.ExpectedSpaces != nil {
			result, err = a.SetSpaces(req.Patch, req.ExpectedSpaces)
		} else {
			result, err = a.SetSettings(req.Patch)
		}
	case "notifications/authorize":
		if a.NotifyAuthorization == nil {
			err = errors.New("Native notifications are unavailable")
		} else {
			result, err = a.NotifyAuthorization()
		}
	case "mcp/discover":
		result, err = a.listFoundMCPServers()
	case "mcp/import":
		result, err = a.importMCPServers(req.IDs)
	case "mcp/check":
		result, err = a.checkMCPServer(r.Context(), req.Name)
	case "menu/sync":
		if a.SyncMenu != nil {
			a.SyncMenu(req.Menu, req.Language)
		}
		result = true
	case "agent/providers", "agent/update", "agent/browser-sign-in", "agent/configure", "agent/check-provider", "agent/models", "agent/cli-updates", "agent/cli-update", "agent/runtime-status", "agent/runtime-install", "agent/runtime-cancel", "agent/runtime-remove",
		"threads/list", "thread/attention", "thread/read", "thread/get", "chat/read", "chat/earlier", "chat/page", "chat/find", "chat/projectless-files", "chat/continue-in-project", "chat/create", "thread/send", "thread/continue", "thread/interrupt", "thread/stop-task", "thread/cancel-auto-continue",
		"thread/compact", "thread/goal", "thread/handoff", "thread/rewind", "thread/fork", "thread/rename", "thread/archive", "thread/restore", "thread/delete", "thread/finish/preview", "thread/finish",
		"approval/respond", "approval/cancel", "queue/remove", "queue/update", "queue/steer", "queue/resume", "queue/clear", "queue/send-all", "queue/retry", "turn/undo":
		if a.Harness == nil {
			err = errors.New("Agent harness is unavailable")
			break
		}
		if route == "agent/configure" || route == "agent/check-provider" || route == "agent/models" {
			if err = validateCodingAgents(req.Agent, route); err != nil {
				break
			}
		}
		switch route {
		case "status/blame":
			result, err = a.statusBlame(r.Context(), req)
		case "accounts/manage":
			result, err = a.accountsRoute(r.Context(), req)
		case "resources/end":
			result, err = a.endObserved(r.Context(), req)
		case "resources/read":
			result, err = a.resourceSnapshot(r.Context())
		case "usage/read":
			result, err = a.readUsage(r.Context(), req)
		case "agent/browser-sign-in":
			result, err = a.Harness.BrowserSignIn(r.Context(), req.Provider, req.AuthMethod, a.SignIn)
		case "agent/providers":
			result, err = a.Harness.Providers()
		case "agent/update":
			err = a.Harness.updateAgent(req.ID, req.Patch)
			result = err == nil
		case "agent/configure":
			err = a.Harness.Configure(req.Agent)
			result = true
		case "agent/check-provider":
			result, err = a.Harness.CheckProvider(r.Context(), req.Agent)
		case "agent/models":
			result, err = a.Harness.Models(r.Context(), req.Agent)
		case "agent/runtime-status":
			result = a.Harness.managedCLIStatus()
		case "agent/runtime-install":
			err = a.Harness.startManagedCLI(req.Provider, req.Action)
			result = err == nil
		case "agent/runtime-cancel":
			a.Harness.cancelManagedCLI(req.Provider, req.ID)
			result = true
		case "agent/runtime-remove":
			err = a.Harness.removeManagedCLI(req.Provider)
			result = err == nil
		case "agent/cli-updates":
			result, err = a.Harness.CLIUpdates(r.Context())
		case "agent/cli-update":
			result, err = a.Harness.RunCLIUpdate(r.Context(), req.Provider)
		case "threads/list":
			result, err = a.Harness.ListThreads(ThreadsListRequest{
				Repo:            req.Repo,
				IncludeArchived: req.IncludeArchived,
			})
		case "thread/attention":
			result, err = a.Harness.db.ChangeThreadAttention(req.ID, req.Action)
		case "thread/read":
			if db := a.Harness.DB(); db != nil {
				err = db.MarkThreadRead(req.ID, req.ReadSeq)
			}
			result = err == nil
		case "chat/read":
			result, err = a.Harness.ReadChat(req.ID)
		case "chat/earlier":
			result, err = a.Harness.db.EarlierChat(req.ID, store.ChatCursor{Before: req.ItemID, After: req.AfterItemID, Target: req.EntityID, Forward: req.Action == "forward"})
		case "chat/page":
			if req.ItemID != "" {
				result, err = a.Harness.db.ChatPageFrom(req.ID, req.ItemID)
			} else {
				result, err = a.Harness.db.ChatPage(req.ID, req.Offset)
			}
		case "chat/find":
			if req.IncludeCounts {
				result, err = a.Harness.db.ChatMatchCounts(r.Context(), req.ID, req.Search)
			} else {
				result, err = a.Harness.db.ChatMatches(r.Context(), req.ID, req.Search)
			}
		case "thread/get":
			result, err = a.Harness.GetThread(req.ID)
		case "chat/projectless-files":
			result, err = a.Harness.projectlessFiles(req.ID)
		case "chat/continue-in-project":
			result, err = a.Harness.continueInProject(req)
		case "chat/create":
			modelName := ""
			if req.Model != nil {
				modelName = *req.Model
			}
			result, err = a.Harness.CreateThread(ThreadCreateRequest{
				Projectless: req.Projectless,
				WorkspaceID: req.WorkspaceID,
				Issue:       req.Issue,
				Title:       req.Title,
				Provider:    req.Provider,
				Model:       modelName,
				Settings:    req.Settings,
			})
		case "thread/send":
			result, err = a.Harness.SendThread(ThreadSendRequest{
				Projectless: req.Projectless, TrustScratch: req.TrustScratch,
				TeamID: req.TeamID, TeamVersion: req.TeamVersion, WorkspaceID: req.WorkspaceID,
				Repo:        req.Repo,
				ID:          req.ID,
				Provider:    req.Provider,
				Model:       req.Model,
				Isolated:    req.Isolated,
				Prompt:      req.Prompt,
				Delivery:    req.Delivery,
				Attachments: req.Attachments,
				Settings:    req.Settings,
			})
		case "thread/continue":
			result, err = a.Harness.ContinueThread(req.ID)
		case "thread/interrupt":
			err = a.Harness.InterruptThread(req.ID)
			result = err == nil
		case "thread/stop-task":
			err = a.Harness.StopBackgroundItem(req.ID, req.ItemID)
			result = err == nil
		case "thread/cancel-auto-continue":
			err = a.Harness.CancelChatAutoContinue(req.ID)
			result = err == nil
		case "thread/compact":
			err = a.Harness.CompactThread(req.ID)
			result = err == nil
		case "thread/goal":
			err = a.Harness.ChangeGoal(req.ID, req.Action)
			result = err == nil
		case "thread/handoff":
			result, err = a.Harness.HandoffChat(HandoffRequest{ID: req.ID, Provider: req.Provider, Model: req.Model, Settings: req.Settings, Context: req.HandoffContext})
		case "thread/rewind", "thread/fork":
			result, err = a.Harness.ChangeChatHistory(req.ID, req.TurnID, req.LatestTurnID, route == "thread/fork")
		case "thread/rename":
			result, err = a.Harness.RenameThread(req.ID, req.Title)
		case "thread/archive":
			result, err = a.Harness.ArchiveThread(req.ID)
		case "thread/restore":
			result, err = a.Harness.RestoreThread(req.ID)
		case "thread/delete":
			result, err = a.Harness.DeleteThreadConfirmed(req.ID, req.ConfirmWorktreeDelete)
		case "thread/finish/preview":
			result, err = a.Harness.PreviewThreadFinish(req.ID, req.TargetBranch)
		case "thread/finish":
			head := ""
			if req.ExpectedHead != nil {
				head = *req.ExpectedHead
			}
			result, err = a.Harness.FinishThread(ThreadFinishRequest{
				ID: req.ID, Action: req.Action, TargetBranch: req.TargetBranch,
				ExpectedHead: head, LossToken: req.LossToken,
			})
		case "approval/respond":
			result, err = a.Harness.RespondApprovalWithDetails(req.ID, req.Decision, req.Feedback, req.Answers, "user")
		case "approval/cancel":
			result, err = a.Harness.CancelApproval(req.ID)
		case "queue/update":
			err = a.Harness.UpdateChatQueue(req.ThreadID, req.ID, req.Prompt, req.IDs)
			result = err == nil
		case "queue/steer":
			err = a.Harness.SteerQueued(r.Context(), req.ThreadID, req.ID)
			result = err == nil
		case "queue/remove":
			err = a.Harness.RemoveQueueItem(req.ID)
			result = err == nil
		case "queue/resume":
			err = a.Harness.ResumeQueue(req.ThreadID)
			result = err == nil
		case "queue/clear":
			err = a.Harness.ClearQueue(req.ThreadID)
			result = err == nil
		case "queue/send-all":
			err = a.Harness.SendAllQueued(req.ThreadID)
			result = err == nil
		case "queue/retry":
			err = a.Harness.RetryQueued(req.ThreadID, req.ID)
			result = err == nil
		case "turn/undo":
			result, err = a.Harness.UndoTurn(req.ThreadID, req.TurnID, req.LatestTurnID)
		}
	case "agent/sign-in":
		switch {
		case a.SignIn == nil:
			err = errors.New("Copy the sign-in command and run it in a terminal")
		case len(req.Agent.Providers) != 1:
			err = errors.New("Select one coding agent")
		default:
			var binary string
			var args []string
			selected := req.Agent.Providers[0]
			if selected.Kind == "acp" {
				if a.Harness == nil {
					err = errors.New("Agent harness is unavailable")
					break
				}
				selected, err = a.Harness.savedProvider(selected.ID)
				if err != nil {
					break
				}
			}
			binary, args, err = a.Harness.loginCommand(selected)
			if err == nil && a.Harness != nil {
				var env []string
				env, err = a.Harness.profileEnvironment(selected, "")
				if selected.Kind == "claude" && a.Harness.cliRuntime.Owns(binary) {
					env = append(env, "DISABLE_AUTOUPDATER=1")
				}
				if len(env) > 0 {
					binary, args = terminalLoginCommand(binary, args, env)
				}
			}
			if err == nil {
				err = a.SignIn(r.Context(), binary, args)
			}
			result = err == nil
		}
	case "preferences":
		p := a.Store.Preferences()
		if a.Initial != "" {
			p.Repo = a.Initial
		}
		result = p
	case "status":
		var s Snapshot
		result, err = a.readReviewContext(r.Context(), "status", req.Query)
		if err == nil {
			s = result.(Snapshot)
		}
		if err == nil && req.Mode != "task" && req.Mode != "turn" {
			err = a.rememberProject(s.Repo, req.Navigation)
		}
		result = s
	case "history":
		result, err = RepositoryHistory(req.Repo)
	case "diff":
		result, err = a.readReviewContext(r.Context(), "diff", req.Query)
	case "load":
		result, err = a.Store.Load(req.Query)
	case "save":
		err = a.Store.Save(req.Query, req.Notes)
		result = true
	case "pick":
		if a.Pick == nil {
			err = errors.New("Enter the repository path in preview mode")
		} else {
			result, err = a.Pick()
		}
	case "export":
		if a.Export == nil {
			err = errors.New("Native export unavailable")
		} else {
			result, err = a.Export(req.Path, strings.NewReader(req.Text))
		}
	case "copy":
		if a.Copy == nil {
			err = errors.New("Native clipboard is unavailable in preview mode")
		} else {
			err = a.Copy(req.Text)
			result = true
		}
	default:
		http.NotFound(w, r)
		return
	}
	if err != nil {
		code := http.StatusBadRequest
		body := map[string]string{"error": err.Error()}
		if errors.Is(err, errEditorConflict) || errors.Is(err, store.ErrLayoutChanged) {
			code = http.StatusConflict
		}
		if errCode := errorCode(err); errCode != "" {
			body["code"] = errCode
		}
		if errors.Is(err, errAgentFolderTrustRequired) {
			body["code"] = "agent_folder_trust_required"
		}
		w.WriteHeader(code)
		_ = json.NewEncoder(w).Encode(body)
		return
	}
	_ = json.NewEncoder(w).Encode(result)
}
