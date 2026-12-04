package usage

import (
	"context"
	"crypto/sha256"
	"encoding/json"
	"errors"
	"fmt"
	"golang.org/x/text/unicode/norm"
	"io"
	"net/http"
	"os"
	"os/exec"
	"path/filepath"
	"time"
)

func ClaudeOAuth(ctx context.Context, dir string) ([]Window, error) {
	ctx, cancel := context.WithTimeout(ctx, 7*time.Second)
	defer cancel()
	service := "Claude Code-credentials"
	if dir != "" {
		hash := sha256.Sum256([]byte(norm.NFC.String(dir)))
		service += fmt.Sprintf("-%x", hash[:4])
	} else {
		home, err := os.UserHomeDir()
		if err != nil {
			return nil, err
		}
		dir = filepath.Join(home, ".claude")
	}
	var auth struct{ ClaudeAiOauth struct{ AccessToken string } }
	data, err := os.ReadFile(filepath.Join(dir, ".credentials.json"))
	if err != nil {
		data, err = exec.CommandContext(ctx, "/usr/bin/security", "find-generic-password", "-s", service, "-w").Output()
	}
	if err != nil || json.Unmarshal(data, &auth) != nil || auth.ClaudeAiOauth.AccessToken == "" {
		return nil, errors.New("No Claude usage credentials")
	}
	req, err := http.NewRequestWithContext(ctx, "GET", "https://api.anthropic.com/api/oauth/usage", nil)
	if err != nil {
		return nil, err
	}
	req.Header.Set("Authorization", "Bearer "+auth.ClaudeAiOauth.AccessToken)
	req.Header.Set("User-Agent", "claude-code/2.1.0")
	req.Header.Set("anthropic-beta", "oauth-2025-04-20")
	client := http.Client{Timeout: 7 * time.Second, CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }}
	res, err := client.Do(req)
	if err != nil {
		return nil, err
	}
	defer res.Body.Close()
	if res.StatusCode != 200 {
		return nil, fmt.Errorf("Claude usage: HTTP %d", res.StatusCode)
	}
	var windows map[string]struct {
		Utilization *float64
		Reset       time.Time `json:"resets_at"`
	}
	if err = json.NewDecoder(io.LimitReader(res.Body, 1<<20)).Decode(&windows); err != nil {
		return nil, err
	}
	var out []Window
	for i, k := range []string{"five_hour", "seven_day"} {
		w := windows[k]
		if w.Utilization != nil {
			out = append(out, Window{Used: *w.Utilization, Minutes: []int{300, 10080}[i], Reset: w.Reset.Unix()})
		}
	}
	return out, nil
}
