package automations

import "time"

type Automation struct {
	ID                 string         `json:"id"`
	Name               string         `json:"name"`
	ProjectID          string         `json:"projectId"`
	WorkspaceID        string         `json:"workspaceId"`
	Agent              string         `json:"agent"`
	Model              string         `json:"model"`
	PermissionMode     string         `json:"permissionMode"`
	Prompt             string         `json:"prompt"`
	Trigger            string         `json:"trigger"`
	Time               string         `json:"time"`
	Timezone           string         `json:"timezone"`
	Weekday            int            `json:"weekday"`
	Precheck           string         `json:"precheck"`
	PrecheckTimeoutSec int            `json:"precheckTimeoutSec"`
	WorkspaceMode      string         `json:"workspaceMode"`
	SessionMode        string         `json:"sessionMode"`
	MissedRunGraceSec  int            `json:"missedRunGraceSec"`
	TimeoutSec         int            `json:"timeoutSec"`
	Enabled            bool           `json:"enabled"`
	CreatedAt          time.Time      `json:"createdAt"`
	UpdatedAt          time.Time      `json:"updatedAt"`
	NextRun            time.Time      `json:"nextRun"`
	LastRun            *AutomationRun `json:"lastRun,omitempty"`
}
type AutomationRun struct {
	ID           string    `json:"id"`
	AutomationID string    `json:"automationId"`
	WorkspaceID  string    `json:"workspaceId"`
	ThreadID     string    `json:"threadId"`
	Status       string    `json:"status"`
	Reason       string    `json:"reason"`
	Manual       bool      `json:"manual"`
	ScheduledAt  time.Time `json:"scheduledAt"`
	StartedAt    time.Time `json:"startedAt"`
	EndedAt      time.Time `json:"endedAt"`
	CostUSD      float64   `json:"costUSD"`
	CostKnown    bool      `json:"costKnown"`
}
