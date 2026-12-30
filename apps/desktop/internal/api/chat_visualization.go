package api

import (
	"encoding/json"
	"errors"
	"io"
	"path/filepath"
	"regexp"
	"strings"
	"unicode/utf8"

	"github.com/stormhop/soviff/apps/desktop/internal/model"
)

const maxVisualizationSize = 4 << 20

var visualizationMarker = regexp.MustCompile(`\x{E200}visualize\x{E202}(\{[^\x{E200}-\x{E202}\r\n]*\})\x{E201}`)

func messageShowsVisualization(message, path string) bool {
	for _, match := range visualizationMarker.FindAllStringSubmatch(message, -1) {
		var reference struct {
			Path string `json:"path"`
		}
		if json.Unmarshal([]byte(match[1]), &reference) == nil && reference.Path == path {
			return true
		}
	}
	return false
}

func (a *API) chatVisualization(w model.Workspace, r Request) (string, error) {
	unavailable := errors.New("Visualization is unavailable")
	message, _, err := a.Harness.DB().ChatMediaSource(w.ID, r.ThreadID, r.ID, r.Text)
	if err != nil || !filepath.IsAbs(r.Text) || !strings.EqualFold(filepath.Ext(r.Text), ".html") || !messageShowsVisualization(message, r.Text) {
		return "", unavailable
	}
	file, _, err := openChatMedia(r.Text)
	if err != nil {
		return "", unavailable
	}
	defer file.Close()
	data, err := io.ReadAll(io.LimitReader(file, maxVisualizationSize+1))
	if err != nil || len(data) > maxVisualizationSize || !utf8.Valid(data) {
		return "", unavailable
	}
	return string(data), nil
}
