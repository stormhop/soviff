package jira

import (
	"bytes"
	"context"
	"encoding/xml"
	"errors"
	"io"
	"mime"
	"net/http"
	"net/url"
	"path/filepath"
	"strconv"
	"strings"
	"time"
)

const maxJiraPreviewSize = 10 << 20

type attachmentMetadata struct {
	Attachment
	Content string
}

func readAttachment(fields map[string]any) attachmentMetadata {
	size, _ := strconv.ParseInt(asStr(fields["size"]), 10, 64)
	return attachmentMetadata{
		Attachment: Attachment{
			ID:       asStr(fields["id"]),
			Filename: asStr(fields["filename"]),
			MIMEType: attachmentMIME(fields),
			Size:     size,
		},
		Content: asStr(fields["content"]),
	}
}

func mapAttachments(raw any) []Attachment {
	items, _ := raw.([]any)
	out := make([]Attachment, 0, len(items))
	for _, item := range items {
		entry := readAttachment(asMap(item))
		if entry.ID != "" && entry.Filename != "" && entry.Size >= 0 {
			out = append(out, entry.Attachment)
		}
	}
	return out
}

func attachmentMIME(raw map[string]any) string {
	for _, key := range []string{"mimeType", "mediaType", "contentType"} {
		value := strings.TrimSpace(asStr(raw[key]))
		if value == "" {
			continue
		}
		parsed, _, err := mime.ParseMediaType(value)
		if err != nil {
			return strings.ToLower(value)
		}
		parsed = strings.ToLower(parsed)
		if parsed != "application/octet-stream" || raw["filename"] == nil {
			return parsed
		}
		if inferred := imageMIME(asStr(raw["filename"])); inferred != "" {
			return inferred
		}
		return parsed
	}
	return imageMIME(asStr(raw["filename"]))
}

func imageMIME(filename string) string {
	switch strings.ToLower(filepath.Ext(filename)) {
	case ".png":
		return "image/png"
	case ".jpg", ".jpeg":
		return "image/jpeg"
	case ".gif":
		return "image/gif"
	case ".webp":
		return "image/webp"
	case ".bmp":
		return "image/bmp"
	case ".svg":
		return "image/svg+xml"
	default:
		return ""
	}
}

func (c Client) attachmentForIssue(ctx context.Context, key, id string) (attachmentMetadata, error) {
	if !validID.MatchString(key) || !validID.MatchString(id) {
		return attachmentMetadata{}, errors.New("Invalid Jira attachment")
	}
	var result struct {
		Fields struct {
			Attachments []map[string]any `json:"attachment"`
		} `json:"fields"`
	}
	path := c.apiPrefix() + "/issue/" + url.PathEscape(key) + "?fields=attachment"
	if err := c.Request(ctx, http.MethodGet, path, nil, &result); err != nil {
		return attachmentMetadata{}, err
	}
	for _, fields := range result.Fields.Attachments {
		if asStr(fields["id"]) != id {
			continue
		}
		item := readAttachment(fields)
		if item.Filename == "" || c.AuthType == "server" && item.Content == "" || item.Size < 0 {
			return attachmentMetadata{}, errors.New("Jira attachment metadata is incomplete")
		}
		if !previewableImage(item.MIMEType) || item.Size > maxJiraPreviewSize {
			return attachmentMetadata{}, errors.New("Jira attachment is not a supported image")
		}
		return item, nil
	}
	return attachmentMetadata{}, errors.New("Jira attachment does not belong to this issue")
}

func previewableImage(kind string) bool {
	switch strings.ToLower(strings.TrimSpace(kind)) {
	case "image/png", "image/jpeg", "image/gif", "image/webp", "image/bmp", "image/svg+xml":
		return true
	default:
		return false
	}
}

func sameOrigin(left, right *url.URL) bool {
	return left != nil && right != nil &&
		strings.EqualFold(left.Scheme, right.Scheme) &&
		strings.EqualFold(left.Host, right.Host) &&
		left.User == nil && right.User == nil
}

func attachmentPathMatches(path, id string) bool {
	parts := strings.Split(strings.Trim(path, "/"), "/")
	for _, part := range parts {
		if part == "." || part == ".." || strings.ContainsAny(part, "\\\x00") {
			return false
		}
	}
	n := len(parts)
	return n >= 3 && parts[n-3] == "attachment" && parts[n-2] == "content" && parts[n-1] == id ||
		n >= 4 && parts[n-4] == "secure" && parts[n-3] == "attachment" && parts[n-2] == id && parts[n-1] != ""
}

func (c Client) attachmentTarget(raw, id string) (*url.URL, error) {
	target, err := url.Parse(raw)
	if err != nil || target == nil {
		return nil, errors.New("Invalid Jira attachment URL")
	}
	site, siteErr := url.Parse(c.BrowseURL)
	api, apiErr := url.Parse(c.URL)
	if siteErr != nil || apiErr != nil {
		return nil, errors.New("Invalid Jira site URL")
	}
	if !target.IsAbs() {
		if site.Host == "" {
			site = api
		}
		site.Path = strings.TrimSuffix(site.Path, "/") + "/"
		target = site.ResolveReference(target)
	}
	allowed := sameOrigin(target, site) || sameOrigin(target, api)
	if !allowed || !attachmentPathMatches(target.Path, id) {
		return nil, errors.New("Jira attachment URL does not match the configured site")
	}
	return target, nil
}

func (c Client) AttachmentContent(ctx context.Context, key, id string) ([]byte, string, string, error) {
	item, err := c.attachmentForIssue(ctx, key, id)
	if err != nil {
		return nil, "", "", err
	}
	content := item.Content
	if c.AuthType != "server" {
		content = strings.TrimRight(c.URL, "/") + c.apiPrefix() + "/attachment/content/" + url.PathEscape(item.ID) + "?redirect=false"
	}
	target, err := c.attachmentTarget(content, item.ID)
	if err != nil {
		return nil, "", "", err
	}
	ctx, cancel := context.WithTimeout(ctx, 20*time.Second)
	defer cancel()
	request, err := http.NewRequestWithContext(ctx, http.MethodGet, target.String(), nil)
	if err != nil {
		return nil, "", "", err
	}
	request.Header.Set("Accept", "image/png,image/jpeg,image/gif,image/webp,image/bmp,image/svg+xml")
	request.Header.Set("User-Agent", "Soviff")
	if c.Email != "" {
		request.SetBasicAuth(c.Email, c.Token)
	} else if c.Token != "" {
		request.Header.Set("Authorization", "Bearer "+c.Token)
	}
	base := c.HTTP
	if base == nil {
		base = &http.Client{}
	}
	client := &http.Client{
		Transport: base.Transport,
		Timeout:   base.Timeout,
		CheckRedirect: func(*http.Request, []*http.Request) error {
			return http.ErrUseLastResponse
		},
	}
	response, err := client.Do(request)
	if err != nil {
		return nil, "", "", err
	}
	defer response.Body.Close()
	if response.StatusCode != http.StatusOK {
		return nil, "", "", errors.New("Jira attachment is unavailable")
	}
	data, err := io.ReadAll(io.LimitReader(response.Body, maxJiraPreviewSize+1))
	if err != nil {
		return nil, "", "", err
	}
	if len(data) == 0 || len(data) > maxJiraPreviewSize {
		return nil, "", "", errors.New("Jira attachment exceeds the preview limit")
	}
	kind := http.DetectContentType(data)
	if !previewableImage(kind) {
		declared, _, _ := mime.ParseMediaType(response.Header.Get("Content-Type"))
		if declared != "image/svg+xml" || item.MIMEType != declared || !isSVG(data) {
			return nil, "", "", errors.New("Jira attachment is not a supported image")
		}
		kind = declared
	}
	return data, kind, item.Filename, nil
}

func isSVG(data []byte) bool {
	decoder := xml.NewDecoder(bytes.NewReader(data))
	for {
		token, err := decoder.Token()
		if err != nil {
			return false
		}
		if element, ok := token.(xml.StartElement); ok {
			return element.Name.Local == "svg"
		}
	}
}
