package agentsessions

import (
	"bufio"
	"context"
	"encoding/json"
	"io"
	"os"
	"path/filepath"
	"strings"
	"time"

	"github.com/klauspost/compress/zstd"
	"github.com/stormhop/soviff/apps/desktop/internal/model"
)

func (s *Scanner) AgentUsage(ctx context.Context, ids []string) map[string][]model.AgentUsage {
	wanted := make(map[string]bool, len(ids))
	for _, id := range ids {
		wanted[id] = true
	}
	found := make(map[string][]model.AgentUsage, len(ids))
	for _, root := range append([]string{s.codexDir()}, s.accountDirs("codex-homes", "*")...) {
		for _, folder := range []string{"sessions", "archived_sessions"} {
			_ = filepath.WalkDir(filepath.Join(root, folder), func(path string, d os.DirEntry, err error) error {
				if ctx.Err() != nil {
					return ctx.Err()
				}
				if err != nil || d.IsDir() {
					return nil
				}
				name := strings.TrimSuffix(strings.TrimSuffix(d.Name(), ".zst"), ".jsonl")
				if len(name) < 36 || !wanted[name[len(name)-36:]] {
					return nil
				}
				id := name[len(name)-36:]
				if usage, err := readAgentUsage(path, id); err == nil && len(found[id]) == 0 {
					found[id] = usage
				}
				return nil
			})
		}
	}
	return found
}

func readAgentUsage(path, id string) ([]model.AgentUsage, error) {
	file, err := os.Open(path)
	if err != nil {
		return nil, err
	}
	defer file.Close()
	var source io.Reader = file
	if strings.HasSuffix(path, ".zst") {
		decoder, err := zstd.NewReader(file, zstd.WithDecoderConcurrency(1))
		if err != nil {
			return nil, err
		}
		defer decoder.Close()
		source = decoder
	}
	reader := bufio.NewReaderSize(source, 1<<20)
	var out []model.AgentUsage
	var turn, name string
	total := 0
	var fast *bool
	for {
		line, err := reader.ReadBytes('\n')
		var entry struct {
			Type      string    `json:"type"`
			Timestamp time.Time `json:"timestamp"`
			Payload   struct {
				Type     string `json:"type"`
				TurnID   string `json:"turn_id"`
				Model    string `json:"model"`
				Settings struct {
					Model string `json:"model"`
					Tier  string `json:"service_tier"`
				} `json:"thread_settings"`
				Info struct {
					Total struct {
						Tokens int `json:"total_tokens"`
					} `json:"total_token_usage"`
					Last struct {
						Input  int `json:"input_tokens"`
						Cached int `json:"cached_input_tokens"`
						Output int `json:"output_tokens"`
					} `json:"last_token_usage"`
				} `json:"info"`
			} `json:"payload"`
		}
		if usageLine(line) && json.Unmarshal(line, &entry) == nil {
			p := entry.Payload
			switch {
			case entry.Type == "turn_context":
				turn, name = p.TurnID, p.Model
			case p.Type == "task_started":
				turn = p.TurnID
			case p.Type == "thread_settings_applied":
				name = p.Settings.Model
				priority := p.Settings.Tier == "priority" || p.Settings.Tier == "fast"
				fast = &priority
			case p.Type == "token_count" && p.Info.Total.Tokens != total:
				total = p.Info.Total.Tokens
				if len(out) == 0 || out[len(out)-1].TurnID != turn {
					out = append(out, model.AgentUsage{AgentID: id, TurnID: turn})
				}
				usage := &out[len(out)-1]
				usage.Model, usage.Fast, usage.At = name, fast, entry.Timestamp
				usage.Usage.AddRequest(p.Info.Last.Input, p.Info.Last.Cached, p.Info.Last.Output)
			}
		}
		if err == io.EOF {
			return out, nil
		}
		if err != nil {
			return nil, err
		}
	}
}

func usageLine(line []byte) bool {
	head := string(line[:min(len(line), 400)])
	for _, kind := range []string{`"turn_context"`, `"task_started"`, `"thread_settings_applied"`, `"token_count"`} {
		if strings.Contains(head, kind) {
			return true
		}
	}
	return false
}
