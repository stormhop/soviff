package api

import (
	"bytes"
	"encoding/base64"
	"errors"
	"io"
	"net/http"
	"os"
	"strings"
	"unicode/utf8"

	"github.com/stormhop/hunklo/apps/desktop/internal/model"
)

func projectAttachment(repo, path string) (model.Attachment, error) {
	root, err := Root(repo)
	if err != nil {
		return model.Attachment{}, err
	}
	filename, err := agentPath(root, path)
	if err != nil {
		return model.Attachment{}, err
	}
	info, err := os.Lstat(filename)
	if err != nil || !info.Mode().IsRegular() {
		return model.Attachment{}, errors.New("Choose a regular file in this project")
	}
	dir, err := os.OpenRoot(root)
	if err != nil {
		return model.Attachment{}, err
	}
	defer dir.Close()
	file, err := dir.Open(path)
	if err != nil {
		return model.Attachment{}, err
	}
	defer file.Close()
	content, err := io.ReadAll(io.LimitReader(file, 64001))
	if err != nil {
		return model.Attachment{}, err
	}
	if len(content) > 64000 || !utf8.Valid(content) || bytes.IndexByte(content, 0) >= 0 {
		return model.Attachment{}, errors.New("Text attachments must fit within 64,000 bytes")
	}
	return model.Attachment{Kind: "file", Path: path, Content: string(content)}, nil
}

func validateAttachments(input []model.Attachment, images bool) error {
	for _, a := range input {
		switch a.Kind {
		case "file", "review_comments", "diff":
		case "image":
			if !images {
				return errors.New("This provider does not accept images")
			}
			data, err := base64.StdEncoding.DecodeString(a.Content)
			if err != nil || len(data) == 0 || !strings.HasPrefix(a.MimeType, "image/") || http.DetectContentType(data) != a.MimeType {
				return errors.New("Invalid image attachment")
			}
		default:
			return errors.New("Unknown attachment kind")
		}
	}
	return nil
}
