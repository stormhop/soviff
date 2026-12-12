package api

import (
	"encoding/base64"
	"errors"
	"io"
	"mime"
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"unicode"
	"unicode/utf8"

	"github.com/stormhop/soviff/apps/desktop/internal/model"
)

const (
	chatAttachmentMaxBytes  = 50 << 20
	chatInlineImageMaxBytes = 5 << 20
)

var inlineImageMimeTypes = map[string]bool{
	"image/png":  true,
	"image/jpeg": true,
	"image/gif":  true,
	"image/webp": true,
}

func chatAttachmentName(name string) string {
	name = strings.TrimSpace(filepath.Base(strings.ReplaceAll(name, "\\", "/")))
	name = strings.Map(func(r rune) rune {
		if unicode.IsControl(r) || r == '/' || r == ':' {
			return '_'
		}
		return r
	}, name)
	if name == "" || name == "." || name == ".." {
		return "attachment"
	}
	if len(name) <= 200 {
		return name
	}
	ext := filepath.Ext(name)
	if len(ext) > 20 {
		ext = ""
	}
	base := name[:200-len(ext)]
	for !utf8.ValidString(base) {
		base = base[:len(base)-1]
	}
	return base + ext
}

func storeChatAttachment(dir, name, mimeType string, body io.Reader) (model.Attachment, error) {
	if dir == "" {
		return model.Attachment{}, errors.New("Attachment store unavailable")
	}
	id, err := newID()
	if err != nil {
		return model.Attachment{}, err
	}
	folder := filepath.Join(dir, "chat-attachments", id)
	if err = os.MkdirAll(folder, 0o700); err != nil {
		return model.Attachment{}, err
	}
	label := chatAttachmentName(name)
	path := filepath.Join(folder, label)
	file, err := os.OpenFile(path, os.O_CREATE|os.O_EXCL|os.O_WRONLY, 0o600)
	if err != nil {
		os.RemoveAll(folder)
		return model.Attachment{}, err
	}
	head := make([]byte, 512)
	n, readErr := io.ReadFull(body, head)
	if readErr != nil && readErr != io.ErrUnexpectedEOF && readErr != io.EOF {
		file.Close()
		os.RemoveAll(folder)
		return model.Attachment{}, chatAttachmentError(readErr)
	}
	head = head[:n]
	_, err = file.Write(head)
	if err == nil {
		_, err = io.Copy(file, body)
	}
	if closeErr := file.Close(); err == nil {
		err = closeErr
	}
	if err == nil && n == 0 {
		err = errors.New("The file is empty")
	}
	if err != nil {
		os.RemoveAll(folder)
		return model.Attachment{}, chatAttachmentError(err)
	}
	if mimeType == "" {
		mimeType = http.DetectContentType(head)
	}
	return model.Attachment{Kind: "file", Path: path, Label: label, MimeType: mimeType}, nil
}

func chatAttachmentError(err error) error {
	var tooLarge *http.MaxBytesError
	if errors.As(err, &tooLarge) {
		return errors.New("Attachments must fit within 50 MB")
	}
	return err
}

func (a *API) chatAttachmentUpload(w http.ResponseWriter, r *http.Request) (model.Attachment, error) {
	dir := ""
	if a.Store != nil {
		dir = a.Store.Dir
	}
	query := r.URL.Query()
	return storeChatAttachment(dir, query.Get("name"), query.Get("type"), http.MaxBytesReader(w, r.Body, chatAttachmentMaxBytes))
}

func chatAttachmentFromPath(rawPath string, inlineImages bool) (model.Attachment, error) {
	clean := filepath.Clean(strings.TrimSpace(rawPath))
	if clean == "" || !filepath.IsAbs(clean) {
		return model.Attachment{}, errors.New("Choose an existing local file or folder")
	}
	info, err := os.Stat(clean)
	if err != nil {
		return model.Attachment{}, err
	}
	label := chatAttachmentName(clean)
	if info.IsDir() {
		return model.Attachment{Kind: "folder", Path: clean, Label: label}, nil
	}
	if !info.Mode().IsRegular() {
		return model.Attachment{}, errors.New("Choose a regular file or folder")
	}
	file, err := os.Open(clean)
	if err != nil {
		return model.Attachment{}, err
	}
	defer file.Close()
	head := make([]byte, 512)
	n, readErr := io.ReadFull(file, head)
	if readErr != nil && readErr != io.ErrUnexpectedEOF && readErr != io.EOF {
		return model.Attachment{}, readErr
	}
	head = head[:n]
	mimeType := ""
	if n > 0 {
		mimeType = http.DetectContentType(head)
	}
	if inlineImages && inlineImageMimeTypes[mimeType] && info.Size() > 0 && info.Size() <= chatInlineImageMaxBytes {
		rest, err := io.ReadAll(io.LimitReader(file, chatInlineImageMaxBytes-int64(n)+1))
		if err != nil {
			return model.Attachment{}, err
		}
		data := append(head, rest...)
		if len(data) <= chatInlineImageMaxBytes && http.DetectContentType(data) == mimeType {
			return model.Attachment{
				Kind:     "image",
				Label:    label,
				MimeType: mimeType,
				Content:  base64.StdEncoding.EncodeToString(data),
			}, nil
		}
	}
	if mimeType == "" || mimeType == "application/octet-stream" {
		if byExt := mime.TypeByExtension(filepath.Ext(clean)); byExt != "" {
			mimeType = strings.Split(byExt, ";")[0]
		}
	}
	return model.Attachment{Kind: "file", Path: clean, Label: label, MimeType: mimeType}, nil
}
