package api

import (
	"bytes"
	"encoding/base64"
	"encoding/xml"
	"errors"
	"io"
	"net/http"
	"net/url"
	"os"
	"path/filepath"
	"strings"

	"github.com/stormhop/soviff/apps/desktop/internal/chatmarkdown"
	"github.com/stormhop/soviff/apps/desktop/internal/model"
	"github.com/yuin/goldmark/ast"
)

type chatFileTarget struct {
	Path      string `json:"path"`
	Relative  string `json:"relative,omitempty"`
	Directory bool   `json:"directory"`
}

func messageLinksFile(message, href string) bool {
	decode := func(s string) string {
		if decoded, err := url.PathUnescape(s); err == nil {
			return decoded
		}
		return s
	}
	document := chatmarkdown.Parse([]byte(message))
	found := false
	_ = ast.Walk(document, func(node ast.Node, entering bool) (ast.WalkStatus, error) {
		if entering {
			var dest []byte
			switch n := node.(type) {
			case *ast.Link:
				dest = n.Destination
			case *ast.Image:
				dest = n.Destination
			}
			if len(dest) > 0 && decode(string(dest)) == decode(href) {
				found = true
				return ast.WalkStop, nil
			}
		}
		return ast.WalkContinue, nil
	})
	return found
}

func (a *API) chatFile(w model.Workspace, r Request, read bool) (any, error) {
	path, _, err := parseLocalFilePath(w.Path, r.Text)
	if err != nil {
		return nil, err
	}
	path, err = filepath.EvalSymlinks(path)
	if err != nil {
		return nil, err
	}
	rootPath, err := filepath.EvalSymlinks(w.Path)
	if err != nil {
		return nil, err
	}
	if !pathWithin(path, rootPath) {
		message, err := a.Harness.DB().ChatLinkMessage(w.ID, r.ThreadID, r.ID)
		if err != nil || !messageLinksFile(message, r.Text) {
			return nil, errors.New("File link does not belong to this conversation")
		}
	}
	info, err := os.Stat(path)
	if err != nil {
		return nil, err
	}
	if !read {
		target := chatFileTarget{Path: path, Directory: info.IsDir()}
		if pathWithin(path, rootPath) {
			target.Relative, err = filepath.Rel(rootPath, path)
			target.Relative = filepath.ToSlash(target.Relative)
		}
		return target, err
	}
	if path != r.Path || pathWithin(path, rootPath) {
		return nil, errors.New("File link destination changed")
	}

	base := filepath.VolumeName(path) + string(filepath.Separator)
	root, err := os.OpenRoot(base)
	if err != nil {
		return nil, err
	}
	defer root.Close()
	return readEditorFile(root, strings.TrimPrefix(path, base))
}

type chatImageData struct {
	MimeType string `json:"mimeType"`
	Content  string `json:"content"`
}

func (a *API) chatImage(w model.Workspace, r Request) (any, error) {
	unavailable := errors.New("Chat image is unavailable")
	message, attached, err := a.Harness.DB().ChatImageSource(w.ID, r.ThreadID, r.ID, r.Text)
	if err != nil {
		return nil, unavailable
	}
	path := r.Text
	if !attached || !filepath.IsAbs(path) {
		if !messageLinksFile(message, r.Text) {
			return nil, unavailable
		}
		path, _, err = parseLocalFilePath(w.Path, r.Text)
		if err != nil {
			return nil, unavailable
		}
	}
	info, err := os.Stat(path)
	if err != nil || !info.Mode().IsRegular() || info.Size() <= 0 || info.Size() > 64<<20 {
		return nil, unavailable
	}
	file, err := os.Open(path)
	if err != nil {
		return nil, unavailable
	}
	defer file.Close()
	data, err := io.ReadAll(io.LimitReader(file, info.Size()+1))
	if err != nil || int64(len(data)) != info.Size() {
		return nil, unavailable
	}
	mime := http.DetectContentType(data)
	if !strings.HasPrefix(mime, "image/") {
		switch mimeTypeForPath(path) {
		case "image/svg+xml":
			decoder := xml.NewDecoder(bytes.NewReader(data))
			for {
				token, err := decoder.Token()
				if err != nil {
					return nil, unavailable
				}
				if start, ok := token.(xml.StartElement); ok {
					if start.Name.Local != "svg" {
						return nil, unavailable
					}
					break
				}
			}
			mime = "image/svg+xml"
		case "image/avif":
			if len(data) < 12 || !(string(data[4:12]) == "ftypavif" || string(data[4:12]) == "ftypavis") {
				return nil, unavailable
			}
			mime = "image/avif"
		default:
			return nil, unavailable
		}
	}
	return chatImageData{MimeType: mime, Content: base64.StdEncoding.EncodeToString(data)}, nil
}
