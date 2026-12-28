package gitlab

import (
	"context"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"regexp"
	"strings"
	"time"

	"github.com/stormhop/soviff/apps/desktop/internal/tracker"
)

const maxAvatarBytes = 1 << 20
const maxUploadBytes = 10 << 20

var avatarPath = regexp.MustCompile(`^/uploads/(-/system/)?user/avatar/[0-9]+/[^/]+$`)
var uploadPath = regexp.MustCompile(`^/uploads/[0-9a-fA-F]{32,64}/[^/]+$`)
var ErrInvalidMediaPath = errors.New("Invalid GitLab image path")
var errInvalidMedia = errors.New("Invalid GitLab image")
var ErrMediaSignIn = errors.New("GitLab shows this image only after a browser sign-in")

func mediaEndpoint(repo, raw string) (string, error) {
	parts, err := url.ParseRequestURI(raw)
	if err != nil || parts.Host != "" || parts.Scheme != "" || parts.RawQuery != "" || parts.Fragment != "" {
		return "", ErrInvalidMediaPath
	}
	path := parts.Path
	if strings.ContainsAny(path, "\x00\r\n\\") || strings.HasSuffix(path, "/.") || strings.HasSuffix(path, "/..") || len(path) > 1024 {
		return "", ErrInvalidMediaPath
	}
	if repo == "" {
		if !avatarPath.MatchString(path) {
			return "", ErrInvalidMediaPath
		}
		return (&url.URL{Path: path}).EscapedPath(), nil
	}
	if !validPipelineRepo(repo) || !uploadPath.MatchString(path) {
		return "", ErrInvalidMediaPath
	}
	prefix, filename := path[:strings.LastIndexByte(path, '/')+1], path[strings.LastIndexByte(path, '/')+1:]
	return endpoint(repo) + strings.TrimPrefix(prefix, "/") + url.PathEscape(filename), nil
}

func readImage(src io.Reader, limit int64) ([]byte, string, error) {
	data, err := io.ReadAll(io.LimitReader(src, limit+1))
	if err != nil || len(data) == 0 || int64(len(data)) > limit {
		return nil, "", errInvalidMedia
	}
	kind := http.DetectContentType(data)
	switch kind {
	case "image/png", "image/jpeg", "image/webp", "image/gif", "image/bmp":
		return data, kind, nil
	}
	return nil, "", errInvalidMedia
}

func Image(ctx context.Context, repo, raw string) ([]byte, string, error) {
	resource, err := mediaEndpoint(repo, raw)
	if err != nil {
		return nil, "", err
	}
	ctx, cancel := context.WithTimeout(ctx, 20*time.Second)
	defer cancel()
	host := Host(ctx)
	if host == "" {
		return nil, "", errInvalidMedia
	}
	account := tracker.Hosted(ctx)
	limit := int64(maxAvatarBytes)
	if repo != "" {
		limit = maxUploadBytes
		if account.ID == "" {
			cmd := glabCommand(ctx, "", "api", resource)
			output, err := cmd.StdoutPipe()
			if err != nil {
				return nil, "", err
			}
			if err := cmd.Start(); err != nil {
				return nil, "", err
			}
			data, kind, err := readImage(output, limit)
			if err != nil {
				cancel()
			}
			if exit := cmd.Wait(); exit != nil || err != nil {
				return nil, "", errInvalidMedia
			}
			return data, kind, nil
		}
		resource = "/api/v4/" + resource
	}
	target, err := url.Parse("https://" + host + resource)
	if err != nil {
		return nil, "", err
	}
	client := http.Client{CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }}
	if account.HTTP != nil {
		client.Transport = account.HTTP.Transport
	}
	for range 4 {
		req, err := http.NewRequestWithContext(ctx, http.MethodGet, target.String(), nil)
		if err != nil {
			return nil, "", err
		}
		if account.ID != "" && strings.EqualFold(target.Host, host) {
			req.Header.Set("PRIVATE-TOKEN", account.Token)
		}
		req.Header.Set("Accept", "image/*")
		response, err := client.Do(req)
		if err != nil {
			return nil, "", err
		}
		if response.StatusCode/100 == 3 {
			response.Body.Close()
			if target, err = target.Parse(response.Header.Get("Location")); err != nil {
				return nil, "", err
			}
			if strings.HasSuffix(target.Path, "/users/sign_in") {
				return nil, "", ErrMediaSignIn
			}
			if target.Scheme != "https" || target.User != nil {
				return nil, "", errInvalidMedia
			}
			continue
		}
		defer response.Body.Close()
		if response.StatusCode != http.StatusOK || response.ContentLength > limit {
			return nil, "", fmt.Errorf("%w: HTTP %d", errInvalidMedia, response.StatusCode)
		}
		return readImage(response.Body, limit)
	}
	return nil, "", errInvalidMedia
}
