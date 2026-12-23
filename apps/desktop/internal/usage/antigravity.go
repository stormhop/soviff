package usage

import (
	"encoding/json"
	"errors"
	"math"
	"strings"
	"time"
)

type antigravityUsage struct {
	Groups []struct {
		Name    string
		Buckets []struct {
			Name      string
			Window    string
			Disabled  bool
			Remaining *float64 `json:"remaining_fraction"`
			Reset     string   `json:"reset_time"`
		}
	}
}

func ParseAntigravity(raw []byte) ([]Window, error) {
	var reply struct {
		antigravityUsage
		Status  string
		Error   string
		Command struct {
			Name string
			Data antigravityUsage
		}
	}
	if err := json.Unmarshal(raw, &reply); err != nil {
		return nil, errors.New("Antigravity returned invalid quota data")
	}
	data := reply.antigravityUsage
	if reply.Status == "SUCCESS" && reply.Command.Name == "usage" {
		data = reply.Command.Data
	}
	if reply.Status == "ERROR" && strings.TrimSpace(reply.Error) != "" {
		return nil, errors.New(strings.TrimSpace(reply.Error))
	}
	if data.Groups == nil || reply.Status == "ERROR" {
		return nil, errors.New("Antigravity did not return quota groups")
	}
	var windows []Window
	for _, group := range data.Groups {
		for _, bucket := range group.Buckets {
			if bucket.Disabled || bucket.Remaining == nil || *bucket.Remaining < 0 || *bucket.Remaining > 1 {
				continue
			}
			window := Window{Label: group.Name, Group: group.Name, WindowName: bucket.Name, Used: math.Round((1 - *bucket.Remaining) * 100)}
			if bucket.Name != "" && bucket.Name != group.Name {
				if window.Label != "" {
					window.Label += " · "
				}
				window.Label += bucket.Name
			}
			switch bucket.Window {
			case "weekly":
				window.Minutes = 10080
			case "5h":
				window.Minutes = 300
			}
			if reset, err := time.Parse(time.RFC3339, bucket.Reset); err == nil && reset.Unix() > 0 {
				window.Reset = reset.Unix()
			}
			windows = append(windows, window)
		}
	}
	return windows, nil
}
