package api

import (
	"errors"
	"io"
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"unicode"
	"unicode/utf8"

	"github.com/stormhop/hunklo/apps/desktop/internal/model"
)

const chatAttachmentMaxBytes = 50 << 20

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
