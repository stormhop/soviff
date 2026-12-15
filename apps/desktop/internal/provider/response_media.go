package provider

import (
	"encoding/base64"
	"net/http"
	"strings"

	"github.com/stormhop/soviff/apps/desktop/internal/model"
)

func inlineImageAttachment(data, declared string) *model.Attachment {
	const maxSize = 10 << 20
	if data == "" || len(data) > base64.StdEncoding.EncodedLen(maxSize) {
		return nil
	}
	decoded, err := base64.StdEncoding.DecodeString(data)
	if err != nil || len(decoded) > maxSize {
		return nil
	}
	mime := http.DetectContentType(decoded)
	if len(decoded) >= 12 && (string(decoded[4:12]) == "ftypavif" || string(decoded[4:12]) == "ftypavis") {
		mime = "image/avif"
	}
	if declared != "" && !strings.EqualFold(mime, declared) {
		return nil
	}
	switch mime {
	case "image/png", "image/jpeg", "image/gif", "image/webp", "image/avif":
		return &model.Attachment{Kind: "image", Content: data, MimeType: mime}
	}
	return nil
}

var markdownLabel = strings.NewReplacer(
	"\\", "\\\\", "[", "\\[", "]", "\\]", "*", "\\*", "_", "\\_", "`", "\\`",
	"<", "\\<", ">", "\\>", "|", "\\|", "&", "\\&", "\r", " ", "\n", " ",
)
